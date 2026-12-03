import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({
    firestore: Object.assign(vi.fn(), {
        FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' },
        FieldPath: { documentId: () => '__name__' },
    }),
}));
vi.mock('../../../../stripe/config.js', () => ({ stripe: {} }));

import type { MusicEventDelivery } from '@indii/shared';
import { createStatementPayoutConsumer, monthOf, ownersWithSchedules, previousMonthOf, requestMonthlyStaging } from '../payoutTriggers';
import { payoutBatchIdFor } from '../stagePayoutBatch';
import { processStagingRequest, requestPayoutStaging, stagingRequestIdFor } from '../stagingRequests';
import { createFakeFirestore } from './fakeFirestore';
import { OWNER, seedEarning, seedPayees, seedScheduledRelease, type Fake } from './payoutFixtures';

let fake: Fake;
const now = () => new Date('2026-04-03T05:23:00.000Z');
const verified = vi.fn(async (_id: string) => ({ verified: true }));
const requestPath = (id: string) => `users/${OWNER}/payout_stage_requests/${id}`;

beforeEach(() => {
    fake = createFakeFirestore();
    verified.mockClear();
    seedPayees(fake);
});

describe('staging requests', () => {
    const base = { artistId: OWNER, payoutPeriod: '2026-03', trigger: 'statement' as const, actorUid: OWNER, sourceId: 'royalty_ledger.updated:dsr-1:2' };

    it('records one request per source', async () => {
        expect(await requestPayoutStaging(fake.firestore, base, now)).toEqual({ requestId: stagingRequestIdFor(base), created: true });
        expect(await requestPayoutStaging(fake.firestore, base, now)).toEqual({ requestId: stagingRequestIdFor(base), created: false });
        expect(fake.docs.get(requestPath(stagingRequestIdFor(base)))).toEqual({ ...base, status: 'queued', requestedAt: '2026-04-03T05:23:00.000Z' });
        await expect(requestPayoutStaging(fake.firestore, { ...base, payoutPeriod: '2026-3' }, now)).rejects.toThrow('YYYY-MM');
    });

    it('records a new request for a second statement in the same month, so that month is staged again', async () => {
        await requestPayoutStaging(fake.firestore, base, now);
        expect(await requestPayoutStaging(fake.firestore, { ...base, sourceId: 'royalty_ledger.updated:dsr-2:2' }, now)).toMatchObject({ created: true });
        expect([...fake.docs.keys()].filter(key => key.startsWith(`users/${OWNER}/payout_stage_requests/`))).toHaveLength(2);
    });

    it('stages the batch and records the outcome on the request', async () => {
        seedScheduledRelease(fake);
        seedEarning(fake, 'e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });
        const { requestId } = await requestPayoutStaging(fake.firestore, base, now);
        const ref = fake.firestore.collection('users').doc(OWNER).collection('payout_stage_requests').doc(requestId);

        expect(await processStagingRequest(ref, OWNER, fake.docs.get(requestPath(requestId))!, { firestore: fake.firestore, verifyAccount: verified, now })).toBe('staged');

        expect(fake.docs.get(requestPath(requestId))).toMatchObject({ status: 'staged', payoutBatchId: payoutBatchIdFor(OWNER, '2026-03'), batchStatus: 'staged_pending_approval', revision: 1 });
        expect(fake.docs.get(`payoutBatches/${payoutBatchIdFor(OWNER, '2026-03')}`)).toMatchObject({ trigger: 'statement', initiatorUid: OWNER });
    });

    it('records a refusal, and stages nothing for a request whose owner does not match its path', async () => {
        fake.docs.set(`users/${OWNER}/splits/x`, { percentage: 100 });
        const { requestId } = await requestPayoutStaging(fake.firestore, base, now);
        const ref = fake.firestore.collection('users').doc(OWNER).collection('payout_stage_requests').doc(requestId);
        expect(await processStagingRequest(ref, OWNER, fake.docs.get(requestPath(requestId))!, { firestore: fake.firestore, verifyAccount: verified, now })).toBe('refused');
        expect(fake.docs.get(requestPath(requestId))).toMatchObject({ status: 'refused', refusalCode: 'UNVERIFIED_SPLIT_DOCUMENTS', retryable: false });

        expect(await processStagingRequest(ref, 'u-someone-else', fake.docs.get(requestPath(requestId))!, { firestore: fake.firestore, verifyAccount: verified, now })).toBe('failed');
        expect([...fake.docs.keys()].some(key => key.startsWith('payoutBatches/'))).toBe(false);
    });
});

describe('statement trigger', () => {
    const delivery = { event: { eventId: 'royalty_ledger.updated:dsr-1:2' } } as unknown as MusicEventDelivery;

    it('requests staging of the current month only for owners paid on each statement', async () => {
        const request = vi.fn(async () => undefined);
        const consumer = createStatementPayoutConsumer({ hasOnStatementSchedule: async uid => uid === OWNER, request, now });

        expect(consumer.eventTypes).toEqual(['royalty_ledger.updated']);
        await consumer.handle(delivery, { uid: 'u-monthly-only' });
        expect(request).not.toHaveBeenCalled();

        await consumer.handle(delivery, { uid: OWNER });
        expect(request).toHaveBeenCalledWith({ artistId: OWNER, payoutPeriod: '2026-04', trigger: 'statement', actorUid: OWNER, sourceId: 'royalty_ledger.updated:dsr-1:2' });
    });
});

describe('monthly trigger', () => {
    it('works out the month that just ended, across a year end', () => {
        expect(monthOf(new Date('2026-04-03T05:23:00Z'))).toBe('2026-04');
        expect(previousMonthOf(new Date('2026-04-03T05:23:00Z'))).toBe('2026-03');
        expect(previousMonthOf(new Date('2027-01-03T05:23:00Z'))).toBe('2026-12');
        expect(previousMonthOf(new Date('2026-03-31T23:59:59Z'))).toBe('2026-02');
    });

    it('finds every owner with a schedule across pages, from the document path', async () => {
        for (let index = 0; index < 1203; index += 1) {
            const uid = `u-${String(index % 601).padStart(4, '0')}`;
            fake.docs.set(`users/${uid}/payout_schedules/rel-${index}`, { ownerUid: 'spoofed' });
        }
        fake.docs.set('tenants/t1/payout_schedules/rel-x', { ownerUid: 'u-tenant' });
        const owners = await ownersWithSchedules(fake.firestore);
        expect(owners).toHaveLength(601);
        expect(owners).not.toContain('spoofed');
        expect(owners).not.toContain('t1');
    });

    it('requests last month once per owner, and a rerun of the same month requests nothing new', async () => {
        seedScheduledRelease(fake);
        fake.docs.set('users/u-two/payout_schedules/rel-2', {});
        const at = new Date('2026-04-03T05:23:00Z');

        expect(await requestMonthlyStaging(fake.firestore, at)).toEqual({ owners: 2, requested: 2 });
        expect(await requestMonthlyStaging(fake.firestore, at)).toEqual({ owners: 2, requested: 0 });
        const id = stagingRequestIdFor({ artistId: OWNER, payoutPeriod: '2026-03', trigger: 'schedule', sourceId: 'monthly:2026-03' });
        expect(fake.docs.get(requestPath(id))).toMatchObject({ trigger: 'schedule', payoutPeriod: '2026-03', status: 'queued' });
    });
});
