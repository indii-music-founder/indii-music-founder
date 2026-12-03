import { createHash } from 'node:crypto';

import { allocateMicrosByBasisUnits, type AdminLedgerReceipt, type PayoutCadence } from '@indii/shared';

/**
 * Pure payout planning (BOS plan §4.2). No I/O: staging reads Firestore, then
 * hands everything here, so every money rule is testable in isolation.
 *
 * Shape of a plan:
 * - Earnings are routed by ISRC into BUCKETS: one per scheduled release, plus
 *   the owner's own bucket (earnings with no receipt, no ISRC, or a sole
 *   unsigned line). Shares come only from the locked ledger receipt.
 * - Each (bucket, payee) is a LEG. A leg pays its carried-in balance plus new
 *   earnings when the release's cadence allows and the amount reaches the
 *   minimum; otherwise everything carries forward. Payments are whole cents;
 *   the sub-cent remainder carries forward too, so nothing is ever rounded away.
 */

export const OWNER_BUCKET_ID = 'owner_sole';
export const MICROS_PER_CENT = 10_000;

export const releaseBucketId = (releaseId: string): string => `release:${releaseId}`;

export type HeldReason =
    | 'multi_party_locked_split'
    | 'invalid_ledger_receipt'
    | 'negative_split_net'
    | 'no_payout_schedule'
    | 'schedule_out_of_date';

export interface HeldEarnings {
    isrc: string;
    netMicros: number;
    reason: HeldReason;
    ledgerReceiptId: string;
}

export interface ScheduleRoute {
    releaseId: string;
    cadence: PayoutCadence;
    minimumPayoutMicros: number;
    /** Normalized ISRC → the receipt id the owner's schedule was saved against. */
    receiptIdByIsrc: ReadonlyMap<string, string>;
}

export interface IsrcEarnings {
    netMicros: number;
    /** Recoupment the allocation step already withheld from these earnings. */
    recoupedMicros: number;
}

export interface BucketAmounts {
    bucketId: string;
    releaseId?: string;
    cadence: PayoutCadence;
    minimumPayoutMicros: number;
    /** payeeUid → micros, before carry. */
    amounts: Map<string, number>;
    /** Recoupment withheld upstream for this bucket's earnings, charged to the owner only. */
    ownerRecoupMicros: number;
}

export interface RoutedEarnings {
    buckets: Map<string, BucketAmounts>;
    held: HeldEarnings[];
    /** ISRCs whose earnings were routed (not held); their earnings docs are consumed by this batch. */
    routedIsrcs: Set<string>;
    soleLineReceiptIds: string[];
    payeeBoundReceiptIds: string[];
    isrcsWithoutReceipt: string[];
}

const addTo = (map: Map<string, number>, key: string, amount: number) => map.set(key, (map.get(key) ?? 0) + amount);

function ownerBucket(buckets: Map<string, BucketAmounts>): BucketAmounts {
    let bucket = buckets.get(OWNER_BUCKET_ID);
    if (!bucket) {
        bucket = { bucketId: OWNER_BUCKET_ID, cadence: 'on_statement', minimumPayoutMicros: 0, amounts: new Map(), ownerRecoupMicros: 0 };
        buckets.set(OWNER_BUCKET_ID, bucket);
    }
    return bucket;
}

/**
 * Routes each ISRC's net by its latest locked receipt:
 * - every recording line carries a signed `payeeUid`: split exactly by share
 *   basis units into the release's bucket, but only when the owner saved a
 *   schedule against this same receipt (a re-lock makes the schedule stale);
 * - several lines and any unsigned: held (a legal name is not an account);
 * - one unsigned line, no receipt: the owner's bucket.
 * Earnings with no ISRC go to the owner's bucket. Recording income only.
 */
