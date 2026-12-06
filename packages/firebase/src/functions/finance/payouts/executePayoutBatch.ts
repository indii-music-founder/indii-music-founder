import * as admin from 'firebase-admin';
import { stripe } from '../../../stripe/config.js';
import { recordDomainEventInTransaction } from '../../music/canonicalMusicCatalogStore.js';
import { EXECUTION_STATUSES, type PayeeTransfer } from './approvePayoutBatch.js';
import { fundingCleared, PayoutFundingRequired, type PayoutFunding } from './payoutFunding.js';

/**
 * Transfers for an approved payout batch (BOS plan §4.2 step 4). Safe to run
 * again at any time: a settled payee is never paid twice.
 *
 * - Each payee is claimed in a transaction first, so two runs never send the
 *   same payee's transfer at once (a claim expires after CLAIM_LEASE_MS).
 * - Each Stripe call carries the idempotency key `${batchId}:${payeeUid}:${attempt}`.
 *   The attempt only changes after Stripe definitely refused, when no transfer
 *   exists, so a retry after an unknown outcome reuses the same key.
 * - After an unknown outcome (timeout, network, Stripe 5xx) the next run first
 *   looks for the transfer by its transfer group before creating anything,
 *   because Stripe keeps idempotency keys for only 24 hours.
 * - Nothing is sent until the owner's funding payment is recorded
 *   (payoutFunding.ts); each transfer then draws on that charge
 *   (`source_transaction`), never on indii's own balance. The owner's kept
 *   share is never transferred.
 */

export const CLAIM_LEASE_MS = 2 * 60 * 1000;

export interface TransferRequest {
    amountCents: number;
    destination: string;
    transferGroup: string;
    description: string;
    metadata: Record<string, string>;
    idempotencyKey: string;
    /** The funding charge the transfer draws on. */
    sourceTransaction?: string;
}

export interface TransferApi {
    create(request: TransferRequest): Promise<{ id: string }>;
    /** An earlier transfer for this payee and attempt in the group, if Stripe has one. */
    findExisting(transferGroup: string, metadata: { payoutBatchId: string; payeeUid: string; attempt: string }): Promise<{ id: string } | null>;
}

export const stripeTransferApi: TransferApi = {
    async create(request) {
        const transfer = await stripe.transfers.create({
            amount: request.amountCents,
            currency: 'usd',
            destination: request.destination,
            transfer_group: request.transferGroup,
            description: request.description,
            metadata: request.metadata,
            ...(request.sourceTransaction ? { source_transaction: request.sourceTransaction } : {}),
        }, { idempotencyKey: request.idempotencyKey });
        return { id: transfer.id };
    },
    async findExisting(transferGroup, metadata) {
        // One page is enough: a batch has at most a few hundred payees, and
        // each payee has one transfer per attempt.
        const page = await stripe.transfers.list({ transfer_group: transferGroup, limit: 100 });
        const match = page.data.find(transfer =>
            transfer.metadata?.payoutBatchId === metadata.payoutBatchId
            && transfer.metadata?.payeeUid === metadata.payeeUid
            && transfer.metadata?.attempt === metadata.attempt);
        return match ? { id: match.id } : null;
    },
};

/** Stripe answered and created nothing; any other failure might have created a transfer. */
export function isDefiniteRefusal(error: unknown): boolean {
    const type = (error as { type?: unknown } | null)?.type;
    return type === 'StripeInvalidRequestError' || type === 'StripePermissionError' || type === 'StripeAuthenticationError' || type === 'StripeCardError';
}

export interface ExecuteDeps {
    firestore?: FirebaseFirestore.Firestore;
    transfers?: TransferApi;
    now?: () => Date;
}

export interface PayeeResult {
    payeeUid: string;
    amountMicros: number;
    state: TransferState | 'busy';
    transferId?: string;
    error?: string;
}
type TransferState = PayeeTransfer['state'];

export interface ExecutionResult {
    payoutBatchId: string;
    status: string;
    payees: PayeeResult[];
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error)).slice(0, 500);

