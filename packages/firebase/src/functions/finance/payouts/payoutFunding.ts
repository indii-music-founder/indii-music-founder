import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { stripe } from '../../../stripe/config.js';
import type { PayeeTransfer } from './approvePayoutBatch.js';

/**
 * The artist funds an approved payout batch through Stripe Checkout (BOS plan
 * §4.2, gap 5; owner decision 2026-12-05):
 *
 * - The charge covers only collaborators' transfers. The artist's own share is
 *   kept: their distributor already paid them.
 * - The card fee is a separate "Card processing" line the artist pays, so each
 *   collaborator receives exactly their signed share.
 * - Transfers are sent only after the payment is recorded, and each names the
 *   charge as its `source_transaction`, so they draw on this payment rather
 *   than on indii's own balance.
 */

export const PAYOUT_FUNDING_CHECKOUT_TYPE = 'payout_batch_funding';
/** Stripe's standard US card rate. A card that costs more (e.g. international) leaves indii the difference. */
export const CARD_FEE_BASIS_POINTS = 290;
export const CARD_FEE_FIXED_CENTS = 30;
/** Stripe Checkout's largest USD charge. */
export const MAX_CHECKOUT_CENTS = 99_999_999;

export type FundingState = 'not_needed' | 'unfunded' | 'checkout_open' | 'funded' | 'mismatch';

/** Stored on the batch as `funding`. */
export interface PayoutFunding {
    state: FundingState;
    /** What collaborators are owed on this batch, in cents. */
    owedCents: number;
    /** The card-processing line. */
    feeCents: number;
    totalCents: number;
    /** Bumped when an unpaid Checkout session expires, so the next one gets a new idempotency key. */
    attempt: number;
    checkoutSessionId?: string;
    paymentIntentId?: string;
    chargeId?: string;
    fundedAt?: string;
    lastError?: string;
}

export type FundingRefusalCode = 'INVALID_ARGUMENT' | 'NOT_FOUND' | 'NOT_APPROVED' | 'NOTHING_TO_FUND' | 'ALREADY_FUNDED' | 'TOO_LARGE' | 'FUNDING_MISMATCH';

export class FundingRefusal extends Error {
    constructor(public readonly code: FundingRefusalCode, message: string) {
        super(message);
        this.name = 'FundingRefusal';
    }
}

/** Thrown by execution when a batch still owes collaborators and has not been funded. */
export class PayoutFundingRequired extends Error {
    constructor(public readonly payoutBatchId: string) {
        super(`Payout batch ${payoutBatchId} has not been funded yet; no transfer was attempted.`);
        this.name = 'PayoutFundingRequired';
    }
}

/**
 * The card-processing line for `owedCents`: the smallest fee such that the
 * charge minus Stripe's standard fee still covers what is owed.
 */
export function cardProcessingCents(owedCents: number): number {
    if (!Number.isSafeInteger(owedCents) || owedCents <= 0) return 0;
    const gross = (BigInt(owedCents + CARD_FEE_FIXED_CENTS) * 10_000n + BigInt(10_000 - CARD_FEE_BASIS_POINTS - 1)) / BigInt(10_000 - CARD_FEE_BASIS_POINTS);
    return Number(gross) - owedCents;
}

/** Transfers still to be paid for (not settled, not kept by the owner). */
export const unpaidTransfers = (transfers: Record<string, PayeeTransfer>) =>
    Object.values(transfers).filter(transfer => transfer.state !== 'settled' && transfer.state !== 'kept');

/** The funding a batch needs for its current transfers. */
export function fundingQuote(transfers: Record<string, PayeeTransfer>): PayoutFunding {
    const owedCents = unpaidTransfers(transfers).reduce((total, transfer) => total + transfer.amountCents, 0);
    if (owedCents === 0) return { state: 'not_needed', owedCents: 0, feeCents: 0, totalCents: 0, attempt: 1 };
    const feeCents = cardProcessingCents(owedCents);
    return { state: 'unfunded', owedCents, feeCents, totalCents: owedCents + feeCents, attempt: 1 };
}

/** Whether execution may send transfers: nothing is owed, or the payment is recorded. */
export function fundingCleared(data: FirebaseFirestore.DocumentData): boolean {
    const transfers = (data.transfers ?? {}) as Record<string, PayeeTransfer>;
    if (unpaidTransfers(transfers).length === 0) return true;
    const funding = data.funding as PayoutFunding | undefined;
    return funding?.state === 'funded' && typeof funding.chargeId === 'string' && funding.chargeId.length > 0;
}

export interface CheckoutSessionView {
    id: string;
    url: string | null;
    status: 'open' | 'complete' | 'expired' | null;
    paymentStatus: string;
    amountTotal: number | null;
    currency: string | null;
    paymentIntentId: string | null;
    metadata: Record<string, string>;
}