export function routeEarnings(input: {
    artistId: string;
    byIsrc: ReadonlyMap<string, IsrcEarnings>;
    noIsrc: IsrcEarnings;
    receipts: ReadonlyMap<string, { id: string; receipt: AdminLedgerReceipt | null }>;
    scheduleByIsrc: ReadonlyMap<string, ScheduleRoute>;
}): RoutedEarnings {
    const buckets = new Map<string, BucketAmounts>();
    const held: HeldEarnings[] = [];
    const routedIsrcs = new Set<string>();
    const soleLineReceiptIds: string[] = [];
    const payeeBoundReceiptIds: string[] = [];
    const isrcsWithoutReceipt: string[] = [];

    const toOwner = (earnings: IsrcEarnings) => {
        const bucket = ownerBucket(buckets);
        addTo(bucket.amounts, input.artistId, earnings.netMicros);
        bucket.ownerRecoupMicros += earnings.recoupedMicros;
    };
    if (input.noIsrc.netMicros !== 0 || input.noIsrc.recoupedMicros !== 0) toOwner(input.noIsrc);

    [...input.byIsrc.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).forEach(([isrc, earnings]) => {
        const match = input.receipts.get(isrc);
        if (!match) {
            isrcsWithoutReceipt.push(isrc);
            routedIsrcs.add(isrc);
            toOwner(earnings);
            return;
        }
        const hold = (reason: HeldReason): void => { held.push({ isrc, netMicros: earnings.netMicros, reason, ledgerReceiptId: match.id }); };
        if (match.receipt === null) return hold('invalid_ledger_receipt');
        const recording = match.receipt.splits.recording;
        if (recording.every(line => line.payeeUid)) {
            const schedule = input.scheduleByIsrc.get(isrc);
            if (!schedule) return hold('no_payout_schedule');
            if (schedule.receiptIdByIsrc.get(isrc) !== match.id) return hold('schedule_out_of_date');
            // A negative net (returns, chargebacks) cannot be pushed onto
            // collaborators' shares; hold it for manual reconciliation.
            if (earnings.netMicros < 0) return hold('negative_split_net');
            const bucketId = releaseBucketId(schedule.releaseId);
            let bucket = buckets.get(bucketId);
            if (!bucket) {
                bucket = {
                    bucketId,
                    releaseId: schedule.releaseId,
                    cadence: schedule.cadence,
                    minimumPayoutMicros: schedule.minimumPayoutMicros,
                    amounts: new Map(),
                    ownerRecoupMicros: 0,
                };
                buckets.set(bucketId, bucket);
            }
            const legs = allocateMicrosByBasisUnits(earnings.netMicros, recording.map((line, index) => ({
                key: `${line.payeeUid}\0${line.collaboratorId}\0${index}`,
                shareBasisUnits: line.shareBasisUnits,
            })));
            legs.forEach((leg, index) => addTo(bucket!.amounts, recording[index]!.payeeUid!, leg.amountMicros));
            bucket.ownerRecoupMicros += earnings.recoupedMicros;
            payeeBoundReceiptIds.push(match.id);
            routedIsrcs.add(isrc);
            return;
        }
        if (recording.length > 1) return hold('multi_party_locked_split');
        soleLineReceiptIds.push(match.id);
        routedIsrcs.add(isrc);
        toOwner(earnings);
    });
    return { buckets, held, routedIsrcs, soleLineReceiptIds, payeeBoundReceiptIds, isrcsWithoutReceipt };
}

export interface RecoupmentResult {
    appliedMicros: number;
    /** Recoupment withheld upstream that the owner's share in a bucket could not cover. */
    shortfalls: { bucketId: string; shortfallMicros: number }[];
}

/**
 * Recoupment (the owner's recoupable costs) comes out of the OWNER's share
 * only; collaborators receive their full signed share. This is a product
 * rule, kept in one place so it can change. The amount is what the
 * allocation step already withheld for these earnings, so it is never counted
 * twice. Mutates the bucket amounts.
 */
export function applyOwnerRecoupment(artistId: string, buckets: Map<string, BucketAmounts>): RecoupmentResult {
    let appliedMicros = 0;
    const shortfalls: RecoupmentResult['shortfalls'] = [];
    [...buckets.values()].forEach(bucket => {
        if (bucket.ownerRecoupMicros <= 0) return;
        const ownerAmount = bucket.amounts.get(artistId) ?? 0;
        const applied = Math.min(Math.max(0, ownerAmount), bucket.ownerRecoupMicros);
        if (bucket.amounts.has(artistId) || applied > 0) bucket.amounts.set(artistId, ownerAmount - applied);
        appliedMicros += applied;
        if (applied < bucket.ownerRecoupMicros) shortfalls.push({ bucketId: bucket.bucketId, shortfallMicros: bucket.ownerRecoupMicros - applied });
    });
    return { appliedMicros, shortfalls };
}

export type LegHoldReason = 'waiting_for_quarter_end' | 'below_minimum' | 'under_one_cent' | 'owner_balance_negative';

export interface PayoutLeg {
    carryId: string;
    bucketId: string;
    releaseId?: string;
    payeeUid: string;
    role: 'owner' | 'collaborator';
    cadence: PayoutCadence;
    minimumPayoutMicros: number;
    carryInMicros: number;
    newMicros: number;
    payNowMicros: number;
    carryOutMicros: number;
    waitReason?: LegHoldReason;
}

/** Carry balances live at users/{artistId}/payout_carry/{carryId}. */
export function carryIdFor(bucketId: string, payeeUid: string): string {
    return `pc_${createHash('sha256').update(`${bucketId}\0${payeeUid}`).digest('hex').slice(0, 40)}`;
}

export interface CarryBalance {
    carryId: string;
    bucketId: string;
    releaseId?: string;
    payeeUid: string;
    amountMicros: number;
}

const QUARTER_END_MONTHS = new Set(['03', '06', '09', '12']);

/**
 * Turns bucket amounts plus carried-in balances into legs. A carry with no new
 * earnings still produces a leg so a quarterly release pays out at quarter end.
 * A carry whose release has no schedule any more pays on statement, minimum 0.
 */
