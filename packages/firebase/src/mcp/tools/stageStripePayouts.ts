import * as admin from 'firebase-admin';

import { AdminLedgerReceiptSchema, allocateMicrosByBasisUnits, type AdminLedgerReceipt } from '@indii/shared';

import { failedOperationResult, operationResult, requireString, toolResponse } from '../helpers.js';
import { IndiiMcpTool } from '../types.js';
import { stripe } from '../../stripe/config.js';
import { recordDomainEventInTransaction } from '../../functions/music/canonicalMusicCatalogStore.js';

const TOOL_NAME = 'stage_stripe_payouts';
const RESOURCE_TYPE = 'payout_job';
const MAX_EARNINGS_DOC_IDS = 100;
const PAYOUT_PERIOD_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;
/** Owner ledgers hold one receipt per master lock; past this the scan fails closed instead of paging. */
const MAX_LEDGER_RECEIPTS_SCANNED = 2000;
const MAX_HELD_EARNINGS_RECORDED = 100;
const NO_MONEY_MOVED_WARNING =
    'Figures were staged and Stripe Connect accounts were verified as payout-capable. NO Stripe transfer, payout, or money movement was created or scheduled — a separate, explicitly human-approved action is required before any funds move.';

/** `owner` is the artist whose earnings these are; `collaborator` is any other signed payee. */
type RecipientRole = 'owner' | 'collaborator';

interface ResolvedRecipient {
    uid: string;
    role: RecipientRole;
    amountMicros: number;
    stripeAccountId?: string;
    accountStatus: 'verified' | 'blocked' | 'missing';
    blockReason?: string;
}

interface HeldEarnings {
    isrc: string;
    netMicros: number;
    reason: 'multi_party_locked_split' | 'invalid_ledger_receipt' | 'negative_split_net';
    ledgerReceiptId: string;
}

interface SplitReceiptClassification {
    /** Earnings with no receipt, no ISRC, or a sole unbound line: the owner's alone. */
    ownerSoleNetMicros: number;
    /** payeeUid → micros from receipts whose every recording line names a signed payee. */
    payeeAllocations: Map<string, number>;
    payableNetMicros: number;
    held: HeldEarnings[];
    soleLineReceiptIds: string[];
    payeeBoundReceiptIds: string[];
    isrcsWithoutReceipt: string[];
    earningsWithoutIsrcCount: number;
}

/**
 * ISSUE-1725: `users/{artistId}/splits` is not a payout source. It was
 * client-writable and no product code writes it, so its percentages and
 * Stripe account ids are unverified. Its presence blocks staging (fail
 * closed) instead of being honored or silently dropped.
 */
async function hasLegacySplitDocuments(firestore: FirebaseFirestore.Firestore, artistId: string): Promise<boolean> {
    const snapshot = await firestore.collection('users').doc(artistId).collection('splits').limit(1).get();
    return !snapshot.empty;
}

/**
 * A payee's Stripe Connect account, read from the payee's own user record at
 * staging time (never from the receipt or the caller). `stripeConnectAccountId`
 * is what Connect onboarding (stripe/connect.ts) writes; `stripeAccountId` is
 * the older field name, read only as a fallback.
 */