export interface CheckoutApi {
    create(request: {
        payoutBatchId: string;
        ownerUid: string;
        payoutPeriod: string;
        transferGroup: string;
        owedCents: number;
        feeCents: number;
        successUrl: string;
        cancelUrl: string;
        idempotencyKey: string;
    }): Promise<CheckoutSessionView>;
    retrieve(sessionId: string): Promise<CheckoutSessionView>;
    /** The charge behind a paid PaymentIntent. */
    chargeOf(paymentIntentId: string): Promise<string | null>;
}

const toView = (session: { id: string; url?: string | null; status?: string | null; payment_status?: string; amount_total?: number | null; currency?: string | null; payment_intent?: unknown; metadata?: Record<string, string> | null }): CheckoutSessionView => ({
    id: session.id,
    url: session.url ?? null,
    status: session.status === 'open' || session.status === 'complete' || session.status === 'expired' ? session.status : null,
    paymentStatus: String(session.payment_status ?? ''),
    amountTotal: typeof session.amount_total === 'number' ? session.amount_total : null,
    currency: session.currency ?? null,
    paymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent as { id?: string } | null)?.id ?? null,
    metadata: session.metadata ?? {},
});

export const stripeCheckoutApi: CheckoutApi = {
    async create(request) {
        const metadata = {
            type: PAYOUT_FUNDING_CHECKOUT_TYPE,
            payoutBatchId: request.payoutBatchId,
            ownerUid: request.ownerUid,
            payoutPeriod: request.payoutPeriod,
        };
        const session = await stripe.checkout.sessions.create({
            mode: 'payment',
            payment_method_types: ['card'],
            client_reference_id: request.ownerUid,
            line_items: [
                { price_data: { currency: 'usd', unit_amount: request.owedCents, product_data: { name: `Collaborator payouts, ${request.payoutPeriod}` } }, quantity: 1 },
                { price_data: { currency: 'usd', unit_amount: request.feeCents, product_data: { name: 'Card processing' } }, quantity: 1 },
            ],
            payment_intent_data: { transfer_group: request.transferGroup, description: `indii collaborator payouts ${request.payoutPeriod}`, metadata },
            metadata,
            success_url: request.successUrl,
            cancel_url: request.cancelUrl,
        }, { idempotencyKey: request.idempotencyKey });
        return toView(session);
    },
    async retrieve(sessionId) {
        return toView(await stripe.checkout.sessions.retrieve(sessionId));
    },
    async chargeOf(paymentIntentId) {
        const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
        const charge = intent.latest_charge;
        return typeof charge === 'string' ? charge : charge?.id ?? null;
    },
};

export interface FundingDeps {
    firestore?: FirebaseFirestore.Firestore;
    checkout?: CheckoutApi;
    now?: () => Date;
}

export type FundingCheckoutOutcome =
    | { kind: 'checkout'; url: string; sessionId: string; funding: PayoutFunding }
    /** Stripe already took the payment; the webhook is recording it. */
    | { kind: 'processing'; funding: PayoutFunding };

const BATCH_ID_PATTERN = /^pb_[0-9a-f]{40}$/;
const FUNDABLE_STATUSES: ReadonlySet<string> = new Set(['approved', 'executing', 'partially_settled']);