export function planLegs(input: {
    artistId: string;
    payoutPeriod: string;
    buckets: ReadonlyMap<string, BucketAmounts>;
    carries: readonly CarryBalance[];
    scheduleByRelease: ReadonlyMap<string, ScheduleRoute>;
}): PayoutLeg[] {
    const month = input.payoutPeriod.slice(5, 7);
    const legs = new Map<string, PayoutLeg>();
    const legFor = (bucketId: string, releaseId: string | undefined, payeeUid: string, terms: { cadence: PayoutCadence; minimumPayoutMicros: number }) => {
        const carryId = carryIdFor(bucketId, payeeUid);
        let leg = legs.get(carryId);
        if (!leg) {
            leg = {
                carryId,
                bucketId,
                ...(releaseId ? { releaseId } : {}),
                payeeUid,
                role: payeeUid === input.artistId ? 'owner' : 'collaborator',
                cadence: terms.cadence,
                minimumPayoutMicros: terms.minimumPayoutMicros,
                carryInMicros: 0,
                newMicros: 0,
                payNowMicros: 0,
                carryOutMicros: 0,
            };
            legs.set(carryId, leg);
        }
        return leg;
    };
    input.buckets.forEach(bucket => {
        bucket.amounts.forEach((amount, payeeUid) => {
            legFor(bucket.bucketId, bucket.releaseId, payeeUid, bucket).newMicros += amount;
        });
    });
    input.carries.forEach(carry => {
        if (carry.amountMicros === 0) return;
        const bucket = input.buckets.get(carry.bucketId);
        const schedule = carry.releaseId ? input.scheduleByRelease.get(carry.releaseId) : undefined;
        const terms = bucket ?? schedule ?? { cadence: 'on_statement' as const, minimumPayoutMicros: 0 };
        legFor(carry.bucketId, carry.releaseId, carry.payeeUid, terms).carryInMicros += carry.amountMicros;
    });

    const planned = [...legs.values()].map(leg => {
        const total = leg.carryInMicros + leg.newMicros;
        const wait = (waitReason: LegHoldReason): PayoutLeg => ({ ...leg, payNowMicros: 0, carryOutMicros: total, waitReason });
        if (leg.cadence === 'quarterly' && !QUARTER_END_MONTHS.has(month)) return wait('waiting_for_quarter_end');
        if (total < 0) return wait('owner_balance_negative');
        const wholeCents = Math.floor(total / MICROS_PER_CENT) * MICROS_PER_CENT;
        if (wholeCents === 0) return total === 0 ? { ...leg } : wait('under_one_cent');
        if (wholeCents < leg.minimumPayoutMicros) return wait('below_minimum');
        return { ...leg, payNowMicros: wholeCents, carryOutMicros: total - wholeCents };
    });
    return planned
        .filter(leg => leg.carryInMicros !== 0 || leg.newMicros !== 0)
        .sort((a, b) => (a.bucketId === b.bucketId ? (a.payeeUid < b.payeeUid ? -1 : 1) : a.bucketId < b.bucketId ? -1 : 1));
}

/** Per-payee amounts to transfer now, owner first. */
export function recipientTotals(artistId: string, legs: readonly PayoutLeg[]): { uid: string; role: 'owner' | 'collaborator'; amountMicros: number }[] {
    const totals = new Map<string, number>();
    legs.forEach(leg => { if (leg.payNowMicros > 0) addTo(totals, leg.payeeUid, leg.payNowMicros); });
    return [...totals.entries()]
        .sort(([a], [b]) => (a === artistId ? -1 : b === artistId ? 1 : a < b ? -1 : 1))
        .map(([uid, amountMicros]) => ({ uid, role: uid === artistId ? 'owner' as const : 'collaborator' as const, amountMicros }));
}

function canonicalJson(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
    if (value && typeof value === 'object') {
        return `{${Object.keys(value as Record<string, unknown>).sort()
            .filter(key => (value as Record<string, unknown>)[key] !== undefined)
            .map(key => `${JSON.stringify(key)}:${canonicalJson((value as Record<string, unknown>)[key])}`)
            .join(',')}}`;
    }
    return JSON.stringify(value);
}

/**
 * Hash of everything an approval is consenting to. Approval must present this
 * exact hash; restaging changes it, so an approval can never apply to figures
 * the owner did not see.
 */
export function payoutBatchContentHash(content: {
    artistId: string;
    payoutPeriod: string;
    legs: readonly PayoutLeg[];
    recipients: readonly { uid: string; amountMicros: number; stripeAccountId: string | null }[];
    carrySnapshot: readonly { carryId: string; amountMicros: number }[];
    earningsDocIds: readonly string[];
}): string {
    return createHash('sha256').update(canonicalJson({
        ...content,
        carrySnapshot: [...content.carrySnapshot].sort((a, b) => (a.carryId < b.carryId ? -1 : 1)),
        earningsDocIds: [...content.earningsDocIds].sort(),
    })).digest('hex');
}
