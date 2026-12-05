import * as admin from 'firebase-admin';
import { recordDomainEventInTransaction } from '../../music/canonicalMusicCatalogStore.js';
import { MICROS_PER_CENT, payoutBatchContentHash, type PayoutLeg } from './payoutPlan.js';
import {
    carryFingerprint,
    commitCarries,
    consumedEarningsIds,
    parseCarries,
    type StagedRecipient,
} from './stagePayoutBatch.js';
import { fundingQuote } from './payoutFunding.js';
import { readStripeAccountId, verifyStripeAccount, type StripeAccountCheck } from './stripeAccounts.js';

/**
 * Owner approval of a staged payout batch (BOS plan §4.2 step 3). Approval is
 * bound to the batch's content hash: it applies only to the exact figures the
 * owner reviewed, and only while nothing they depend on has changed. Approval
 * itself moves no money: the owner then funds collaborators' transfers through
 * Stripe Checkout (payoutFunding.ts), and executePayoutBatch sends them. The
 * owner's own share is kept and never transferred.
 */

export const APPROVABLE_STATUS = 'staged_pending_approval';
/** Statuses after approval. Calling approve again with the approved hash resumes transfers. */
export const EXECUTION_STATUSES: ReadonlySet<string> = new Set(['approved', 'executing', 'partially_settled', 'settled']);
const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
const BATCH_ID_PATTERN = /^pb_[0-9a-f]{40}$/;
const MAX_CARRIES = 1000;
const MAX_PRIOR_BATCHES = 1000;

export type ApprovalRefusalCode =
    | 'INVALID_ARGUMENT'
    | 'NOT_FOUND'
    | 'NOT_APPROVABLE'
    | 'BATCH_CHANGED'
    | 'BATCH_INTEGRITY'
    | 'CARRY_CHANGED'
    | 'EARNINGS_ALREADY_PAID'
    | 'PAYEE_NOT_READY'
    | 'BATCH_TOO_LARGE';

export class ApprovalRefusal extends Error {
    constructor(public readonly code: ApprovalRefusalCode, message: string) {
        super(message);
        this.name = 'ApprovalRefusal';
    }
}

/** `kept`: the owner's own share, which stays with them and is never transferred. */
export type TransferState = 'pending' | 'in_flight' | 'settled' | 'failed' | 'kept';

/** One payee's transfer, stored on the batch under transfers.{payeeUid}. */
export interface PayeeTransfer {
    payeeUid: string;
    role: 'owner' | 'collaborator';
    /** Null for the owner's kept share. */
    stripeAccountId: string | null;
    amountMicros: number;
    amountCents: number;
    state: TransferState;
    /** Bumped only after Stripe definitely refused, so a retry gets a new idempotency key. */
    attempt: number;
    transferId?: string;
    claimedAt?: string;
    lastError?: string;
    settledAt?: string;
}

export interface ApproveDeps {
    firestore?: FirebaseFirestore.Firestore;
    verifyAccount?: (accountId: string) => Promise<StripeAccountCheck>;
    now?: () => Date;
}

export interface ApprovalOutcome {
    payoutBatchId: string;
    /** True when this call approved the batch; false when it was already approved with this hash. */
    approvedNow: boolean;
    status: string;
}

function storedRecipients(data: FirebaseFirestore.DocumentData): StagedRecipient[] {
    return Array.isArray(data.recipients) ? data.recipients as StagedRecipient[] : [];
}

/** The hash over the batch's stored content, recomputed rather than trusted. */
export function recomputeContentHash(data: FirebaseFirestore.DocumentData): string {
    return payoutBatchContentHash({
        artistId: String(data.artistId),
        payoutPeriod: String(data.payoutPeriod),
        legs: Array.isArray(data.legs) ? data.legs as PayoutLeg[] : [],
        recipients: storedRecipients(data).map(recipient => ({ uid: recipient.uid, amountMicros: recipient.amountMicros, stripeAccountId: recipient.stripeAccountId })),
        carrySnapshot: Array.isArray(data.carrySnapshot) ? data.carrySnapshot : [],
        earningsDocIds: Array.isArray(data.earningsDocIds) ? data.earningsDocIds : [],
    });
}

