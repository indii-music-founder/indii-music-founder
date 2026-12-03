import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({
    firestore: Object.assign(vi.fn(), { FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' } }),
}));
vi.mock('../../../../stripe/config.js', () => ({ stripe: {} }));

import { carryIdFor, releaseBucketId } from '../payoutPlan';
import { payoutBatchIdFor, stagePayoutBatch, StageRefusal } from '../stagePayoutBatch';
import { createFakeFirestore } from './fakeFirestore';

const OWNER = 'u-owner';
const sha = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex');

function receipt(id: string, isrc: string, recording: Array<{ collaboratorId: string; shareBasisUnits: number; payeeUid?: string }>) {
    return {
        id, userId: OWNER, schemaVersion: 'admin-ledger-receipt.v1', masterHash: 'a'.repeat(64), storageGeneration: '1700000000000000',
        splits: { recording, publishing: [{ collaboratorId: recording[0]!.collaboratorId, shareBasisUnits: 1_000_000 }] },
        signatories: recording.map(line => ({ collaboratorId: line.collaboratorId, method: 'agreement@v1', signedAt: '2026-02-01T00:00:00.000Z', receiptHash: 'b'.repeat(64) })),
        identifiers: { isrc }, lockedAt: '2026-02-01T00:00:00.000Z',
    };
}

const verified = vi.fn(async (_id: string) => ({ verified: true }));
let fake: ReturnType<typeof createFakeFirestore>;

function seedEarning(id: string, netRevenueMicros: number, opts: { isrc?: string; month?: string; recouped?: number } = {}) {
    const month = opts.month ?? '2026-03';
    fake.docs.set(`earnings/${id}`, {
        userId: OWNER, netRevenueMicros, sourceReceiptId: 'dsr-1',
        ...(opts.isrc ? { isrc: opts.isrc } : {}),
        period: { startDate: `${month}-01`, endDate: `${month}-28` },
    });
    if (opts.recouped !== undefined) {
        fake.docs.set(`royalty_report_claims/allocation_${sha(OWNER, 'dsr-1', id).slice(0, 48)}`, { recoupmentAppliedMicros: opts.recouped });
    }
}

function seedScheduledRelease(terms: { cadence?: string; minimumPayoutMicros?: number } = {}) {
    fake.docs.set(`users/${OWNER}/admin_ledger/led_v1_aaaaaaaa01`, receipt('led_v1_aaaaaaaa01', 'US-ABC-26-00001', [
        { collaboratorId: 'Ada', shareBasisUnits: 600_000, payeeUid: OWNER },
        { collaboratorId: 'Ben', shareBasisUnits: 400_000, payeeUid: 'u-ben' },
    ]));
    fake.docs.set(`users/${OWNER}/payout_schedules/rel-1`, {
        schemaVersion: 'payout-schedule.v1', ownerUid: OWNER, releaseId: 'rel-1',
        cadence: terms.cadence ?? 'monthly', minimumPayoutMicros: terms.minimumPayoutMicros ?? 0,
        receipts: [{ masterHash: 'm1', ledgerReceiptId: 'led_v1_aaaaaaaa01', isrc: 'US-ABC-26-00001' }],
        payeeUids: ['u-ben', OWNER], createdAt: '2026-02-02T00:00:00.000Z', updatedAt: '2026-02-02T00:00:00.000Z',
    });
}

const stage = (payoutPeriod = '2026-03') =>
    stagePayoutBatch({ artistId: OWNER, payoutPeriod, actorUid: OWNER, trigger: 'mcp' }, { firestore: fake.firestore, verifyAccount: verified, now: () => new Date('2026-04-02T00:00:00.000Z') });

beforeEach(() => {
    fake = createFakeFirestore();
    verified.mockClear();
    fake.docs.set(`users/${OWNER}`, { stripeConnectAccountId: 'acct_owner' });
    fake.docs.set('users/u-ben', { stripeConnectAccountId: 'acct_ben' });
});

describe('stagePayoutBatch', () => {
    it('splits a signed, scheduled release, takes recorded recoupment from the owner only, and writes one hashed batch with its event', async () => {
        seedScheduledRelease();
        seedEarning('e1', 100_000_001, { isrc: 'USABC2600001', recouped: 10_000_000 });
        seedEarning('e2', 2_000_000, { recouped: 0 });

        const result = await stage();

        const batchId = payoutBatchIdFor(OWNER, '2026-03');
        expect(result.outcome).toBe('staged');
        expect(result.data.status).toBe('staged_pending_approval');
        expect(result.data.recipients).toEqual([
            { uid: OWNER, role: 'owner', amountMicros: 52_000_000, stripeAccountId: 'acct_owner', accountStatus: 'verified' },
            { uid: 'u-ben', role: 'collaborator', amountMicros: 40_000_000, stripeAccountId: 'acct_ben', accountStatus: 'verified' },
        ]);
        // Owner: 60,000,001 − 10,000,000 recouped = 50,000,001 → pays 50.00 now, 1 micro carries; plus 2.00 sole.
        expect(result.data.carriedForwardMicros).toBe(1);
        expect(result.data.recoupmentAppliedMicros).toBe(10_000_000);
        expect(verified.mock.calls.map(([id]) => id)).toEqual(['acct_owner', 'acct_ben']);

        const batch = fake.docs.get(`payoutBatches/${batchId}`)!;
        expect(batch).toMatchObject({ schemaVersion: 'payout-batch.v2', revision: 1, status: 'staged_pending_approval', recipientSource: 'ledger_payees', earningsDocIds: ['e1', 'e2'], contentHash: result.data.contentHash });
        expect(fake.docs.has(`users/${OWNER}/musicCatalogEvents/payout.batch_staged:${batchId}:1`)).toBe(true);
        // Carry is only committed when a batch becomes final.
        expect([...fake.docs.keys()].some(key => key.includes('/payout_carry/'))).toBe(false);
    });

    it('restages the same month in place with a new revision and hash, but refuses once it is final', async () => {
        seedScheduledRelease();
        seedEarning('e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });
        const first = await stage();
        seedEarning('e3', 5_000_000, { isrc: 'USABC2600001', recouped: 0 });
        const second = await stage();
        expect(second.data.payoutBatchId).toBe(first.data.payoutBatchId);
        expect(second.data.revision).toBe(2);
        expect(second.data.contentHash).not.toBe(first.data.contentHash);
        expect(fake.docs.has(`users/${OWNER}/musicCatalogEvents/payout.batch_staged:${second.data.payoutBatchId}:2`)).toBe(true);

        fake.docs.set(`payoutBatches/${first.data.payoutBatchId}`, { ...fake.docs.get(`payoutBatches/${first.data.payoutBatchId}`)!, status: 'approved' });
        await expect(stage()).rejects.toMatchObject({ code: 'BATCH_ALREADY_FINAL' });
    });

    it("leaves earnings a final batch consumed out of the next month, but picks up a late earning for the earlier month", async () => {
        seedScheduledRelease();
        seedEarning('e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });
        const march = await stage('2026-03');
        fake.docs.set(`payoutBatches/${march.data.payoutBatchId}`, { ...fake.docs.get(`payoutBatches/${march.data.payoutBatchId}`)!, status: 'settled' });
        seedEarning('late', 3_000_000, { isrc: 'USABC2600001', month: '2026-03', recouped: 0 });
        seedEarning('e-apr', 1_000_000, { isrc: 'USABC2600001', month: '2026-04', recouped: 0 });

        const april = await stage('2026-04');
        expect(fake.docs.get(`payoutBatches/${april.data.payoutBatchId}`)!.earningsDocIds).toEqual(['e-apr', 'late']);
        expect(april.data.stagedNetMicros).toBe(4_000_000);
    });

    it('does not treat earnings in an unapproved batch as paid', async () => {
        seedScheduledRelease();
        seedEarning('e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });
        await stage('2026-03');
        const april = await stage('2026-04');
        expect(fake.docs.get(`payoutBatches/${april.data.payoutBatchId}`)!.earningsDocIds).toEqual(['e1']);
    });

    it('records carried balances and needs no approval when nothing reaches the minimum', async () => {
        seedScheduledRelease({ minimumPayoutMicros: 50_000_000 });
        seedEarning('e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });

        const result = await stage();

        expect(result.data.status).toBe('carried_forward');
        expect(result.data.recipients).toEqual([]);
        expect(verified).not.toHaveBeenCalled();
        expect(fake.docs.get(`users/${OWNER}/payout_carry/${carryIdFor(releaseBucketId('rel-1'), 'u-ben')}`)).toMatchObject({ amountMicros: 4_000_000, payeeUid: 'u-ben', releaseId: 'rel-1' });
        expect(fake.docs.get(`users/${OWNER}/payout_carry/${carryIdFor(releaseBucketId('rel-1'), OWNER)}`)).toMatchObject({ amountMicros: 6_000_000 });
        await expect(stage()).rejects.toMatchObject({ code: 'BATCH_ALREADY_FINAL' });

        // April adds 50.00 more: both legs now clear the minimum with the carried balance.
        seedEarning('e2', 140_000_000, { isrc: 'USABC2600001', month: '2026-04', recouped: 0 });
        const april = await stage('2026-04');
        expect(april.data.recipients.map(recipient => [recipient.uid, recipient.amountMicros])).toEqual([[OWNER, 90_000_000], ['u-ben', 60_000_000]]);
    });

    it('holds a signed release with no payout schedule and pays nothing from it', async () => {
        seedScheduledRelease();
        fake.docs.delete(`users/${OWNER}/payout_schedules/rel-1`);
        seedEarning('e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });

        const result = await stage();

        expect(result.outcome).toBe('nothing_to_stage');
        expect(result.data.heldEarnings).toEqual([{ isrc: 'USABC2600001', netMicros: 10_000_000, reason: 'no_payout_schedule', ledgerReceiptId: 'led_v1_aaaaaaaa01' }]);
        expect(result.warnings.join(' ')).toContain('Save one on the release page');
        expect(fake.commits).toHaveLength(0);
    });

    it('blocks the whole batch when one payee cannot be paid, and commits no carry', async () => {
        seedScheduledRelease();
        fake.docs.set('users/u-ben', {});
        seedEarning('e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });

        const result = await stage();

        expect(result.data.status).toBe('blocked_unpayable_recipient');
        expect(result.data.recipients[1]).toMatchObject({ uid: 'u-ben', accountStatus: 'missing' });
        expect([...fake.docs.keys()].some(key => key.includes('/payout_carry/'))).toBe(false);
    });

    it('refuses to write if carried balances change while it was staging', async () => {
        seedScheduledRelease();
        seedEarning('e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });
        const realRun = fake.firestore.runTransaction.bind(fake.firestore);
        (fake.firestore as unknown as { runTransaction: unknown }).runTransaction = async (fn: never) => {
            fake.docs.set(`users/${OWNER}/payout_carry/pc_x`, { bucketId: 'owner_sole', payeeUid: OWNER, amountMicros: 5 });
            return realRun(fn);
        };

        const attempt = stage();
        await expect(attempt).rejects.toBeInstanceOf(StageRefusal);
        await expect(attempt).rejects.toMatchObject({ code: 'STAGING_RACE', retryable: true });
        expect(fake.docs.has(`payoutBatches/${payoutBatchIdFor(OWNER, '2026-03')}`)).toBe(false);
    });

    it('fails closed on client-written split documents (ISSUE-1725)', async () => {
        fake.docs.set(`users/${OWNER}/splits/attacker`, { percentage: 100, stripeAccountId: 'acct_attacker' });
        seedEarning('e1', 10_000_000, { recouped: 0 });
        await expect(stage()).rejects.toMatchObject({ code: 'UNVERIFIED_SPLIT_DOCUMENTS' });
        expect(fake.commits).toHaveLength(0);
    });
});
