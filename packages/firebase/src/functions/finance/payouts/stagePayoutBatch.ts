import { createHash } from 'node:crypto';

import * as admin from 'firebase-admin';
import {
    AdminLedgerReceiptSchema,
    PayoutScheduleSchema,
    type AdminLedgerReceipt,
} from '@indii/shared';

import { recordDomainEventInTransaction } from '../../music/canonicalMusicCatalogStore.js';
import {
    applyOwnerRecoupment,
    payoutBatchContentHash,
    planLegs,
    recipientTotals,
    routeEarnings,
    type CarryBalance,
    type HeldEarnings,
    type IsrcEarnings,
    type PayoutLeg,
    type ScheduleRoute,
} from './payoutPlan.js';
import { readStripeAccountId, verifyStripeAccount, type StripeAccountCheck } from './stripeAccounts.js';

/**
 * Stages one payout batch for an owner and a month (BOS plan §4.2 step 2).
 * Reads everything, plans with the pure rules in payoutPlan.ts, verifies every
 * payee with Stripe, then writes the batch (and its event) in one transaction
 * that re-checks nothing it relied on changed. Never moves money: transfers
 * happen only after the owner approves this exact batch (approvePayoutBatch).
 *
 * One batch per owner per month (deterministic id). A month's batch can be
 * restaged until it is approved; after that, earnings that arrive late for it
 * are picked up by the next month's batch, because a batch takes every
 * unconsumed earning up to its month, not just that month's.
 */

export const PAYOUT_PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Statuses after which a batch's earnings and carry changes are committed. */
export const FINAL_BATCH_STATUSES: ReadonlySet<string> = new Set(['approved', 'executing', 'partially_settled', 'settled', 'carried_forward']);

const MAX_LEDGER_RECEIPTS_SCANNED = 2000;
const MAX_SCHEDULES = 500;
const MAX_CARRIES = 1000;
const MAX_PRIOR_BATCHES = 1000;
const MAX_EARNINGS_PER_BATCH = 5000;
const MAX_HELD_EARNINGS_RECORDED = 100;
const CLAIM_READ_CHUNK = 200;
/** Reading this many balances without finding the end counts as costs still owed. */
const MAX_RECOUPMENT_BALANCES = 500;

export const NO_MONEY_MOVED_WARNING =
    'Staging moves no money: no Stripe transfer or payout was created or scheduled. Nothing is paid until the owner approves this exact batch.';

/** For a staging attempt that failed before writing anything. */
export const NOTHING_STAGED_WARNING = 'Nothing was staged and no money moved.';

export type StageRefusalCode =
    | 'UNVERIFIED_SPLIT_DOCUMENTS'
    | 'LEDGER_SCAN_LIMIT'
    | 'TOO_MANY_RECORDS'
    | 'BATCH_ALREADY_FINAL'
    | 'STAGING_RACE';

export class StageRefusal extends Error {
    constructor(public readonly code: StageRefusalCode, message: string, public readonly retryable = false) {
        super(message);
        this.name = 'StageRefusal';
    }
}

export interface StagedRecipient {
    uid: string;
    role: 'owner' | 'collaborator';
    amountMicros: number;
    stripeAccountId: string | null;
    /**
     * `kept_by_owner`: the artist's own share. Their distributor already paid
     * them, so it is not transferred and needs no Stripe account (BOS plan
     * §4.2; the artist funds only collaborators' payouts).
     */
    accountStatus: 'verified' | 'blocked' | 'missing' | 'kept_by_owner';
    blockReason?: string;
}

/** Whether a staged recipient still needs a payout-capable Stripe account. */
export const needsPayoutAccount = (recipient: Pick<StagedRecipient, 'accountStatus'>) =>
    recipient.accountStatus !== 'verified' && recipient.accountStatus !== 'kept_by_owner';

/** Event details hold at most this many entries per array (MusicDomainEventSchema). */
const MAX_EVENT_ARRAY = 100;

/**
 * Who is in a staged batch and who cannot be paid yet, as flat arrays (event
 * details allow only primitive arrays). The collaborator view reads these to
 * show a payee money that waits on their own payout setup (BOS plan §6.1).
 */