/** Opens (or reopens) the Stripe Checkout that funds an approved batch. */
export async function createPayoutFundingCheckout(
    params: { ownerUid: string; payoutBatchId: string; successUrl: string; cancelUrl: string },
    deps: FundingDeps = {},
): Promise<FundingCheckoutOutcome> {
    const firestore = deps.firestore ?? admin.firestore();
    const checkout = deps.checkout ?? stripeCheckoutApi;
    const { ownerUid, payoutBatchId } = params;
    if (!BATCH_ID_PATTERN.test(payoutBatchId)) throw new FundingRefusal('INVALID_ARGUMENT', 'payoutBatchId is invalid.');
    const batchRef = firestore.collection('payoutBatches').doc(payoutBatchId);
    const snap = await batchRef.get();
    // Someone else's batch reads the same as a missing one.
    if (!snap.exists || snap.get('artistId') !== ownerUid) throw new FundingRefusal('NOT_FOUND', 'No payout batch with that id belongs to you.');
    const data = snap.data() || {};
    if (!FUNDABLE_STATUSES.has(String(data.status))) throw new FundingRefusal('NOT_APPROVED', 'Approve this payout before paying for it.');

    const stored = data.funding as PayoutFunding | undefined;
    const funding: PayoutFunding = stored ?? fundingQuote((data.transfers ?? {}) as Record<string, PayeeTransfer>);
    if (funding.state === 'funded') throw new FundingRefusal('ALREADY_FUNDED', 'This payout is already paid for. Payments go out from it.');
    if (funding.state === 'not_needed') throw new FundingRefusal('NOTHING_TO_FUND', 'Nobody on this payout needs paying by card.');
    if (funding.state === 'mismatch') throw new FundingRefusal('FUNDING_MISMATCH', 'The payment did not match this payout. Nothing was sent; contact support before paying again.');
    if (funding.totalCents > MAX_CHECKOUT_CENTS) throw new FundingRefusal('TOO_LARGE', 'This payout is larger than one card payment allows.');

    let attempt = funding.attempt;
    if (funding.checkoutSessionId) {
        const existing = await checkout.retrieve(funding.checkoutSessionId);
        if (existing.status === 'open' && existing.url) return { kind: 'checkout', url: existing.url, sessionId: existing.id, funding };
        if (existing.status === 'complete') return { kind: 'processing', funding };
        attempt += 1; // expired unpaid: a fresh session needs a fresh idempotency key
    }

    const session = await checkout.create({
        payoutBatchId,
        ownerUid,
        payoutPeriod: String(data.payoutPeriod),
        transferGroup: String(data.transferGroupId),
        owedCents: funding.owedCents,
        feeCents: funding.feeCents,
        successUrl: params.successUrl,
        cancelUrl: params.cancelUrl,
        idempotencyKey: `${payoutBatchId}:funding:${attempt}`,
    });
    if (!session.url) throw new Error(`Stripe returned no Checkout URL for payout batch ${payoutBatchId}.`);

    const next: PayoutFunding = { ...funding, state: 'checkout_open', attempt, checkoutSessionId: session.id };
    await firestore.runTransaction(async transaction => {
        const live = (await transaction.get(batchRef)).get('funding') as PayoutFunding | undefined;
        // A concurrent call with the same attempt got the same session from Stripe; anything else already moved on.
        if (live?.state === 'funded') throw new FundingRefusal('ALREADY_FUNDED', 'This payout was paid for while opening checkout.');
        transaction.update(batchRef, { funding: next, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
    });
    return { kind: 'checkout', url: session.url, sessionId: session.id, funding: next };
}

export type FundingRecordOutcome = 'funded' | 'already_funded' | 'not_paid' | 'mismatch' | 'ignored';

/**
 * Records a completed funding Checkout from the Stripe webhook. Reads the
 * session back from Stripe rather than trusting the event, and only marks the
 * batch funded when the session, owner, amount and currency all match what
 * the batch asked for. A mismatch is recorded and sends nothing.
 */
export async function recordPayoutBatchFunding(sessionId: string, deps: FundingDeps = {}): Promise<FundingRecordOutcome> {
    const firestore = deps.firestore ?? admin.firestore();
    const checkout = deps.checkout ?? stripeCheckoutApi;
    const now = deps.now ?? (() => new Date());
    const session = await checkout.retrieve(sessionId);
    const payoutBatchId = session.metadata.payoutBatchId;
    if (session.metadata.type !== PAYOUT_FUNDING_CHECKOUT_TYPE || !payoutBatchId || !BATCH_ID_PATTERN.test(payoutBatchId)) return 'ignored';
    if (session.paymentStatus !== 'paid' || !session.paymentIntentId) return 'not_paid';
    const chargeId = await checkout.chargeOf(session.paymentIntentId);

    const batchRef = firestore.collection('payoutBatches').doc(payoutBatchId);
    return firestore.runTransaction(async transaction => {
        const snap = await transaction.get(batchRef);
        const funding = snap.get('funding') as PayoutFunding | undefined;
        if (funding?.state === 'funded') {
            if (funding.checkoutSessionId === session.id) return 'already_funded' as const;
            logger.error('[payoutFunding] A second paid Checkout for an already funded batch; refund it by hand.', { payoutBatchId, sessionId: session.id });
            transaction.update(batchRef, { duplicateFundingSessionIds: admin.firestore.FieldValue.arrayUnion(session.id) });
            return 'mismatch' as const;
        }
        const problem = !snap.exists ? 'the batch does not exist'
            : snap.get('artistId') !== session.metadata.ownerUid ? 'the payer is not the batch owner'
                : !funding || funding.checkoutSessionId !== session.id ? 'the session is not the one this batch opened'
                    : session.amountTotal !== funding.totalCents || session.currency !== 'usd' ? `the payment (${session.amountTotal} ${session.currency}) is not the ${funding.totalCents} usd asked for`
                        : !chargeId ? 'Stripe returned no charge for the payment' : null;
        if (problem) {
            logger.error('[payoutFunding] Funding payment does not match its batch; nothing will be sent.', { payoutBatchId, sessionId: session.id, problem });
            if (snap.exists && funding) {
                transaction.update(batchRef, { funding: { ...funding, state: 'mismatch', lastError: problem.slice(0, 300) }, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            }
            return 'mismatch' as const;
        }
        const funded: PayoutFunding = { ...funding!, state: 'funded', paymentIntentId: session.paymentIntentId!, chargeId: chargeId!, fundedAt: now().toISOString() };
        delete funded.lastError;
        transaction.update(batchRef, { funding: funded, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        return 'funded' as const;
    });
}
