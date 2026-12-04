import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({ firestore: vi.fn() }));
vi.mock('../../../config/secrets', () => ({ arcjetKey: {} }));
vi.mock('../../../middleware/appCheck', () => ({ validateAppCheckV2: vi.fn() }));
vi.mock('../../security/arcjet', () => ({ protectAuthenticatedApiRequest: vi.fn() }));

import { processGetReleaseBudgetActuals, releaseIsrcs } from '../getReleaseBudgetActuals';
import { createFakeFirestore } from '../payouts/__tests__/fakeFirestore';

const OWNER = 'owner_uid_1';
const clock = () => new Date('2026-12-04T12:00:00.000Z');

function seed() {
    const fake = createFakeFirestore();
    const { docs } = fake;
    docs.set('proprietaryIngestionReleases/rel_1', {
        userId: OWNER,
        metadata: { isrc: 'us-abc-26-00001', tracks: [{ isrc: 'USABC2600002' }, { isrc: 'not an isrc' }] },
        assets: { isrc: 'USABC2600001' },
    });
    docs.set('proprietaryIngestionReleases/rel_other', { userId: 'someone_else', metadata: { isrc: 'USXYZ2600009' } });

    const committed = (id: string, details: Record<string, unknown>) =>
        docs.set(`users/${OWNER}/musicCatalogEvents/ad_spend.committed:${id}:1`, { eventType: 'ad_spend.committed', details: { releaseId: 'rel_1', ...details } });
    // Split on record: $30 Meta + $20 TikTok.
    committed('res_a', { reservationId: 'res_a', committedCents: 5_000, platforms: ['META', 'TIKTOK'] });
    docs.set('financeRecoupmentReservations/res_a', { artistId: OWNER, platformReceiptIds: [
        { platform: 'META', committedBudgetCents: 3_000 },
        { platform: 'TIKTOK', committedBudgetCents: 2_000 },
    ] });
    // One platform, no reservation on record: all Meta.
    committed('res_b', { reservationId: 'res_b', committedCents: 1_250, platforms: ['META'] });
    // Two platforms and a reservation whose receipts do not add up: unattributed.
    committed('res_c', { reservationId: 'res_c', committedCents: 700, platforms: ['META', 'GOOGLE_ADS'] });
    docs.set('financeRecoupmentReservations/res_c', { artistId: OWNER, platformReceiptIds: [{ platform: 'META', committedBudgetCents: 100 }] });
    // Another release, a zero commit, and someone else's reservation split are not counted.
    committed('res_d', { releaseId: 'rel_2', reservationId: 'res_d', committedCents: 9_999, platforms: ['META'] });
    committed('res_e', { reservationId: 'res_e', committedCents: 0, platforms: ['META'] });
    docs.set(`users/${OWNER}/musicCatalogEvents/budget_plan.saved:rel_1:1`, { eventType: 'budget_plan.saved', details: { releaseId: 'rel_1' } });

    docs.set('earnings/e1', { userId: OWNER, isrc: 'USABC2600001', streams: 100_000, netRevenue: 350.123456, reconciliationStatus: 'reconciled' });
    docs.set('earnings/e2', { userId: OWNER, isrc: 'USABC2600002', streams: 20_000, netRevenueMicros: 70_000_000, reconciliationStatus: 'pending_review' });
    docs.set('earnings/e3', { userId: OWNER, isrc: 'USOTHER000001', streams: 5_000, netRevenue: 20 });
    docs.set('earnings/e4', { userId: OWNER, isrc: 'USABC2600001', streams: 'many', netRevenue: 10 });
    docs.set('earnings/e5', { userId: 'someone_else', isrc: 'USABC2600001', streams: 1_000, netRevenue: 4 });
    return fake;
}

describe('releaseIsrcs', () => {
    it('collects valid ISRCs from the release, track list and assets, normalized once each', () => {
        expect(releaseIsrcs({ metadata: { isrc: 'us-abc-26-00001', tracks: [{ isrc: 'USABC2600002' }, { isrc: 7 }] }, assets: { isrc: 'USABC2600001' } }))
            .toEqual(['USABC2600001', 'USABC2600002']);
        expect(releaseIsrcs({})).toEqual([]);
    });
});

describe('processGetReleaseBudgetActuals', () => {
    it('reads committed ad spend by platform and earnings for the release’s ISRCs', async () => {
        const { firestore } = seed();
        await expect(processGetReleaseBudgetActuals(OWNER, { releaseId: 'rel_1' }, firestore, clock)).resolves.toEqual({
            access: 'owner',
            releaseId: 'rel_1',
            asOf: '2026-12-04T12:00:00.000Z',
            adSpend: {
                byCategory: [
                    { category: 'ads_meta', committedMicros: 42_500_000, campaigns: 2 },
                    { category: 'ads_tiktok', committedMicros: 20_000_000, campaigns: 1 },
                ],
                unattributedMicros: 7_000_000,
                totalMicros: 69_500_000,
                campaigns: 3,
                truncated: false,
            },
            earnings: {
                isrcs: ['USABC2600001', 'USABC2600002'],
                streams: 120_000,
                netMicros: 420_123_456,
                records: 2,
                unreviewedRecords: 1,
                truncated: false,
            },
        });
    });

    it('reads nothing about a release that is missing or someone else’s', async () => {
        const { firestore } = seed();
        await expect(processGetReleaseBudgetActuals(OWNER, { releaseId: 'rel_other' }, firestore, clock))
            .resolves.toEqual({ access: 'not_found', releaseId: 'rel_other', asOf: '2026-12-04T12:00:00.000Z' });
        await expect(processGetReleaseBudgetActuals(OWNER, { releaseId: 'rel_missing' }, firestore, clock))
            .resolves.toMatchObject({ access: 'not_found' });
    });

    it('ignores a reservation split that belongs to another artist', async () => {
        const { firestore, docs } = seed();
        docs.set('financeRecoupmentReservations/res_a', { artistId: 'someone_else', platformReceiptIds: [{ platform: 'GOOGLE_ADS', committedBudgetCents: 5_000 }] });
        const result = await processGetReleaseBudgetActuals(OWNER, { releaseId: 'rel_1' }, firestore, clock);
        expect(result.access === 'owner' && result.adSpend).toMatchObject({
            byCategory: [{ category: 'ads_meta', committedMicros: 12_500_000, campaigns: 1 }],
            unattributedMicros: 57_000_000,
        });
    });

    it('has empty actuals for a release with no ISRCs and no campaigns', async () => {
        const { firestore, docs } = createFakeFirestore();
        docs.set('proprietaryIngestionReleases/rel_new', { userId: OWNER, metadata: {} });
        await expect(processGetReleaseBudgetActuals(OWNER, { releaseId: 'rel_new' }, firestore, clock)).resolves.toMatchObject({
            adSpend: { byCategory: [], totalMicros: 0, campaigns: 0 },
            earnings: { isrcs: [], streams: 0, netMicros: 0, records: 0 },
        });
    });

    it('refuses an invalid release id', async () => {
        const { firestore } = createFakeFirestore();
        await expect(processGetReleaseBudgetActuals(OWNER, { releaseId: '../x' }, firestore, clock)).rejects.toMatchObject({ code: 'invalid-argument' });
    });
});