export function payeeReadiness(recipients: readonly StagedRecipient[]) {
    const waiting = recipients.filter(needsPayoutAccount).slice(0, MAX_EVENT_ARRAY);
    return {
        recipientUids: recipients.slice(0, MAX_EVENT_ARRAY).map(recipient => recipient.uid),
        recipientsTruncated: recipients.length > MAX_EVENT_ARRAY,
        waitingPayeeUids: waiting.map(recipient => recipient.uid),
        waitingAmountsMicros: waiting.map(recipient => recipient.amountMicros),
        waitingAccountStatuses: waiting.map(recipient => recipient.accountStatus),
    };
}

export type BatchStatus = 'staged_pending_approval' | 'blocked_no_verified_recipients' | 'blocked_unpayable_recipient' | 'carried_forward';

export interface StagePayoutBatchResult {
    outcome: 'staged' | 'nothing_to_stage';
    warnings: string[];
    data: {
        artistId: string;
        payoutPeriod: string;
        payoutBatchId?: string;
        contentHash?: string;
        revision?: number;
        status?: BatchStatus;
        stagedNetMicros: number;
        carriedForwardMicros: number;
        earningsCount: number;
        earningsNetMicros: number;
        /** Earnings left for later because allocation has not withheld recoupment from them yet. */
        awaitingAllocationNetMicros: number;
        heldNetMicros: number;
        heldEarnings: HeldEarnings[];
        recoupmentAppliedMicros: number;
        recipients: StagedRecipient[];
        legs: PayoutLeg[];
    };
}

export interface StageDeps {
    firestore?: FirebaseFirestore.Firestore;
    verifyAccount?: (accountId: string) => Promise<StripeAccountCheck>;
    now?: () => Date;
}

const sha = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex');
export const payoutBatchIdFor = (artistId: string, payoutPeriod: string) => `pb_${sha(artistId, payoutPeriod).slice(0, 40)}`;
/** Same id calculateRoyaltyAllocations gives the claim that records recoupment applied to an earning. */
const allocationClaimIdFor = (userId: string, sourceReceiptId: string, earningsId: string) => `allocation_${sha(userId, sourceReceiptId, earningsId).slice(0, 48)}`;

/** Earnings ISRCs are stored hyphen-free and upper-case; receipt ISRCs keep release metadata's spelling. */
export function normalizeIsrc(value: string): string {
    return value.replace(/-/g, '').trim().toUpperCase();
}

/** Micros-first ledger read, mirroring calculateRecoupment conventions. */
function ledgerMicros(microsValue: unknown, decimalValue?: unknown): number {
    if (Number.isSafeInteger(microsValue)) return Number(microsValue);
    if (typeof decimalValue === 'number' && Number.isFinite(decimalValue)) return Math.round(decimalValue * 1_000_000);
    return 0;
}

/** Earliest day of the earnings period, or null when the doc carries none. */
function periodStart(period: unknown): string | null {
    if (!period || typeof period !== 'object') return null;
    const { startDate, endDate } = period as { startDate?: unknown; endDate?: unknown };
    return typeof startDate === 'string' && typeof endDate === 'string' ? startDate : null;
}

