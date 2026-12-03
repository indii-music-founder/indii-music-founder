import { describe, expect, it } from 'vitest';
import type { AdminLedgerReceipt } from '@indii/shared';
import {
    OWNER_BUCKET_ID,
    applyOwnerRecoupment,
    carryIdFor,
    payoutBatchContentHash,
    planLegs,
    recipientTotals,
    releaseBucketId,
    routeEarnings,
    type ScheduleRoute,
} from '../payoutPlan';

const OWNER = 'u-owner';

function receipt(id: string, recording: Array<[string, number, string?]>): AdminLedgerReceipt {
    return {
        id,
        splits: {
            recording: recording.map(([collaboratorId, shareBasisUnits, payeeUid]) => ({ collaboratorId, shareBasisUnits, ...(payeeUid ? { payeeUid } : {}) })),
            publishing: [{ collaboratorId: recording[0]![0], shareBasisUnits: 1_000_000 }],
        },
    } as unknown as AdminLedgerReceipt;
}

const schedule = (releaseId: string, receipts: Record<string, string>, terms: Partial<ScheduleRoute> = {}): ScheduleRoute => ({
    releaseId,
    cadence: 'monthly',
    minimumPayoutMicros: 0,
    receiptIdByIsrc: new Map(Object.entries(receipts)),
    ...terms,
});

const signed = receipt('led_v1_aaaaaaaa01', [['Ada', 600_000, OWNER], ['Ben', 400_000, 'u-ben']]);

describe('routeEarnings', () => {
    it('splits a fully signed, scheduled ISRC into its release bucket and keeps everything else with the owner', () => {
        const rel = schedule('rel-1', { ISRC1: 'led_v1_aaaaaaaa01' });
        const routed = routeEarnings({
            artistId: OWNER,
            byIsrc: new Map([
                ['ISRC1', { netMicros: 100_000_001, recoupedMicros: 5 }],
                ['ISRC2', { netMicros: 7, recoupedMicros: 0 }],
            ]),
            noIsrc: { netMicros: 3, recoupedMicros: 1 },
            receipts: new Map([['ISRC1', { id: 'led_v1_aaaaaaaa01', receipt: signed }]]),
            scheduleByIsrc: new Map([['ISRC1', rel]]),
        });
        const release = routed.buckets.get(releaseBucketId('rel-1'))!;
        expect(Object.fromEntries(release.amounts)).toEqual({ [OWNER]: 60_000_001, 'u-ben': 40_000_000 });
        expect(release.ownerRecoupMicros).toBe(5);
        expect(Object.fromEntries(routed.buckets.get(OWNER_BUCKET_ID)!.amounts)).toEqual({ [OWNER]: 10 });
        expect(routed.buckets.get(OWNER_BUCKET_ID)!.ownerRecoupMicros).toBe(1);
        expect([...routed.routedIsrcs].sort()).toEqual(['ISRC1', 'ISRC2']);
        expect(routed.isrcsWithoutReceipt).toEqual(['ISRC2']);
        expect(routed.held).toEqual([]);
    });

    it('holds signed splits with no schedule or a stale one, partly signed splits, negative shared nets, and invalid receipts', () => {
        const relock = receipt('led_v1_aaaaaaaa09', [['Ada', 500_000, OWNER], ['Ben', 500_000, 'u-ben']]);
        const routed = routeEarnings({
            artistId: OWNER,
            byIsrc: new Map([
                ['A', { netMicros: 10, recoupedMicros: 0 }],
                ['B', { netMicros: 20, recoupedMicros: 0 }],
                ['C', { netMicros: 30, recoupedMicros: 0 }],
                ['D', { netMicros: -40, recoupedMicros: 0 }],
                ['E', { netMicros: 50, recoupedMicros: 0 }],
            ]),
            noIsrc: { netMicros: 0, recoupedMicros: 0 },
            receipts: new Map([
                ['A', { id: 'led_v1_aaaaaaaa01', receipt: signed }],
                ['B', { id: 'led_v1_aaaaaaaa09', receipt: relock }],
                ['C', { id: 'led_v1_aaaaaaaa03', receipt: receipt('led_v1_aaaaaaaa03', [['Ada', 500_000, OWNER], ['Cy', 500_000]]) }],
                ['D', { id: 'led_v1_aaaaaaaa01', receipt: signed }],
                ['E', { id: 'led_v1_aaaaaaaa05', receipt: null }],
            ]),
            scheduleByIsrc: new Map([
                ['B', schedule('rel-b', { B: 'led_v1_aaaaaaaa01' })],
                ['D', schedule('rel-d', { D: 'led_v1_aaaaaaaa01' })],
            ]),
        });
        expect(routed.held.map(entry => [entry.isrc, entry.reason])).toEqual([
            ['A', 'no_payout_schedule'],
            ['B', 'schedule_out_of_date'],
            ['C', 'multi_party_locked_split'],
            ['D', 'negative_split_net'],
            ['E', 'invalid_ledger_receipt'],
        ]);
        expect(routed.buckets.size).toBe(0);
        expect(routed.routedIsrcs.size).toBe(0);
    });
});