export function transfersFor(recipients: readonly StagedRecipient[]): Record<string, PayeeTransfer> {
    const transfers: Record<string, PayeeTransfer> = {};
    recipients.forEach(recipient => {
        const kept = recipient.role === 'owner' && recipient.accountStatus === 'kept_by_owner';
        if (!kept && (!recipient.stripeAccountId || recipient.accountStatus !== 'verified')) {
            throw new ApprovalRefusal('PAYEE_NOT_READY', `Payee ${recipient.uid} has no verified Stripe account on this batch. Stage the batch again once they finish Stripe onboarding.`);
        }
        if (!Number.isSafeInteger(recipient.amountMicros) || recipient.amountMicros <= 0 || recipient.amountMicros % MICROS_PER_CENT !== 0) {
            throw new ApprovalRefusal('BATCH_INTEGRITY', `Payee ${recipient.uid}'s amount (${recipient.amountMicros} micros) is not a positive whole number of cents. Nothing was approved.`);
        }
        if (transfers[recipient.uid]) throw new ApprovalRefusal('BATCH_INTEGRITY', `Payee ${recipient.uid} appears twice on this batch. Nothing was approved.`);
        transfers[recipient.uid] = {
            payeeUid: recipient.uid,
            role: recipient.role,
            stripeAccountId: kept ? null : recipient.stripeAccountId,
            amountMicros: recipient.amountMicros,
            amountCents: recipient.amountMicros / MICROS_PER_CENT,
            state: kept ? 'kept' : 'pending',
            attempt: 1,
        };
    });
    return transfers;
}

