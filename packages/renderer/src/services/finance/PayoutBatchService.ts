import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/services/firebase';

/**
 * Client for the owner's payout batches (BOS plan §4.2). The server stages
 * batches (`functions/finance/payouts/`) and is the only writer. This reads
 * them for review and asks the server to approve one. Approval is bound to the
 * batch's content hash, so it only ever applies to the figures shown. The
 * owner keeps their own share; collaborators' shares are paid for by card
 * (Stripe Checkout) and sent once that payment clears.
 */

/** Ten years of monthly batches; anything older is not shown here. */
const MAX_BATCHES = 120;

export type PayoutBatchStatus =
    | 'staged_pending_approval'
    | 'blocked_no_verified_recipients'
    | 'blocked_unpayable_recipient'
    | 'carried_forward'
    | 'approved'
    | 'executing'
    | 'partially_settled'
    | 'settled';

/** `kept`: the owner's own share, which is never transferred. */
export type TransferState = 'pending' | 'in_flight' | 'settled' | 'failed' | 'kept';

export type PayoutFundingState = 'not_needed' | 'unfunded' | 'checkout_open' | 'funded' | 'mismatch';

/** What the owner pays by card before collaborators are paid, in cents. */
export interface PayoutFundingView {
    state: PayoutFundingState;
    owedCents: number;
    feeCents: number;
    totalCents: number;
}

export interface PayoutRecipientView {
    uid: string;
    name: string;
    role: 'owner' | 'collaborator';
    amountMicros: number;
    accountStatus: 'verified' | 'blocked' | 'missing' | 'kept_by_owner';
    blockReason?: string;
    transferState?: TransferState;
    transferError?: string;
}

export interface PayoutWaitView {
    uid: string;
    name: string;
    releaseId?: string;
    amountMicros: number;
    reason: string;
}

export interface PayoutHeldView {
    isrc: string;
    netMicros: number;
    reason: string;
}

export interface PayoutBatchView {
    id: string;
    payoutPeriod: string;
    status: PayoutBatchStatus | 'unknown';
    revision: number;
    contentHash: string;
    approvedContentHash?: string;
    stagedNetMicros: number;
    carriedForwardMicros: number;
    heldNetMicros: number;
    awaitingAllocationNetMicros: number;
    recoupmentAppliedMicros: number;
    recipients: PayoutRecipientView[];
    waits: PayoutWaitView[];
    held: PayoutHeldView[];
    stagedAt?: string;
    funding?: PayoutFundingView;
}

const KNOWN_STATUSES: ReadonlySet<string> = new Set<PayoutBatchStatus>([
    'staged_pending_approval', 'blocked_no_verified_recipients', 'blocked_unpayable_recipient', 'carried_forward',
    'approved', 'executing', 'partially_settled', 'settled',
]);

const asRecord = (value: unknown): Record<string, unknown> => (value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {});
const asArray = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.map(asRecord) : []);
const micros = (value: unknown) => (Number.isSafeInteger(value) ? Number(value) : 0);
const text = (value: unknown) => (typeof value === 'string' ? value : '');

const FUNDING_STATES: ReadonlySet<string> = new Set<PayoutFundingState>(['not_needed', 'unfunded', 'checkout_open', 'funded', 'mismatch']);
const ACCOUNT_STATUSES: ReadonlySet<string> = new Set(['verified', 'blocked', 'kept_by_owner']);

/** A stored funding record; undefined when absent or unreadable. */
export function toFundingView(raw: unknown): PayoutFundingView | undefined {
    const funding = asRecord(raw);
    const state = text(funding.state);
    if (!FUNDING_STATES.has(state)) return undefined;
    return { state: state as PayoutFundingState, owedCents: micros(funding.owedCents), feeCents: micros(funding.feeCents), totalCents: micros(funding.totalCents) };
}

/** Cents as micros, for formatUsdMicros. */
export const centsToMicros = (cents: number) => cents * 10_000;

/** A stored batch as the review screen shows it. Unknown or missing fields read as empty, never as invented values. */
export function toPayoutBatchView(id: string, raw: Record<string, unknown>, ownerUid: string): PayoutBatchView {
    const names = asRecord(raw.payeeNames);
    const nameOf = (uid: string) => (uid === ownerUid ? 'You' : text(names[uid]) || `Collaborator ${uid.slice(-4)}`);
    const transfers = asRecord(raw.transfers);
    const status = text(raw.status);
    return {
        id,
        payoutPeriod: text(raw.payoutPeriod),
        status: KNOWN_STATUSES.has(status) ? status as PayoutBatchStatus : 'unknown',
        revision: micros(raw.revision),
        contentHash: text(raw.contentHash),
        ...(text(raw.approvedContentHash) ? { approvedContentHash: text(raw.approvedContentHash) } : {}),
        stagedNetMicros: micros(raw.stagedNetMicros),
        carriedForwardMicros: micros(raw.carriedForwardMicros),
        heldNetMicros: micros(raw.heldNetMicros),
        awaitingAllocationNetMicros: micros(raw.awaitingAllocationNetMicros),
        recoupmentAppliedMicros: micros(raw.recoupmentAppliedMicros),
        recipients: asArray(raw.recipients).map(recipient => {
            const uid = text(recipient.uid);
            const transfer = asRecord(transfers[uid]);
            const accountStatus = text(recipient.accountStatus);
            return {
                uid,
                name: nameOf(uid),
                role: recipient.role === 'owner' ? 'owner' as const : 'collaborator' as const,
                amountMicros: micros(recipient.amountMicros),
                accountStatus: ACCOUNT_STATUSES.has(accountStatus) ? accountStatus as PayoutRecipientView['accountStatus'] : 'missing' as const,
                ...(text(recipient.blockReason) ? { blockReason: text(recipient.blockReason) } : {}),
                ...(text(transfer.state) ? { transferState: text(transfer.state) as TransferState } : {}),
                ...(text(transfer.lastError) ? { transferError: text(transfer.lastError) } : {}),
            };
        }),
        waits: asArray(raw.legs)
            .filter(leg => text(leg.waitReason) && micros(leg.carryOutMicros) !== 0)
            .map(leg => ({
                uid: text(leg.payeeUid),
                name: nameOf(text(leg.payeeUid)),
                ...(text(leg.releaseId) ? { releaseId: text(leg.releaseId) } : {}),
                amountMicros: micros(leg.carryOutMicros),
                reason: text(leg.waitReason),
            })),
        held: asArray(raw.heldEarnings).map(entry => ({ isrc: text(entry.isrc), netMicros: micros(entry.netMicros), reason: text(entry.reason) })),
        ...(text(raw.stagedAt) ? { stagedAt: text(raw.stagedAt) } : {}),
        ...(toFundingView(raw.funding) ? { funding: toFundingView(raw.funding) } : {}),
    };
}