describe('applyOwnerRecoupment', () => {
    it("takes recoupment from the owner's share only and reports what the owner's share could not cover", () => {
        const buckets = new Map([
            ['release:r1', { bucketId: 'release:r1', cadence: 'monthly' as const, minimumPayoutMicros: 0, amounts: new Map([[OWNER, 30], ['u-ben', 70]]), ownerRecoupMicros: 50 }],
            ['release:r2', { bucketId: 'release:r2', cadence: 'monthly' as const, minimumPayoutMicros: 0, amounts: new Map([['u-ben', 100]]), ownerRecoupMicros: 10 }],
        ]);
        const result = applyOwnerRecoupment(OWNER, buckets);
        expect(result).toEqual({ appliedMicros: 30, shortfalls: [{ bucketId: 'release:r1', shortfallMicros: 20 }, { bucketId: 'release:r2', shortfallMicros: 10 }] });
        expect(Object.fromEntries(buckets.get('release:r1')!.amounts)).toEqual({ [OWNER]: 0, 'u-ben': 70 });
        expect(Object.fromEntries(buckets.get('release:r2')!.amounts)).toEqual({ 'u-ben': 100 });
    });
});

describe('planLegs', () => {
    const bucket = (releaseId: string, amounts: Record<string, number>, terms: { cadence?: 'monthly' | 'quarterly' | 'on_statement'; minimumPayoutMicros?: number } = {}) => ({
        bucketId: releaseBucketId(releaseId),
        releaseId,
        cadence: terms.cadence ?? 'monthly',
        minimumPayoutMicros: terms.minimumPayoutMicros ?? 0,
        amounts: new Map(Object.entries(amounts)),
        ownerRecoupMicros: 0,
    });
    const plan = (period: string, buckets: ReturnType<typeof bucket>[], carries: { bucketId: string; releaseId?: string; payeeUid: string; amountMicros: number }[] = [], schedules: ScheduleRoute[] = []) =>
        planLegs({
            artistId: OWNER,
            payoutPeriod: period,
            buckets: new Map(buckets.map(entry => [entry.bucketId, entry])),
            carries: carries.map(carry => ({ ...carry, carryId: carryIdFor(carry.bucketId, carry.payeeUid) })),
            scheduleByRelease: new Map(schedules.map(entry => [entry.releaseId, entry])),
        });

    it('pays whole cents now and carries the sub-cent remainder', () => {
        const [leg] = plan('2026-03', [bucket('r1', { 'u-ben': 12_345_678 })]);
        expect(leg).toMatchObject({ payNowMicros: 12_340_000, carryOutMicros: 5_678, role: 'collaborator' });
        expect(leg!.waitReason).toBeUndefined();
    });

    it('adds the carried balance and pays once the minimum is reached', () => {
        const terms = { minimumPayoutMicros: 25_000_000 };
        const [first] = plan('2026-03', [bucket('r1', { 'u-ben': 20_000_000 }, terms)]);
        expect(first).toMatchObject({ payNowMicros: 0, carryOutMicros: 20_000_000, waitReason: 'below_minimum' });
        const [second] = plan('2026-04', [bucket('r1', { 'u-ben': 6_000_000 }, terms)], [{ bucketId: 'release:r1', releaseId: 'r1', payeeUid: 'u-ben', amountMicros: first!.carryOutMicros }]);
        expect(second).toMatchObject({ carryInMicros: 20_000_000, newMicros: 6_000_000, payNowMicros: 26_000_000, carryOutMicros: 0 });
    });

    it('defers quarterly releases until a quarter-end month, then pays the carried balance even with no new earnings', () => {
        const quarterly = schedule('r1', {}, { cadence: 'quarterly' });
        const [feb] = plan('2026-02', [bucket('r1', { 'u-ben': 9_000_000 }, { cadence: 'quarterly' })]);
        expect(feb).toMatchObject({ payNowMicros: 0, carryOutMicros: 9_000_000, waitReason: 'waiting_for_quarter_end' });
        const [mar] = plan('2026-03', [], [{ bucketId: 'release:r1', releaseId: 'r1', payeeUid: 'u-ben', amountMicros: 9_000_000 }], [quarterly]);
        expect(mar).toMatchObject({ carryInMicros: 9_000_000, newMicros: 0, payNowMicros: 9_000_000, carryOutMicros: 0, cadence: 'quarterly' });
    });

    it("carries a negative owner balance instead of paying, and nets it against the owner's next earnings", () => {
        const owner = { bucketId: OWNER_BUCKET_ID, cadence: 'on_statement' as const, minimumPayoutMicros: 0, amounts: new Map([[OWNER, -4_000_000]]), ownerRecoupMicros: 0 };
        const [negative] = planLegs({ artistId: OWNER, payoutPeriod: '2026-03', buckets: new Map([[OWNER_BUCKET_ID, owner]]), carries: [], scheduleByRelease: new Map() });
        expect(negative).toMatchObject({ role: 'owner', payNowMicros: 0, carryOutMicros: -4_000_000, waitReason: 'owner_balance_negative' });
        const next = { ...owner, amounts: new Map([[OWNER, 10_000_000]]) };
        const [netted] = planLegs({ artistId: OWNER, payoutPeriod: '2026-04', buckets: new Map([[OWNER_BUCKET_ID, next]]), carries: [{ carryId: carryIdFor(OWNER_BUCKET_ID, OWNER), bucketId: OWNER_BUCKET_ID, payeeUid: OWNER, amountMicros: -4_000_000 }], scheduleByRelease: new Map() });
        expect(netted).toMatchObject({ payNowMicros: 6_000_000, carryOutMicros: 0 });
    });

    it('never loses or creates a micro: carry-in plus new always equals pay-now plus carry-out', () => {
        let seed = 7;
        const next = () => { seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648; return seed; };
        for (let round = 0; round < 500; round += 1) {
            const cadence = (['monthly', 'quarterly', 'on_statement'] as const)[next() % 3]!;
            const legs = plan(`2026-${String(1 + (next() % 12)).padStart(2, '0')}`, [
                bucket('r1', { 'u-ben': next() % 90_000_000, [OWNER]: next() % 90_000_000 }, { cadence, minimumPayoutMicros: next() % 30_000_000 }),
            ], [{ bucketId: 'release:r1', releaseId: 'r1', payeeUid: 'u-ben', amountMicros: next() % 20_000_000 }]);
            legs.forEach(leg => {
                expect(leg.payNowMicros + leg.carryOutMicros).toBe(leg.carryInMicros + leg.newMicros);
                expect(leg.payNowMicros % 10_000).toBe(0);
                expect(leg.payNowMicros).toBeGreaterThanOrEqual(0);
                if (leg.payNowMicros > 0) expect(leg.payNowMicros).toBeGreaterThanOrEqual(leg.minimumPayoutMicros);
            });
        }
    });
});