async function readStripeAccountId(firestore: FirebaseFirestore.Firestore, uid: string): Promise<string | undefined> {
    const userSnap = await firestore.collection('users').doc(uid).get();
    const userData = userSnap.exists ? userSnap.data() || {} : {};
    for (const field of ['stripeConnectAccountId', 'stripeAccountId'] as const) {
        const value = userData[field];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
}

/** Earnings ISRCs are stored hyphen-free and upper-case; receipt ISRCs keep release metadata's spelling. */
function normalizeIsrc(value: string): string {
    return value.replace(/-/g, '').trim().toUpperCase();
}

class LedgerScanLimitError extends Error {
    constructor() {
        super(`The admin ledger has more than ${MAX_LEDGER_RECEIPTS_SCANNED} receipts; split receipts could not be fully checked.`);
        this.name = 'LedgerScanLimitError';
    }
}

/**
 * Latest receipt per normalized ISRC by `lockedAt`. Matching happens in memory
 * because an exact-match query would miss a receipt whose ISRC is spelled
 * differently, letting a multi-party split slip through as "no receipt".
 * A receipt that fails the schema always wins so its earnings are held.
 */
async function readLatestLedgerReceiptsByIsrc(
    firestore: FirebaseFirestore.Firestore,
    artistId: string,
    isrcs: Set<string>,
): Promise<Map<string, { id: string; receipt: AdminLedgerReceipt | null; lockedAt: string }>> {
    const latest = new Map<string, { id: string; receipt: AdminLedgerReceipt | null; lockedAt: string }>();
    if (isrcs.size === 0) return latest;
    const snapshot = await firestore.collection('users').doc(artistId).collection('admin_ledger')
        .limit(MAX_LEDGER_RECEIPTS_SCANNED + 1)
        .get();
    if (snapshot.docs.length > MAX_LEDGER_RECEIPTS_SCANNED) throw new LedgerScanLimitError();
    snapshot.docs.forEach(doc => {
        const data = doc.data() || {};
        const rawIsrc = typeof data.identifiers?.isrc === 'string' ? data.identifiers.isrc : '';
        const isrc = normalizeIsrc(rawIsrc);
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

/**
 * Routes each ISRC's net earnings by its latest locked split receipt:
 * - every recording line carries a signed `payeeUid` (an executed in-app split
 *   sheet): split exactly by share basis units to those payees;
 * - several lines and any of them unbound: held, since a legal name is not an
 *   account that can be paid;
 * - one unbound line, or no receipt, or no ISRC: the owner's.
 * Recording income only (BOS plan §4.1, v1).
 */
async function classifyEarningsBySplitReceipt(
    firestore: FirebaseFirestore.Firestore,
    artistId: string,
    earnings: { isrc?: string; netMicros: number }[],
): Promise<SplitReceiptClassification> {
    const netByIsrc = new Map<string, number>();
    let ownerSoleNetMicros = 0;
    let earningsWithoutIsrcCount = 0;
    earnings.forEach(entry => {
        if (!entry.isrc) {
            earningsWithoutIsrcCount += 1;
            ownerSoleNetMicros += entry.netMicros;
            return;
        }
        netByIsrc.set(entry.isrc, (netByIsrc.get(entry.isrc) ?? 0) + entry.netMicros);
    });

    const receipts = await readLatestLedgerReceiptsByIsrc(firestore, artistId, new Set(netByIsrc.keys()));
    const held: HeldEarnings[] = [];
    const soleLineReceiptIds: string[] = [];
    const payeeBoundReceiptIds: string[] = [];
    const isrcsWithoutReceipt: string[] = [];
    const payeeAllocations = new Map<string, number>();
    [...netByIsrc.entries()].sort(([a], [b]) => a.localeCompare(b)).forEach(([isrc, netMicros]) => {
        const match = receipts.get(isrc);
        if (!match) {
            isrcsWithoutReceipt.push(isrc);
            ownerSoleNetMicros += netMicros;
            return;
        }
        if (match.receipt === null) {
            held.push({ isrc, netMicros, reason: 'invalid_ledger_receipt', ledgerReceiptId: match.id });
            return;
        }
        const recording = match.receipt.splits.recording;
        if (recording.every(line => line.payeeUid)) {
            // A negative net (returns, chargebacks) cannot be pushed onto
            // collaborators' shares; hold it for manual reconciliation.
            if (netMicros < 0) {
                held.push({ isrc, netMicros, reason: 'negative_split_net', ledgerReceiptId: match.id });
                return;
            }
            const legs = allocateMicrosByBasisUnits(netMicros, recording.map((line, index) => ({
                key: `${line.payeeUid}\0${line.collaboratorId}\0${index}`,
                shareBasisUnits: line.shareBasisUnits,
            })));
            legs.forEach((leg, index) => {
                const payeeUid = recording[index]!.payeeUid!;
                payeeAllocations.set(payeeUid, (payeeAllocations.get(payeeUid) ?? 0) + leg.amountMicros);
            });
            payeeBoundReceiptIds.push(match.id);
            return;
        }
        if (recording.length > 1) {
            held.push({ isrc, netMicros, reason: 'multi_party_locked_split', ledgerReceiptId: match.id });
            return;
        }
        soleLineReceiptIds.push(match.id);
        ownerSoleNetMicros += netMicros;
    });
    const payeeTotal = [...payeeAllocations.values()].reduce((total, amount) => total + amount, 0);
    return {
        ownerSoleNetMicros,
        payeeAllocations,
        payableNetMicros: ownerSoleNetMicros + payeeTotal,
        held,
        soleLineReceiptIds,
        payeeBoundReceiptIds,
        isrcsWithoutReceipt,
        earningsWithoutIsrcCount,
    };
}

/** Confirms a Stripe Connect account is actually payout-capable. Never assumes — always calls Stripe. */
async function verifyStripeAccount(accountId: string): Promise<{ verified: boolean; reason?: string }> {
    try {
        const account = await stripe.accounts.retrieve(accountId);
        if (!account.payouts_enabled) return { verified: false, reason: 'Stripe account is not payouts_enabled.' };
        if (!account.charges_enabled) return { verified: false, reason: 'Stripe account is not charges_enabled.' };
        const transfersCapability = account.capabilities?.transfers;
        if (transfersCapability !== 'active') {
            return { verified: false, reason: `Stripe account transfers capability is "${transfersCapability ?? 'unset'}", not active.` };
        }
        return { verified: true };
    } catch (error) {
        return { verified: false, reason: error instanceof Error ? error.message : 'Stripe account lookup failed.' };
    }
}

/** Reads the payee's own Stripe Connect account and asks Stripe whether it can receive transfers. */
async function resolveRecipient(
    firestore: FirebaseFirestore.Firestore,
    leg: { uid: string; role: RecipientRole; amountMicros: number },
): Promise<ResolvedRecipient> {
    const stripeAccountId = await readStripeAccountId(firestore, leg.uid);
    if (!stripeAccountId) {
        return { ...leg, accountStatus: 'missing', blockReason: `No Stripe Connect account on file for ${leg.uid}; they need to finish Stripe onboarding.` };
    }
    const verification = await verifyStripeAccount(stripeAccountId);
    if (!verification.verified) {
        return { ...leg, stripeAccountId, accountStatus: 'blocked', blockReason: verification.reason };
    }
    return { ...leg, stripeAccountId, accountStatus: 'verified' };
}

/**
 * Per-payee amounts after recoupment. Recoupment (the owner's recoupable
 * costs) comes out of the OWNER's share only; collaborators receive their full
 * signed share. This is a product rule, kept in one place so it can change.
 * A negative owner total is not taken from collaborators either.
 */
function payeeLegsAfterRecoupment(
    artistId: string,
    classification: SplitReceiptClassification,
    outstandingRecoupmentMicros: number,
): { legs: { uid: string; role: RecipientRole; amountMicros: number }[]; ownerGrossMicros: number; recoupmentAppliedMicros: number } {
    const ownerGrossMicros = classification.ownerSoleNetMicros + (classification.payeeAllocations.get(artistId) ?? 0);
    const recoupmentAppliedMicros = Math.min(Math.max(0, ownerGrossMicros), outstandingRecoupmentMicros);
    const ownerNetMicros = Math.max(0, ownerGrossMicros - recoupmentAppliedMicros);
    const collaborators = [...classification.payeeAllocations.entries()]
        .filter(([uid, amountMicros]) => uid !== artistId && amountMicros > 0)
        .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
        .map(([uid, amountMicros]) => ({ uid, role: 'collaborator' as const, amountMicros }));
    const legs = ownerNetMicros > 0 ? [{ uid: artistId, role: 'owner' as const, amountMicros: ownerNetMicros }, ...collaborators] : collaborators;
    return { legs, ownerGrossMicros, recoupmentAppliedMicros };
}

/** Micros-first ledger read, mirroring calculateRecoupment conventions. */
function ledgerMicros(microsValue: unknown, decimalValue?: unknown): number {
    if (Number.isSafeInteger(microsValue)) return Number(microsValue);
    if (typeof decimalValue === 'number' && Number.isFinite(decimalValue)) return Math.round(decimalValue * 1_000_000);
    return 0;
}

interface EarningsPeriod {
    startDate?: string;
    endDate?: string;
}

function periodOverlapsMonth(period: unknown, payoutPeriod: string): boolean | null {
    if (!period || typeof period !== 'object') return null;
    const { startDate, endDate } = period as EarningsPeriod;
    if (typeof startDate !== 'string' || typeof endDate !== 'string') return null;
    // ISO date strings (YYYY-MM-DD) compare correctly lexicographically.
    const monthStart = `${payoutPeriod}-01`;
    const monthEnd = `${payoutPeriod}-31`;
    return startDate <= monthEnd && endDate >= monthStart;
}

export const stageStripePayouts: IndiiMcpTool = {
    name: TOOL_NAME,
    description:
        'Stages a royalty payout figure from real Firestore earnings and recoupment ledgers for later human approval. Never moves money — creates no Stripe transfer or payout.',
    inputSchema: {
        type: 'object',
        properties: {
            artistId: { type: 'string', description: 'Must equal the authenticated caller uid (admins may act on behalf of an artist).' },
            payoutPeriod: { type: 'string', description: 'Payout period in YYYY-MM format.' },
        },
        required: ['artistId', 'payoutPeriod'],
    },
    handler: async (args, context) => {
        const actorUid = context.user.uid;

        let artistId = 'unknown';
        let payoutPeriod = 'unknown';
        try {
            artistId = requireString(args, 'artistId', 200);
            payoutPeriod = requireString(args, 'payoutPeriod', 16);
        } catch (error) {
            return toolResponse(failedOperationResult({
                tool: TOOL_NAME,
                actorUid,
                resourceType: RESOURCE_TYPE,
                resourceId: 'none',
                code: 'INVALID_ARGUMENT',
                message: error instanceof Error ? error.message : 'Invalid arguments.',
                retryable: false,
            }));
        }

        // The artistId argument IS the payout target. It must be the
        // authenticated caller (or the caller must be an admin). Never derive
        // the authorization target from other model-supplied args.
        if (artistId !== actorUid && context.user.admin !== true) {
            return toolResponse(failedOperationResult({
                tool: TOOL_NAME,
                actorUid,
                resourceType: RESOURCE_TYPE,
                resourceId: 'none',
                code: 'FORBIDDEN',
                message: `Forbidden: caller ${actorUid} cannot stage payouts for artist ${artistId}.`,
                retryable: false,
            }));
        }

        if (!PAYOUT_PERIOD_PATTERN.test(payoutPeriod)) {
            return toolResponse(failedOperationResult({
                tool: TOOL_NAME,
                actorUid,
                resourceType: RESOURCE_TYPE,
                resourceId: 'none',
                code: 'INVALID_ARGUMENT',
                message: `payoutPeriod must be in YYYY-MM format; received "${payoutPeriod}".`,
                retryable: false,
            }));
        }

        try {
            const firestore = admin.firestore();
            const [earningsSnap, balancesSnap] = await Promise.all([
                firestore.collection('earnings').where('userId', '==', artistId).get(),
                firestore.collection('recoupment_balances').where('userId', '==', artistId).get(),
            ]);

            const warnings: string[] = [NO_MONEY_MOVED_WARNING];

            // Filter earnings to the requested payout period. Earnings docs
            // carry `period: { startDate, endDate }` (see ingestEarningsReport).
            // If NO doc carries period metadata, aggregate everything honestly.
            const anyPeriodMetadata = earningsSnap.docs.some(doc => periodOverlapsMonth((doc.data() || {}).period, payoutPeriod) !== null);
            let excludedNoPeriodCount = 0;
            const matchedDocs = earningsSnap.docs.filter(doc => {
                const overlap = periodOverlapsMonth((doc.data() || {}).period, payoutPeriod);
                if (overlap === null) {
                    if (anyPeriodMetadata) excludedNoPeriodCount += 1;
                    return !anyPeriodMetadata;
                }
                return overlap;
            });
            if (!anyPeriodMetadata && earningsSnap.docs.length > 0) {
                warnings.push(`No earnings documents carry period metadata; ALL ${earningsSnap.docs.length} earnings documents for artist ${artistId} were aggregated regardless of payoutPeriod ${payoutPeriod}.`);
            }
            if (excludedNoPeriodCount > 0) {
                warnings.push(`${excludedNoPeriodCount} earnings document(s) lacked period metadata and were EXCLUDED from this staging; reconcile them manually.`);
            }

            if (await hasLegacySplitDocuments(firestore, artistId)) {
                return toolResponse(failedOperationResult({
                    tool: TOOL_NAME,
                    actorUid,
                    resourceType: RESOURCE_TYPE,
                    resourceId: 'none',
                    code: 'UNVERIFIED_SPLIT_DOCUMENTS',
                    message: `users/${artistId}/splits contains split documents that were not written by indii and cannot be verified. They are not a payout source. Record the split on a signed split sheet, then remove those documents; nothing was staged.`,
                    retryable: false,
                    warnings: [NO_MONEY_MOVED_WARNING],
                }));
            }

            let earningsNetMicros = 0;
            const earningsDocIds: string[] = [];
            const earningsByIsrc: { isrc?: string; netMicros: number }[] = [];
            matchedDocs.forEach(doc => {
                const data = doc.data() || {};
                const netMicros = ledgerMicros(data.netRevenueMicros, data.netRevenue);
                earningsNetMicros += netMicros;
                earningsDocIds.push(doc.id);
                const isrc = typeof data.isrc === 'string' && normalizeIsrc(data.isrc) ? normalizeIsrc(data.isrc) : undefined;
                earningsByIsrc.push({ isrc, netMicros });
            });

            const classification = await classifyEarningsBySplitReceipt(firestore, artistId, earningsByIsrc);
            const heldNetMicros = classification.held.reduce((total, entry) => total + entry.netMicros, 0);
            classification.held.forEach(entry => {
                warnings.push(entry.reason === 'multi_party_locked_split'
                    ? `HELD: ${entry.netMicros} micros for ISRC ${entry.isrc} — its locked split (${entry.ledgerReceiptId}) has more than one recording rights holder and not every share line was signed by an indii account. Have everyone sign the split sheet in indii; these earnings were not staged.`
                    : entry.reason === 'negative_split_net'
                        ? `HELD: ${entry.netMicros} micros for ISRC ${entry.isrc} — its net is negative and its split (${entry.ledgerReceiptId}) is shared, so it cannot be charged to anyone's share automatically. Reconcile it by hand; it was not staged.`
                        : `HELD: ${entry.netMicros} micros for ISRC ${entry.isrc} — its admin ledger receipt ${entry.ledgerReceiptId} failed validation. These earnings were not staged.`);
            });
            if (classification.isrcsWithoutReceipt.length > 0) {
                warnings.push(`No locked split receipt exists for ${classification.isrcsWithoutReceipt.length} ISRC(s) (${classification.isrcsWithoutReceipt.slice(0, 10).join(', ')}${classification.isrcsWithoutReceipt.length > 10 ? ', …' : ''}); their earnings were staged to the artist as sole recipient. Confirm no collaborator is owed a share before approving.`);
            }
            if (classification.earningsWithoutIsrcCount > 0) {
                warnings.push(`${classification.earningsWithoutIsrcCount} earnings document(s) carry no ISRC, so no split receipt could be checked; they were staged to the artist as sole recipient. Confirm before approving.`);
            }

            let outstandingRecoupmentMicros = 0;
            balancesSnap.docs.forEach(doc => {
                const data = doc.data() || {};
                outstandingRecoupmentMicros += Math.max(0, ledgerMicros(data.balanceMicros, data.balance));
            });

            const { legs, ownerGrossMicros, recoupmentAppliedMicros } = payeeLegsAfterRecoupment(artistId, classification, outstandingRecoupmentMicros);
            const stagedNetMicros = legs.reduce((total, leg) => total + leg.amountMicros, 0);
            if (ownerGrossMicros < 0) {
                warnings.push(`The owner's own net for this period is negative (${ownerGrossMicros} micros). It was not deducted from collaborators' shares; reconcile it by hand.`);
            }
            if (outstandingRecoupmentMicros > 0) {
                warnings.push(`Recoupment of ${recoupmentAppliedMicros} micros (of ${outstandingRecoupmentMicros} outstanding) was taken from the owner's share only; collaborators receive their full signed share.`);
            }

            if (matchedDocs.length === 0 || stagedNetMicros <= 0) {
                warnings.push(
                    matchedDocs.length === 0
                        ? `No earnings documents matched artist ${artistId} for period ${payoutPeriod}; there is nothing to stage and no payout job was written.`
                        : classification.payableNetMicros <= 0
                            ? `All ${earningsNetMicros} micros of net earnings are held pending payee-bound splits; nothing to stage and no payout job was written.`
                            : `The owner's share (${ownerGrossMicros} micros) does not exceed outstanding recoupment (${outstandingRecoupmentMicros} micros) and no collaborator is owed anything; nothing to stage and no payout job was written.`,
                );
                return toolResponse(operationResult({
                    tool: TOOL_NAME,
                    actorUid,
                    status: 'succeeded',
                    resourceType: RESOURCE_TYPE,
                    resourceId: 'none',
                    warnings,
                    data: {
                        artistId,
                        payoutPeriod,
                        stagedNetMicros: 0,
                        earningsCount: matchedDocs.length,
                        earningsNetMicros,
                        heldNetMicros,
                        outstandingRecoupmentMicros,
                        recoupmentAppliedMicros,
                    },
                }));
            }

            let persistedEarningsDocIds = earningsDocIds;
            if (earningsDocIds.length > MAX_EARNINGS_DOC_IDS) {
                persistedEarningsDocIds = earningsDocIds.slice(0, MAX_EARNINGS_DOC_IDS);
                warnings.push(`earningsDocIds truncated to ${MAX_EARNINGS_DOC_IDS} of ${earningsDocIds.length} contributing earnings documents on the payout job record.`);
            }

            // Verify every payee's own Stripe Connect account, one at a time
            // (Stripe rate limits). Any payee who cannot be paid blocks the
            // whole batch: a partial batch would pay some people and silently
            // owe others.
            const resolvedRecipients: ResolvedRecipient[] = [];
            for (const leg of legs) resolvedRecipients.push(await resolveRecipient(firestore, leg));
            const blockedRecipients = resolvedRecipients.filter((r) => r.accountStatus !== 'verified');
            blockedRecipients.forEach((r) => {
                warnings.push(`BLOCKING: ${r.role} ${r.uid} (${r.amountMicros} micros) cannot receive funds — ${r.blockReason}`);
            });
            const allBlocked = blockedRecipients.length === resolvedRecipients.length;
            const batchStatus = allBlocked
                ? 'blocked_no_verified_recipients'
                : blockedRecipients.length > 0 ? 'blocked_unpayable_recipient' : 'staged_pending_approval';
            if (resolvedRecipients.some((r) => r.role === 'collaborator')) {
                warnings.push('Collaborator tax forms are not checked at staging yet. Confirm each collaborator has a valid W-9/W-8 on file before approving.');
            }
            const recordedHeld = classification.held.slice(0, MAX_HELD_EARNINGS_RECORDED);
            if (classification.held.length > MAX_HELD_EARNINGS_RECORDED) {
                warnings.push(`heldEarnings truncated to ${MAX_HELD_EARNINGS_RECORDED} of ${classification.held.length} held ISRCs on the payout batch record.`);
            }

            // Whitelisted fields only — never persist raw args. The job, the batch,
            // and its payout.batch_staged event commit together in one batch.
            const docRef = firestore.collection('payoutJobs').doc();
            const batchRef = firestore.collection('payoutBatches').doc();
            const stagingWrite = firestore.batch();
            stagingWrite.set(docRef, {
                artistId,
                payoutPeriod,
                stagedNetMicros,
                earningsDocIds: persistedEarningsDocIds,
                outstandingRecoupmentMicros,
                status: 'staged_pending_approval',
                initiatorUid: actorUid,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
            });

            const transferGroupId = `payout_${artistId}_${payoutPeriod}_${docRef.id}`;
            const batchRecipients = resolvedRecipients.map((r) => ({
                uid: r.uid,
                role: r.role,
                amountMicros: r.amountMicros,
                stripeAccountId: r.stripeAccountId ?? null,
                accountStatus: r.accountStatus,
                ...(r.blockReason ? { blockReason: r.blockReason } : {}),
            }));
            stagingWrite.set(batchRef, {
                artistId,
                payoutPeriod,
                payoutJobId: docRef.id,
                transferGroupId,
                stagedNetMicros,
                heldNetMicros,
                heldEarnings: recordedHeld,
                recipientSource: classification.payeeBoundReceiptIds.length > 0 ? 'ledger_payees' : 'artist_sole',
                ledgerReceiptIds: [...classification.soleLineReceiptIds, ...classification.payeeBoundReceiptIds],
                payeeBoundReceiptIds: classification.payeeBoundReceiptIds,
                outstandingRecoupmentMicros,
                recoupmentAppliedMicros,
                recipients: batchRecipients,
                status: batchStatus,
                initiatorUid: actorUid,
                createdAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            const stagedAtIso = new Date().toISOString();
            recordDomainEventInTransaction(stagingWrite, firestore, { kind: 'user', id: artistId }, {
                schemaVersion: 'music-domain-event.v1',
                eventId: `payout.batch_staged:${batchRef.id}:1`,
                eventType: 'payout.batch_staged',
                subject: { entityId: `payout_batch:${batchRef.id}`, entityType: 'payout_batch' },
                relatedEntities: [],
                occurredAt: stagedAtIso,
                recordedAt: stagedAtIso,
                details: {
                    payoutJobId: docRef.id,
                    payoutPeriod,
                    status: batchStatus,
                    stagedNetMicros,
                    heldNetMicros,
                    recipientCount: batchRecipients.length,
                    moneyMoved: false,
                },
                provenance: {
                    state: 'DOCUMENTED',
                    sourceType: 'SYSTEM',
                    sourceId: TOOL_NAME,
                    evidence: [],
                    observedAt: stagedAtIso,
                },
            });
            await stagingWrite.commit();

            if (batchStatus !== 'staged_pending_approval') {
                warnings.push('At least one payee has no verified, payout-capable Stripe Connect account. This batch cannot proceed to approval until every payee can be paid.');
            }
            warnings.push('No approval endpoint exists yet to execute this staged batch — createTransfer is intentionally not wired to this tool ([[Explicit permission required]]: money movement stays a separate human-approved action).');

            return toolResponse(operationResult({
                tool: TOOL_NAME,
                actorUid,
                status: 'succeeded',
                resourceType: RESOURCE_TYPE,
                resourceId: docRef.id,
                approvalRequired: true,
                warnings,
                evidence: [
                    { type: 'firestore_document', reference: `payoutJobs/${docRef.id}` } as never,
                    { type: 'firestore_document', reference: `payoutBatches/${batchRef.id}` } as never,
                ],
                data: {
                    artistId,
                    payoutPeriod,
                    payoutJobId: docRef.id,
                    payoutBatchId: batchRef.id,
                    transferGroupId,
                    stagedNetMicros,
                    earningsCount: matchedDocs.length,
                    earningsNetMicros,
                    heldNetMicros,
                    heldEarnings: recordedHeld,
                    outstandingRecoupmentMicros,
                    recoupmentAppliedMicros,
                    recipients: batchRecipients,
                    status: batchStatus,
                },
            }));
        } catch (error) {
            if (error instanceof LedgerScanLimitError) {
                return toolResponse(failedOperationResult({
                    tool: TOOL_NAME,
                    actorUid,
                    resourceType: RESOURCE_TYPE,
                    resourceId: 'none',
                    code: 'LEDGER_SCAN_LIMIT',
                    message: `${error.message} Nothing was staged.`,
                    retryable: false,
                    warnings: [NO_MONEY_MOVED_WARNING],
                }));
            }
            return toolResponse(failedOperationResult({
                tool: TOOL_NAME,
                actorUid,
                resourceType: RESOURCE_TYPE,
                resourceId: 'none',
                code: 'LEDGER_READ_FAILED',
                message: error instanceof Error ? error.message : 'Payout staging failed reading Firestore ledgers.',
                retryable: true,
                warnings: [NO_MONEY_MOVED_WARNING],
            }));
        }
    },
};