export async function approvePayoutBatch(
    params: { ownerUid: string; payoutBatchId: string; contentHash: string },
    deps: ApproveDeps = {},
): Promise<ApprovalOutcome> {
    const firestore = deps.firestore ?? admin.firestore();
    const verifyAccount = deps.verifyAccount ?? verifyStripeAccount;
    const now = deps.now ?? (() => new Date());
    const { ownerUid, payoutBatchId, contentHash } = params;
    if (!BATCH_ID_PATTERN.test(payoutBatchId)) throw new ApprovalRefusal('INVALID_ARGUMENT', 'payoutBatchId is invalid.');
    if (!CONTENT_HASH_PATTERN.test(contentHash)) throw new ApprovalRefusal('INVALID_ARGUMENT', 'contentHash must be the 64-character hash shown with the batch.');

    const batchRef = firestore.collection('payoutBatches').doc(payoutBatchId);
    const first = await batchRef.get();
    // Someone else's batch reads the same as a missing one.
    if (!first.exists || first.get('artistId') !== ownerUid) throw new ApprovalRefusal('NOT_FOUND', 'No payout batch with that id belongs to you.');
    const firstData = first.data() || {};
    if (EXECUTION_STATUSES.has(String(firstData.status))) {
        if (firstData.approvedContentHash !== contentHash) {
            throw new ApprovalRefusal('BATCH_CHANGED', 'This batch was already approved with different figures. Nothing changed.');
        }
        return { payoutBatchId, approvedNow: false, status: String(firstData.status) };
    }
    if (firstData.status !== APPROVABLE_STATUS) {
        throw new ApprovalRefusal('NOT_APPROVABLE', `This batch is ${String(firstData.status)} and cannot be approved. ${firstData.status === 'carried_forward' ? 'Nothing was due.' : 'Stage it again once every payee can be paid.'}`);
    }
    if (firstData.contentHash !== contentHash) {
        throw new ApprovalRefusal('BATCH_CHANGED', 'The batch changed since you reviewed it. Review the new figures and approve again.');
    }

    // Ask Stripe again: an account can lose payouts (or owe tax details)
    // between staging and approval. One payee at a time, for rate limits.
    const recipients = storedRecipients(firstData).filter(recipient => recipient.accountStatus !== 'kept_by_owner');
    for (const recipient of recipients) {
        const current = await readStripeAccountId(firestore, recipient.uid);
        if (!current || current !== recipient.stripeAccountId) {
            throw new ApprovalRefusal('PAYEE_NOT_READY', `Payee ${recipient.uid}'s Stripe account changed since staging. Stage the batch again and review it.`);
        }
        const check = await verifyAccount(current);
        if (!check.verified) {
            throw new ApprovalRefusal('PAYEE_NOT_READY', `Payee ${recipient.uid} cannot be paid right now: ${check.reason ?? 'Stripe account check failed.'} Nothing was approved.`);
        }
    }

    const userRef = firestore.collection('users').doc(ownerUid);
    return firestore.runTransaction(async transaction => {
        const [batchSnap, liveCarries, liveBatches] = await Promise.all([
            transaction.get(batchRef),
            transaction.get(userRef.collection('payout_carry').limit(MAX_CARRIES + 1)),
            transaction.get(firestore.collection('payoutBatches').where('artistId', '==', ownerUid).limit(MAX_PRIOR_BATCHES + 1)),
        ]);
        const data = batchSnap.data() || {};
        if (data.status !== APPROVABLE_STATUS || data.contentHash !== contentHash) {
            throw new ApprovalRefusal('BATCH_CHANGED', 'The batch changed while approving. Review it again.');
        }
        if (recomputeContentHash(data) !== contentHash) {
            throw new ApprovalRefusal('BATCH_INTEGRITY', 'The stored batch does not match its own hash. Nothing was approved; stage it again.');
        }
        if (liveCarries.size > MAX_CARRIES || liveBatches.size > MAX_PRIOR_BATCHES) {
            throw new ApprovalRefusal('BATCH_TOO_LARGE', 'Too many carried balances or batches to check. Nothing was approved.');
        }
        const snapshot = (Array.isArray(data.carrySnapshot) ? data.carrySnapshot : []) as { carryId: string; amountMicros: number }[];
        if (carryFingerprint(parseCarries(liveCarries.docs)) !== carryFingerprint(snapshot.map(carry => ({ ...carry, bucketId: '', payeeUid: '' })))) {
            throw new ApprovalRefusal('CARRY_CHANGED', 'Carried balances changed since this batch was staged. Stage it again and review it.');
        }
        const consumed = consumedEarningsIds(liveBatches.docs, payoutBatchId);
        const overlap = (Array.isArray(data.earningsDocIds) ? data.earningsDocIds as string[] : []).filter(id => consumed.has(id));
        if (overlap.length > 0) {
            throw new ApprovalRefusal('EARNINGS_ALREADY_PAID', `${overlap.length} earnings record(s) in this batch were already paid in another batch. Stage it again.`);
        }
        const transfers = transfersFor(storedRecipients(data));
        const nowIso = now().toISOString();
        transaction.update(batchRef, {
            status: 'approved',
            approvedContentHash: contentHash,
            approvedBy: ownerUid,
            approvedAt: nowIso,
            transfers,
            // What the owner pays by card before anything is sent.
            funding: fundingQuote(transfers),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        // Approval makes the batch final, so its carry-outs become the balances.
        commitCarries(transaction, userRef, payoutBatchId, (data.legs ?? []) as PayoutLeg[]);
        recordDomainEventInTransaction(transaction, firestore, { kind: 'user', id: ownerUid }, {
            schemaVersion: 'music-domain-event.v1',
            eventId: `payout.batch_approved:${payoutBatchId}`,
            eventType: 'payout.batch_approved',
            subject: { entityId: `payout_batch:${payoutBatchId}`, entityType: 'payout_batch' },
            relatedEntities: [],
            occurredAt: nowIso,
            recordedAt: nowIso,
            details: {
                payoutPeriod: String(data.payoutPeriod),
                revision: Number(data.revision) || 0,
                contentHash,
                stagedNetMicros: Number(data.stagedNetMicros) || 0,
                recipientCount: Object.keys(transfers).length,
                moneyMoved: false,
            },
            provenance: { state: 'DOCUMENTED', sourceType: 'USER', sourceId: 'approve_payout_batch', evidence: [], observedAt: nowIso },
        });
        return { payoutBatchId, approvedNow: true, status: 'approved' };
    });
}