describe('recipientTotals and payoutBatchContentHash', () => {
    it('totals pay-now per payee with the owner first, and the hash changes with any figure', () => {
        const legs = [
            { carryId: 'pc_1', bucketId: 'release:r1', payeeUid: 'u-ben', role: 'collaborator' as const, cadence: 'monthly' as const, minimumPayoutMicros: 0, carryInMicros: 0, newMicros: 10_000, payNowMicros: 10_000, carryOutMicros: 0 },
            { carryId: 'pc_2', bucketId: 'release:r2', payeeUid: 'u-ben', role: 'collaborator' as const, cadence: 'monthly' as const, minimumPayoutMicros: 0, carryInMicros: 0, newMicros: 20_000, payNowMicros: 20_000, carryOutMicros: 0 },
            { carryId: 'pc_3', bucketId: OWNER_BUCKET_ID, payeeUid: OWNER, role: 'owner' as const, cadence: 'on_statement' as const, minimumPayoutMicros: 0, carryInMicros: 0, newMicros: 5, payNowMicros: 0, carryOutMicros: 5 },
            { carryId: 'pc_4', bucketId: OWNER_BUCKET_ID, payeeUid: 'u-amy', role: 'collaborator' as const, cadence: 'on_statement' as const, minimumPayoutMicros: 0, carryInMicros: 0, newMicros: 30_000, payNowMicros: 30_000, carryOutMicros: 0 },
        ];
        expect(recipientTotals(OWNER, legs)).toEqual([
            { uid: 'u-amy', role: 'collaborator', amountMicros: 30_000 },
            { uid: 'u-ben', role: 'collaborator', amountMicros: 30_000 },
        ]);
        const content = { artistId: OWNER, payoutPeriod: '2026-03', legs, recipients: [{ uid: 'u-ben', amountMicros: 30_000, stripeAccountId: 'acct_1' }], carrySnapshot: [{ carryId: 'pc_1', amountMicros: 0 }], earningsDocIds: ['e1', 'e2'] };
        const hash = payoutBatchContentHash(content);
        expect(payoutBatchContentHash({ ...content, earningsDocIds: ['e2', 'e1'] })).toBe(hash);
        expect(payoutBatchContentHash({ ...content, recipients: [{ uid: 'u-ben', amountMicros: 30_001, stripeAccountId: 'acct_1' }] })).not.toBe(hash);
        expect(payoutBatchContentHash({ ...content, recipients: [{ uid: 'u-ben', amountMicros: 30_000, stripeAccountId: 'acct_2' }] })).not.toBe(hash);
        expect(payoutBatchContentHash({ ...content, carrySnapshot: [{ carryId: 'pc_1', amountMicros: 1 }] })).not.toBe(hash);
        expect(payoutBatchContentHash({ ...content, earningsDocIds: ['e1'] })).not.toBe(hash);
    });
});