/** Whether the owner still has to pay by card before collaborators can be paid. */
export const awaitingFunding = (batch: Pick<PayoutBatchView, 'funding'>) =>
    batch.funding?.state === 'unfunded' || batch.funding?.state === 'checkout_open';

/** The owner's batches, newest month first. */
export async function listPayoutBatches(ownerUid: string): Promise<PayoutBatchView[]> {
    const snapshot = await getDocs(query(collection(db, 'payoutBatches'), where('artistId', '==', ownerUid), limit(MAX_BATCHES)));
    return snapshot.docs
        .map(docSnap => toPayoutBatchView(docSnap.id, docSnap.data(), ownerUid))
        .sort((a, b) => (a.payoutPeriod < b.payoutPeriod ? 1 : a.payoutPeriod > b.payoutPeriod ? -1 : 0));
}

export interface ApprovePayoutBatchRequest {
    payoutBatchId: string;
    contentHash: string;
}

export interface ApprovePayoutBatchResponse {
    payoutBatchId: string;
    approvedNow: boolean;
    status: string;
    payees: { payeeUid: string; amountMicros: number; state: TransferState | 'busy'; transferId?: string; error?: string }[];
    /** Present when nothing was sent because the owner's card payment is still due. */
    funding?: PayoutFundingView;
}

export async function approvePayoutBatch(request: ApprovePayoutBatchRequest): Promise<ApprovePayoutBatchResponse> {
    const call = httpsCallable<ApprovePayoutBatchRequest, ApprovePayoutBatchResponse>(functions, 'approvePayoutBatch');
    return (await call(request)).data;
}

export interface PayoutFundingCheckoutRequest {
    payoutBatchId: string;
    successUrl: string;
    cancelUrl: string;
}

export type PayoutFundingCheckoutResponse =
    | { kind: 'checkout'; url: string; sessionId: string }
    /** Stripe already took the payment and indii is recording it. */
    | { kind: 'processing' };

/** The query parameter the Checkout return URLs carry. */
export const PAYOUT_FUNDING_RETURN_PARAM = 'payout_funding';

const STRIPE_RETURN_ORIGINS: ReadonlySet<string> = new Set(['https://app.indii.music', 'https://indii.music', 'https://www.indii.music']);

/** Where Stripe sends the owner back to: this Finance page on an indii origin the server accepts. */
export function payoutFundingReturnUrls(location: Pick<Location, 'origin' | 'hostname'> = window.location): { successUrl: string; cancelUrl: string } {
    const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
    const origin = STRIPE_RETURN_ORIGINS.has(location.origin) || local ? location.origin : 'https://app.indii.music';
    return {
        successUrl: `${origin}/finance?${PAYOUT_FUNDING_RETURN_PARAM}=paid`,
        cancelUrl: `${origin}/finance?${PAYOUT_FUNDING_RETURN_PARAM}=cancelled`,
    };
}

/** Only Stripe's own hosted Checkout is ever opened. */
export function isStripeCheckoutUrl(url: string): boolean {
    try {
        const parsed = new URL(url);
        return parsed.protocol === 'https:' && parsed.hostname === 'checkout.stripe.com';
    } catch {
        return false;
    }
}

export async function createPayoutFundingCheckout(request: PayoutFundingCheckoutRequest): Promise<PayoutFundingCheckoutResponse> {
    const call = httpsCallable<PayoutFundingCheckoutRequest, PayoutFundingCheckoutResponse>(functions, 'createPayoutFundingCheckout');
    return (await call(request)).data;
}

/** Micros as US dollars with cents, e.g. 52_000_000 → "$52.00" (shared, BigInt-exact). */
export { formatUsdMicros } from '@indii/shared';

const USER_FACING_CODES = new Set([
    'functions/not-found',
    'functions/failed-precondition',
    'functions/invalid-argument',
    'functions/permission-denied',
    'functions/resource-exhausted',
    'functions/unauthenticated',
    // Approval refuses a batch that changed since it was shown; the owner needs that message.
    'functions/aborted',
    // Funding refuses a payout that is already paid for.
    'functions/already-exists',
]);

/** Plain message for a failed payout call; internal errors never leak their text. */
export function payoutErrorMessage(error: unknown): string {
    const code = (error as { code?: unknown } | null)?.code;
    const message = (error as { message?: unknown } | null)?.message;
    if (typeof code === 'string' && USER_FACING_CODES.has(code) && typeof message === 'string' && message.trim()) return message;
    return 'Something went wrong on our side. Nothing was paid. Try again in a minute.';
}