async function readLatestLedgerReceiptsByIsrc(
    userRef: FirebaseFirestore.DocumentReference,
    isrcs: Set<string>,
): Promise<Map<string, { id: string; receipt: AdminLedgerReceipt | null; lockedAt: string }>> {
    const latest = new Map<string, { id: string; receipt: AdminLedgerReceipt | null; lockedAt: string }>();
    if (isrcs.size === 0) return latest;
    const snapshot = await userRef.collection('admin_ledger').limit(MAX_LEDGER_RECEIPTS_SCANNED + 1).get();
    if (snapshot.docs.length > MAX_LEDGER_RECEIPTS_SCANNED) {
        throw new StageRefusal('LEDGER_SCAN_LIMIT', `The admin ledger has more than ${MAX_LEDGER_RECEIPTS_SCANNED} receipts; split receipts could not be fully checked. Nothing was staged.`);
    }
    // Matching happens in memory: an exact-match query would miss a receipt
    // whose ISRC is spelled differently, letting a shared split slip through
    // as "no receipt". A receipt that fails the schema always wins.
    snapshot.docs.forEach(doc => {
        const data = doc.data() || {};
        const isrc = normalizeIsrc(typeof data.identifiers?.isrc === 'string' ? data.identifiers.isrc : '');
        if (!isrc || !isrcs.has(isrc)) return;
        const parsed = AdminLedgerReceiptSchema.safeParse(data);
        const lockedAt = typeof data.lockedAt === 'string' ? data.lockedAt : '';
        const current = latest.get(isrc);
        if (!parsed.success) {
            latest.set(isrc, { id: doc.id, receipt: null, lockedAt });
            return;
        }
        if (current && (current.receipt === null || current.lockedAt >= lockedAt)) return;
        latest.set(isrc, { id: doc.id, receipt: parsed.data, lockedAt });
    });
    return latest;
}

async function readSchedules(userRef: FirebaseFirestore.DocumentReference, warnings: string[]) {
    const snapshot = await userRef.collection('payout_schedules').limit(MAX_SCHEDULES + 1).get();
    if (snapshot.size > MAX_SCHEDULES) throw new StageRefusal('TOO_MANY_RECORDS', `More than ${MAX_SCHEDULES} payout schedules; nothing was staged.`);
    const byIsrc = new Map<string, ScheduleRoute>();
    const byRelease = new Map<string, ScheduleRoute>();
    snapshot.docs.forEach(doc => {
        const parsed = PayoutScheduleSchema.safeParse(doc.data());
        if (!parsed.success) {
            warnings.push(`Payout schedule ${doc.id} failed validation and was ignored; its release's shared splits are held until it is saved again.`);
            return;
        }
        const receiptIdByIsrc = new Map<string, string>();
        parsed.data.receipts.forEach(ref => { if (ref.isrc) receiptIdByIsrc.set(normalizeIsrc(ref.isrc), ref.ledgerReceiptId); });
        const route: ScheduleRoute = {
            releaseId: parsed.data.releaseId,
            cadence: parsed.data.cadence,
            minimumPayoutMicros: parsed.data.minimumPayoutMicros,
            receiptIdByIsrc,
        };
        byRelease.set(route.releaseId, route);
        receiptIdByIsrc.forEach((_id, isrc) => byIsrc.set(isrc, route));
    });
    return { byIsrc, byRelease };
}

export function parseCarries(docs: FirebaseFirestore.QueryDocumentSnapshot[]): CarryBalance[] {
    return docs.map(doc => {
        const data = doc.data() || {};
        return {
            carryId: doc.id,
            bucketId: String(data.bucketId ?? ''),
            ...(typeof data.releaseId === 'string' ? { releaseId: data.releaseId } : {}),
            payeeUid: String(data.payeeUid ?? ''),
            amountMicros: Number.isSafeInteger(data.amountMicros) ? Number(data.amountMicros) : 0,
        };
    }).filter(carry => carry.bucketId && carry.payeeUid);
}

/** Earnings ids already paid (or carried) by a finalized batch for this owner. */
export function consumedEarningsIds(batchDocs: FirebaseFirestore.QueryDocumentSnapshot[], exceptBatchId?: string): Set<string> {
    const consumed = new Set<string>();
    batchDocs.forEach(doc => {
        if (doc.id === exceptBatchId) return;
        const data = doc.data() || {};
        if (!FINAL_BATCH_STATUSES.has(String(data.status))) return;
        (Array.isArray(data.earningsDocIds) ? data.earningsDocIds : []).forEach((id: unknown) => { if (typeof id === 'string') consumed.add(id); });
    });
    return consumed;
}

export const carryFingerprint = (carries: readonly CarryBalance[]) =>
    carries.map(carry => `${carry.carryId}=${carry.amountMicros}`).sort().join('|');