/** Batch status from its payees' transfer states. The owner's kept share counts as done. */
export function statusFromTransfers(transfers: Record<string, PayeeTransfer>): 'settled' | 'partially_settled' | 'executing' {
    const states = Object.values(transfers).map(transfer => transfer.state).filter(state => state !== 'kept');
    if (states.every(state => state === 'settled')) return 'settled';
    return states.some(state => state === 'settled') ? 'partially_settled' : 'executing';
}

export async function executePayoutBatch(payoutBatchId: string, deps: ExecuteDeps = {}): Promise<ExecutionResult> {
    const firestore = deps.firestore ?? admin.firestore();
    const api = deps.transfers ?? stripeTransferApi;
    const now = deps.now ?? (() => new Date());
    const batchRef = firestore.collection('payoutBatches').doc(payoutBatchId);

    const initial = await batchRef.get();
    const initialData = initial.data() || {};
    if (!initial.exists || !EXECUTION_STATUSES.has(String(initialData.status))) {
        throw new Error(`Payout batch ${payoutBatchId} is not approved; no transfer was attempted.`);
    }
    if (!fundingCleared(initialData)) throw new PayoutFundingRequired(payoutBatchId);
    const sourceTransaction = (initialData.funding as PayoutFunding | undefined)?.chargeId;
    const ownerUid = String(initialData.artistId);
    const transferGroup = String(initialData.transferGroupId);
    const payoutPeriod = String(initialData.payoutPeriod);
    const payeeOrder = Object.keys((initialData.transfers ?? {}) as Record<string, PayeeTransfer>).sort((a, b) => (a === ownerUid ? -1 : b === ownerUid ? 1 : a < b ? -1 : 1));

    /** Reads the batch's transfers in a transaction, lets `change` edit one payee, and writes back with the new status. */
    const updatePayee = (payeeUid: string, change: (current: PayeeTransfer, transaction: FirebaseFirestore.Transaction) => PayeeTransfer | null) =>
        firestore.runTransaction(async transaction => {
            const snap = await transaction.get(batchRef);
            const transfers = { ...((snap.get('transfers') ?? {}) as Record<string, PayeeTransfer>) };
            const current = transfers[payeeUid];
            if (!current) throw new Error(`Payee ${payeeUid} is not on batch ${payoutBatchId}.`);
            const next = change(current, transaction);
            if (!next) return current;
            transfers[payeeUid] = next;
            transaction.update(batchRef, { transfers, status: statusFromTransfers(transfers), updatedAt: admin.firestore.FieldValue.serverTimestamp() });
            return next;
        });

    const recordEvent = (transaction: FirebaseFirestore.Transaction, eventType: 'payout.transfer_settled' | 'payout.transfer_failed', transfer: PayeeTransfer, nowIso: string) => {
        recordDomainEventInTransaction(transaction, firestore, { kind: 'user', id: ownerUid }, {
            schemaVersion: 'music-domain-event.v1',
            eventId: `${eventType}:${payoutBatchId}:${transfer.payeeUid}:${transfer.attempt}`,
            eventType,
            subject: { entityId: `payout_batch:${payoutBatchId}`, entityType: 'payout_batch' },
            relatedEntities: [],
            occurredAt: nowIso,
            recordedAt: nowIso,
            details: {
                payoutPeriod,
                payeeUid: transfer.payeeUid,
                amountMicros: transfer.amountMicros,
                attempt: transfer.attempt,
                moneyMoved: eventType === 'payout.transfer_settled',
                ...(transfer.transferId ? { transferId: transfer.transferId } : {}),
                ...(transfer.lastError ? { error: transfer.lastError } : {}),
            },
            provenance: { state: 'DOCUMENTED', sourceType: 'EXTERNAL_SERVICE', sourceId: 'stripe_transfers', evidence: [], observedAt: nowIso },
        });
    };

    const settle = (payeeUid: string, attempt: number, transferId: string) => updatePayee(payeeUid, (current, transaction) => {
        if (current.state === 'settled' || current.attempt !== attempt) return null;
        const nowIso = now().toISOString();
        const next: PayeeTransfer = { ...current, state: 'settled', transferId, settledAt: nowIso };
        delete next.claimedAt;
        delete next.lastError;
        recordEvent(transaction, 'payout.transfer_settled', next, nowIso);
        return next;
    });

    const payees: PayeeResult[] = [];
    for (const payeeUid of payeeOrder) {
        // 1. Claim. A settled payee is skipped; a fresh claim by another run is left alone.
        let claimed: { transfer: PayeeTransfer; lookFirst: boolean } | 'busy' | null = null;
        await updatePayee(payeeUid, current => {
            if (current.state === 'settled' || current.state === 'kept') { claimed = null; return null; }
            const nowMs = now().getTime();
            if (current.state === 'in_flight' && current.claimedAt && nowMs - Date.parse(current.claimedAt) < CLAIM_LEASE_MS) { claimed = 'busy'; return null; }
            const next: PayeeTransfer = {
                ...current,
                state: 'in_flight',
                attempt: current.state === 'failed' ? current.attempt + 1 : current.attempt,
                claimedAt: new Date(nowMs).toISOString(),
            };
            claimed = { transfer: next, lookFirst: current.state === 'in_flight' };
            return next;
        });
        const claim = claimed as { transfer: PayeeTransfer; lookFirst: boolean } | 'busy' | null;
        const live = ((await batchRef.get()).get('transfers') ?? {}) as Record<string, PayeeTransfer>;
        if (claim === null) {
            payees.push({ payeeUid, amountMicros: live[payeeUid]!.amountMicros, state: live[payeeUid]!.state, transferId: live[payeeUid]!.transferId });
            continue;
        }
        if (claim === 'busy') {
            payees.push({ payeeUid, amountMicros: live[payeeUid]!.amountMicros, state: 'busy' });
            continue;
        }
        const { transfer, lookFirst } = claim;
        const metadata = { payoutBatchId, payeeUid, attempt: String(transfer.attempt), payoutPeriod, ownerUid };

        // 2. After an unknown outcome, find the transfer before sending another.
        try {
            const existing = lookFirst ? await api.findExisting(transferGroup, metadata) : null;
            const sent = existing ?? await api.create({
                amountCents: transfer.amountCents,
                destination: String(transfer.stripeAccountId),
                transferGroup,
                ...(sourceTransaction ? { sourceTransaction } : {}),
                description: `indii royalty payout ${payoutPeriod}`,
                metadata,
                idempotencyKey: `${payoutBatchId}:${payeeUid}:${transfer.attempt}`,
            });
            const settled = await settle(payeeUid, transfer.attempt, sent.id);
            payees.push({ payeeUid, amountMicros: transfer.amountMicros, state: settled.state, transferId: settled.transferId });
        } catch (error) {
            const definite = isDefiniteRefusal(error);
            const message = errorText(error);
            const after = await updatePayee(payeeUid, (current, transaction) => {
                if (current.state !== 'in_flight' || current.attempt !== transfer.attempt) return null;
                if (!definite) return { ...current, lastError: message };
                const nowIso = now().toISOString();
                const next: PayeeTransfer = { ...current, state: 'failed', lastError: message };
                delete next.claimedAt;
                recordEvent(transaction, 'payout.transfer_failed', next, nowIso);
                return next;
            });
            payees.push({ payeeUid, amountMicros: transfer.amountMicros, state: after.state, error: message });
        }
    }

    // A batch whose only line is the owner's kept share moves no money; the
    // loop wrote nothing for it, so set its status from its transfers here.
    const status = await firestore.runTransaction(async transaction => {
        const snap = await transaction.get(batchRef);
        const current = String(snap.get('status'));
        const next = statusFromTransfers((snap.get('transfers') ?? {}) as Record<string, PayeeTransfer>);
        if (current === next || !EXECUTION_STATUSES.has(current)) return current;
        transaction.update(batchRef, { status: next, updatedAt: admin.firestore.FieldValue.serverTimestamp() });
        return next;
    });
    return { payoutBatchId, status, payees };
}