const finalBatchFingerprint = (docs: FirebaseFirestore.QueryDocumentSnapshot[], exceptBatchId: string) =>
    docs.filter(doc => doc.id !== exceptBatchId && FINAL_BATCH_STATUSES.has(String(doc.get('status'))))
        .map(doc => `${doc.id}@${doc.get('revision') ?? 0}`).sort().join('|');

/** Writes each leg's carry-out as the new carry balance. Used when a batch becomes final. */
export function commitCarries(
    writer: { set: (ref: FirebaseFirestore.DocumentReference, data: FirebaseFirestore.DocumentData) => unknown },
    userRef: FirebaseFirestore.DocumentReference,
    batchId: string,
    legs: readonly PayoutLeg[],
) {
    legs.forEach(leg => {
        writer.set(userRef.collection('payout_carry').doc(leg.carryId), {
            bucketId: leg.bucketId,
            ...(leg.releaseId ? { releaseId: leg.releaseId } : {}),
            payeeUid: leg.payeeUid,
            amountMicros: leg.carryOutMicros,
            lastBatchId: batchId,
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
    });
}

const HELD_MESSAGES: Record<HeldEarnings['reason'], (entry: HeldEarnings) => string> = {
    multi_party_locked_split: e => `HELD: ${e.netMicros} micros for ISRC ${e.isrc} — its locked split (${e.ledgerReceiptId}) has more than one recording rights holder and not every share line was signed by an indii account. Have everyone sign the split sheet in indii.`,
    invalid_ledger_receipt: e => `HELD: ${e.netMicros} micros for ISRC ${e.isrc} — its admin ledger receipt ${e.ledgerReceiptId} failed validation.`,
    negative_split_net: e => `HELD: ${e.netMicros} micros for ISRC ${e.isrc} — its net is negative and its split (${e.ledgerReceiptId}) is shared, so it cannot be charged to anyone's share automatically. Reconcile it by hand.`,
    no_payout_schedule: e => `HELD: ${e.netMicros} micros for ISRC ${e.isrc} — everyone signed its split (${e.ledgerReceiptId}), but its release has no payout schedule. Save one on the release page.`,
    schedule_out_of_date: e => `HELD: ${e.netMicros} micros for ISRC ${e.isrc} — its split was locked again (${e.ledgerReceiptId}) after the payout schedule was saved. Save the schedule again on the release page.`,
};

export async function stagePayoutBatch(
    params: { artistId: string; payoutPeriod: string; actorUid: string; trigger: 'mcp' | 'schedule' | 'statement' },
    deps: StageDeps = {},
): Promise<StagePayoutBatchResult> {
    const firestore = deps.firestore ?? admin.firestore();
    const verifyAccount = deps.verifyAccount ?? verifyStripeAccount;
    const now = deps.now ?? (() => new Date());
    const { artistId, payoutPeriod } = params;
    if (!PAYOUT_PERIOD_PATTERN.test(payoutPeriod)) throw new Error(`payoutPeriod must be in YYYY-MM format; received "${payoutPeriod}".`);
    const userRef = firestore.collection('users').doc(artistId);
    const batchId = payoutBatchIdFor(artistId, payoutPeriod);
    const warnings: string[] = [NO_MONEY_MOVED_WARNING];

    // ISSUE-1725: users/{artistId}/splits is not a payout source.
    const legacySplits = await userRef.collection('splits').limit(1).get();
    if (!legacySplits.empty) {
        throw new StageRefusal('UNVERIFIED_SPLIT_DOCUMENTS', `users/${artistId}/splits contains split documents that were not written by indii and cannot be verified. They are not a payout source. Record the split on a signed split sheet, then remove those documents; nothing was staged.`);
    }

    const [earningsSnap, batchesSnap, carriesSnap] = await Promise.all([
        firestore.collection('earnings').where('userId', '==', artistId).get(),
        firestore.collection('payoutBatches').where('artistId', '==', artistId).limit(MAX_PRIOR_BATCHES + 1).get(),
        userRef.collection('payout_carry').limit(MAX_CARRIES + 1).get(),
    ]);
    if (batchesSnap.size > MAX_PRIOR_BATCHES || carriesSnap.size > MAX_CARRIES) {
        throw new StageRefusal('TOO_MANY_RECORDS', 'Too many earlier payout batches or carried balances to check completely; nothing was staged.');
    }
    const existing = batchesSnap.docs.find(doc => doc.id === batchId);
    if (existing && FINAL_BATCH_STATUSES.has(String(existing.get('status')))) {
        throw new StageRefusal('BATCH_ALREADY_FINAL', `The ${payoutPeriod} payout batch is already ${existing.get('status')}. Earnings that arrived since are included in the next month's batch.`);
    }
    const consumed = consumedEarningsIds(batchesSnap.docs, batchId);

    // Every unconsumed earning up to the end of this month. If no earnings
    // doc carries period metadata at all, everything unconsumed is included.
    const monthEnd = `${payoutPeriod}-31`;
    const anyPeriodMetadata = earningsSnap.docs.some(doc => periodStart(doc.get('period')) !== null);
    let excludedNoPeriod = 0;
    const candidates = earningsSnap.docs.filter(doc => {
        if (consumed.has(doc.id)) return false;
        const start = periodStart(doc.get('period'));
        if (start === null) {
            if (anyPeriodMetadata) excludedNoPeriod += 1;
            return !anyPeriodMetadata;
        }
        return start <= monthEnd;
    });
    if (!anyPeriodMetadata && earningsSnap.docs.length > 0) {
        warnings.push(`No earnings documents carry period metadata; all ${candidates.length} unpaid earnings documents for artist ${artistId} were included regardless of payoutPeriod ${payoutPeriod}.`);
    }
    if (excludedNoPeriod > 0) warnings.push(`${excludedNoPeriod} earnings document(s) lacked period metadata and were EXCLUDED from this staging; reconcile them manually.`);
    if (candidates.length > MAX_EARNINGS_PER_BATCH) {
        throw new StageRefusal('TOO_MANY_RECORDS', `${candidates.length} unpaid earnings documents exceed the ${MAX_EARNINGS_PER_BATCH} a batch can carry; nothing was staged.`);
    }

    // Recoupment already withheld for each earning by the allocation step.
    const claimRefs = candidates.map(doc => {
        const source = doc.get('sourceReceiptId');
        return typeof source === 'string' && source ? firestore.collection('royalty_report_claims').doc(allocationClaimIdFor(artistId, source, doc.id)) : null;
    });
    const recoupedById = new Map<string, number>();
    const unallocatedIds = new Set(candidates.filter((_doc, index) => claimRefs[index] === null).map(doc => doc.id));
    const presentRefs = claimRefs.map((ref, index) => ({ ref, id: candidates[index]!.id })).filter((entry): entry is { ref: FirebaseFirestore.DocumentReference; id: string } => entry.ref !== null);
    for (let index = 0; index < presentRefs.length; index += CLAIM_READ_CHUNK) {
        const chunk = presentRefs.slice(index, index + CLAIM_READ_CHUNK);
        const snaps = await firestore.getAll(...chunk.map(entry => entry.ref));
        snaps.forEach((snap, offset) => {
            const amount = snap.exists ? snap.get('recoupmentAppliedMicros') : undefined;
            if (!snap.exists) unallocatedIds.add(chunk[offset]!.id);
            recoupedById.set(chunk[offset]!.id, Number.isSafeInteger(amount) && amount > 0 ? Number(amount) : 0);
        });
    }
    // Recoupment is withheld by the allocation step. Paying earnings it has
    // not seen yet would overpay the owner while costs are still owed, so
    // those wait (they stay unpaid and are picked up once allocated). With
    // nothing left to recoup there is nothing to withhold, and they are paid.
    let payable = candidates;
    let awaitingAllocationNetMicros = 0;
    if (unallocatedIds.size > 0) {
        const balances = await firestore.collection('recoupment_balances').where('userId', '==', artistId).limit(MAX_RECOUPMENT_BALANCES).get();
        const owesCosts = balances.docs.some(doc => Number.isSafeInteger(doc.get('balanceMicros')) && Number(doc.get('balanceMicros')) > 0)
            || balances.size >= MAX_RECOUPMENT_BALANCES;
        if (owesCosts) {
            payable = candidates.filter(doc => !unallocatedIds.has(doc.id));
            awaitingAllocationNetMicros = candidates
                .filter(doc => unallocatedIds.has(doc.id))
                .reduce((total, doc) => total + ledgerMicros(doc.get('netRevenueMicros'), doc.get('netRevenue')), 0);
            warnings.push(`WAITING: ${unallocatedIds.size} earnings document(s) (${awaitingAllocationNetMicros} micros) have not been through royalty allocation yet, and costs are still being recouped. They are left for a later payout, after allocation.`);
        } else {
            warnings.push(`${unallocatedIds.size} earnings document(s) were never run through royalty allocation; no costs are left to recoup, so they are paid in full.`);
        }
    }

    const byIsrc = new Map<string, IsrcEarnings & { ids: string[] }>();
    const noIsrc: IsrcEarnings & { ids: string[] } = { netMicros: 0, recoupedMicros: 0, ids: [] };
    let earningsNetMicros = 0;
    payable.forEach(doc => {
        const data = doc.data() || {};
        const netMicros = ledgerMicros(data.netRevenueMicros, data.netRevenue);
        earningsNetMicros += netMicros;
        const isrc = typeof data.isrc === 'string' ? normalizeIsrc(data.isrc) : '';
        const target = isrc ? (byIsrc.get(isrc) ?? byIsrc.set(isrc, { netMicros: 0, recoupedMicros: 0, ids: [] }).get(isrc)!) : noIsrc;
        target.netMicros += netMicros;
        target.recoupedMicros += recoupedById.get(doc.id) ?? 0;
        target.ids.push(doc.id);
    });
    if (noIsrc.ids.length > 0) warnings.push(`${noIsrc.ids.length} earnings document(s) carry no ISRC, so no split receipt could be checked; they were staged to the artist as sole recipient. Confirm before approving.`);

    const receipts = await readLatestLedgerReceiptsByIsrc(userRef, new Set(byIsrc.keys()));
    // The name each payee signed the split sheet under, for the owner's review
    // screen. Display only: not part of the approval hash.
    const payeeNames: Record<string, string> = {};
    receipts.forEach(entry => entry.receipt?.splits.recording.forEach(line => {
        if (line.payeeUid && !payeeNames[line.payeeUid]) payeeNames[line.payeeUid] = line.collaboratorId.slice(0, 200);
    }));
    const schedules = await readSchedules(userRef, warnings);
    const routed = routeEarnings({ artistId, byIsrc, noIsrc, receipts, scheduleByIsrc: schedules.byIsrc });
    const recoupment = applyOwnerRecoupment(artistId, routed.buckets);
    const carries = parseCarries(carriesSnap.docs);
    const legs = planLegs({ artistId, payoutPeriod, buckets: routed.buckets, carries, scheduleByRelease: schedules.byRelease });

    routed.held.forEach(entry => warnings.push(HELD_MESSAGES[entry.reason](entry)));
    if (routed.isrcsWithoutReceipt.length > 0) {
        warnings.push(`No locked split receipt exists for ${routed.isrcsWithoutReceipt.length} ISRC(s) (${routed.isrcsWithoutReceipt.slice(0, 10).join(', ')}${routed.isrcsWithoutReceipt.length > 10 ? ', …' : ''}); their earnings were staged to the artist as sole recipient. Confirm no collaborator is owed a share before approving.`);
    }
    recoupment.shortfalls.forEach(shortfall => warnings.push(`Recoupment of ${shortfall.shortfallMicros} micros withheld for ${shortfall.bucketId} could not come out of the owner's share there; collaborators were paid in full. Check that release's recoupment balance.`));
    if (recoupment.appliedMicros > 0) warnings.push(`Recoupment of ${recoupment.appliedMicros} micros was taken from the owner's share only; collaborators receive their full signed share.`);

    const heldNetMicros = routed.held.reduce((total, entry) => total + entry.netMicros, 0);
    const recordedHeld = routed.held.slice(0, MAX_HELD_EARNINGS_RECORDED);
    if (routed.held.length > MAX_HELD_EARNINGS_RECORDED) warnings.push(`heldEarnings truncated to ${MAX_HELD_EARNINGS_RECORDED} of ${routed.held.length} held ISRCs on the batch record.`);
    const earningsDocIds = [
        ...noIsrc.ids,
        ...[...byIsrc.entries()].filter(([isrc]) => routed.routedIsrcs.has(isrc)).flatMap(([, entry]) => entry.ids),
    ].sort();
    const totals = recipientTotals(artistId, legs);
    const stagedNetMicros = totals.reduce((total, recipient) => total + recipient.amountMicros, 0);
    const carriedForwardMicros = legs.reduce((total, leg) => total + leg.carryOutMicros, 0);
    const baseData = {
        artistId,
        payoutPeriod,
        stagedNetMicros,
        carriedForwardMicros,
        earningsCount: payable.length,
        awaitingAllocationNetMicros,
        earningsNetMicros,
        heldNetMicros,
        heldEarnings: recordedHeld,
        recoupmentAppliedMicros: recoupment.appliedMicros,
        legs,
    };

    if (legs.length === 0) {
        warnings.push(payable.length === 0
            ? `No unpaid earnings up to ${payoutPeriod} and no carried balances for artist ${artistId}; nothing to stage and no batch was written.`
            : `All ${earningsNetMicros} micros of unpaid earnings are held; nothing to stage and no batch was written.`);
        return { outcome: 'nothing_to_stage', warnings, data: { ...baseData, recipients: [] } };
    }

    // Verify each payee's own Stripe account, one at a time (Stripe rate
    // limits). Any payee who cannot be paid blocks the whole batch. The
    // owner's own share is kept, so it needs no account.
    const recipients: StagedRecipient[] = [];
    for (const total of totals) {
        if (total.role === 'owner') {
            recipients.push({ ...total, stripeAccountId: null, accountStatus: 'kept_by_owner' });
            continue;
        }
        const stripeAccountId = await readStripeAccountId(firestore, total.uid);
        if (!stripeAccountId) {
            recipients.push({ ...total, stripeAccountId: null, accountStatus: 'missing', blockReason: `No Stripe Connect account on file for ${total.uid}; they need to finish Stripe onboarding.` });
            continue;
        }
        const check = await verifyAccount(stripeAccountId);
        recipients.push(check.verified
            ? { ...total, stripeAccountId, accountStatus: 'verified' }
            : { ...total, stripeAccountId, accountStatus: 'blocked', blockReason: check.reason ?? 'Stripe account check failed.' });
    }
    const blocked = recipients.filter(needsPayoutAccount);
    blocked.forEach(recipient => warnings.push(`BLOCKING: ${recipient.role} ${recipient.uid} (${recipient.amountMicros} micros) cannot receive funds — ${recipient.blockReason}`));
    const status: BatchStatus = recipients.length === 0
        ? 'carried_forward'
        : blocked.length === recipients.length
            ? 'blocked_no_verified_recipients'
            : blocked.length > 0 ? 'blocked_unpayable_recipient' : 'staged_pending_approval';
    if (status === 'blocked_no_verified_recipients' || status === 'blocked_unpayable_recipient') {
        warnings.push('At least one payee has no verified, payout-capable Stripe Connect account. This batch cannot proceed to approval until every payee can be paid.');
    }
    if (status === 'carried_forward') {
        warnings.push(`Nothing is due this period: ${carriedForwardMicros} micros carry forward (below a minimum, waiting for quarter end, or under one cent). The carried balances were recorded; no approval is needed.`);
    }

    const carrySnapshot = carries.map(carry => ({ carryId: carry.carryId, amountMicros: carry.amountMicros }));
    const contentHash = payoutBatchContentHash({
        artistId,
        payoutPeriod,
        legs,
        recipients: recipients.map(recipient => ({ uid: recipient.uid, amountMicros: recipient.amountMicros, stripeAccountId: recipient.stripeAccountId })),
        carrySnapshot,
        earningsDocIds,
    });
    const batchRef = firestore.collection('payoutBatches').doc(batchId);
    const expectedCarries = carryFingerprint(carries);
    const expectedFinal = finalBatchFingerprint(batchesSnap.docs, batchId);

    const revision = await firestore.runTransaction(async transaction => {
        const [batchSnap, liveCarries, liveBatches] = await Promise.all([
            transaction.get(batchRef),
            transaction.get(userRef.collection('payout_carry').limit(MAX_CARRIES + 1)),
            transaction.get(firestore.collection('payoutBatches').where('artistId', '==', artistId).limit(MAX_PRIOR_BATCHES + 1)),
        ]);
        if (batchSnap.exists && FINAL_BATCH_STATUSES.has(String(batchSnap.get('status')))) {
            throw new StageRefusal('BATCH_ALREADY_FINAL', `The ${payoutPeriod} payout batch was finalized while staging; nothing was changed.`);
        }
        if (carryFingerprint(parseCarries(liveCarries.docs)) !== expectedCarries || finalBatchFingerprint(liveBatches.docs, batchId) !== expectedFinal) {
            throw new StageRefusal('STAGING_RACE', 'Carried balances or another batch changed while staging; nothing was written. Stage again.', true);
        }
        const nextRevision = (batchSnap.exists && Number.isSafeInteger(batchSnap.get('revision')) ? Number(batchSnap.get('revision')) : 0) + 1;
        const nowIso = now().toISOString();
        transaction.set(batchRef, {
            schemaVersion: 'payout-batch.v2',
            artistId,
            payoutPeriod,
            revision: nextRevision,
            contentHash,
            transferGroupId: `payout_${batchId}`,
            stagedNetMicros,
            carriedForwardMicros,
            heldNetMicros,
            heldEarnings: recordedHeld,
            awaitingAllocationNetMicros,
            payeeNames,
            recipientSource: routed.payeeBoundReceiptIds.length > 0 ? 'ledger_payees' : 'artist_sole',
            ledgerReceiptIds: [...routed.soleLineReceiptIds, ...routed.payeeBoundReceiptIds],
            payeeBoundReceiptIds: routed.payeeBoundReceiptIds,
            recoupmentAppliedMicros: recoupment.appliedMicros,
            recoupmentShortfalls: recoupment.shortfalls,
            earningsDocIds,
            legs,
            carrySnapshot,
            recipients: recipients.map(recipient => ({ ...recipient })),
            status,
            trigger: params.trigger,
            initiatorUid: params.actorUid,
            stagedAt: nowIso,
            ...(batchSnap.exists ? {} : { createdAt: admin.firestore.FieldValue.serverTimestamp() }),
            updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
        if (status === 'carried_forward') commitCarries(transaction, userRef, batchId, legs);
        recordDomainEventInTransaction(transaction, firestore, { kind: 'user', id: artistId }, {
            schemaVersion: 'music-domain-event.v1',
            eventId: `payout.batch_staged:${batchId}:${nextRevision}`,
            eventType: 'payout.batch_staged',
            subject: { entityId: `payout_batch:${batchId}`, entityType: 'payout_batch' },
            relatedEntities: [],
            occurredAt: nowIso,
            recordedAt: nowIso,
            details: {
                payoutPeriod,
                revision: nextRevision,
                status,
                stagedNetMicros,
                carriedForwardMicros,
                heldNetMicros,
                recipientCount: recipients.length,
                ...payeeReadiness(recipients),
                moneyMoved: false,
            },
            provenance: { state: 'DOCUMENTED', sourceType: 'SYSTEM', sourceId: 'stage_payout_batch', evidence: [], observedAt: nowIso },
        });
        return nextRevision;
    });

    return {
        outcome: 'staged',
        warnings,
        data: { ...baseData, payoutBatchId: batchId, contentHash, revision, status, recipients },
    };
}
