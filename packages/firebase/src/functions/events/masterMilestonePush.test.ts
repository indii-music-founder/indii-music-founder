import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({ firestore: vi.fn() }));
vi.mock('../remote/mobilePushNotifications', () => ({ sendMobilePush: vi.fn() }));

import { createMusicEventDelivery, type MusicDomainEvent } from '@indii/shared';
import {
    createMasterMilestonePushConsumer,
    MASTER_MILESTONE_PUSH_CONSUMER_ID,
    masterMilestoneNotice,
    type MasterMilestonePushDeps,
} from './masterMilestonePush';
import { fanOutDomainEvent, type RelayFirestore } from './domainEventRelay';

const NOW = '2026-11-29T12:00:00.000Z';
const hash = 'a'.repeat(64);

function lifecycleEvent(to: string, extra: Record<string, string> = {}): MusicDomainEvent {
    return {
        schemaVersion: 'music-domain-event.v1',
        eventId: `master.lifecycle_changed:${hash}:3`,
        eventType: 'master.lifecycle_changed',
        subject: { entityId: `master:${hash}`, entityType: 'sound_recording' },
        relatedEntities: [],
        occurredAt: NOW,
        recordedAt: NOW,
        details: { from: 'ADMIN_LOCKED', to, actor: 'runbook', lifecycleVersion: 3, ...extra },
        provenance: { state: 'DOCUMENTED', sourceType: 'SYSTEM', sourceId: 'masterFsm', evidence: [], observedAt: NOW },
    };
}

const deliveryFor = (event: MusicDomainEvent) =>
    createMusicEventDelivery({ event, consumerId: MASTER_MILESTONE_PUSH_CONSUMER_ID, createdAt: NOW });

/** Receipt store double with Firestore create-only semantics. */
function harness(sendResult: Awaited<ReturnType<MasterMilestonePushDeps['send']>> = { attempted: 1, delivered: 1, retryableFailures: 0 }) {
    const receipts = new Map<string, Record<string, unknown>>();
    const send = vi.fn(async () => sendResult);
    const deps: MasterMilestonePushDeps = {
        receipt: (uid, key) => {
            const path = `users/${uid}/push_receipts/${key}`;
            return {
                create: async (data) => {
                    if (receipts.has(path)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
                    receipts.set(path, data);
                },
                delete: async () => { receipts.delete(path); },
            };
        },
        send,
        now: () => new Date(NOW),
    };
    return { consumer: createMasterMilestonePushConsumer(deps), receipts, send };
}

describe('masterMilestoneNotice', () => {
    it('words distribution-ready and blocked masters plainly and opens the app', () => {
        expect(masterMilestoneNotice(lifecycleEvent('DISTRIBUTION_READY'))).toEqual({
            title: 'Release ready to distribute',
            body: 'Your master passed every check and is ready to send to stores.',
            url: 'https://app.indii.music/mobile-remote',
        });
        expect(masterMilestoneNotice(lifecycleEvent('ADMIN_BLOCKED'))?.title).toBe('Your release needs attention');
    });

    it('stays silent for every other lifecycle step', () => {
        for (const to of ['INGESTED', 'METADATA_AUDITED', 'SPLITS_PENDING', 'ADMIN_LOCKED', 'TAKEN_DOWN']) {
            expect(masterMilestoneNotice(lifecycleEvent(to))).toBeNull();
        }
    });

    it('never puts internal reasons or hashes in the push', () => {
        const notice = masterMilestoneNotice(lifecycleEvent('ADMIN_BLOCKED', { reason: 'ISRC USABC2600001 missing from ERN' }));
        const text = JSON.stringify(notice);
        expect(text).not.toContain('USABC2600001');
        expect(text).not.toContain(hash);
    });
});

describe('master milestone push consumer', () => {
    it('creates deliveries only for milestone transitions when fanned out by the relay', async () => {
        const created: string[] = [];
        const firestore: RelayFirestore = {
            doc: (path: string) => ({ create: async () => { created.push(path); } }),
            runTransaction: async () => { throw new Error('not used'); },
        };
        const { consumer } = harness();
        expect(await fanOutDomainEvent(firestore, 'user-1', lifecycleEvent('METADATA_AUDITED'), [consumer], NOW)).toEqual([]);
        expect(created).toEqual([]);
        expect(await fanOutDomainEvent(firestore, 'user-1', lifecycleEvent('DISTRIBUTION_READY'), [consumer], NOW)).toHaveLength(1);
        expect(created).toHaveLength(1);
    });

    it('sends exactly once to the owner even when the delivery is retried', async () => {
        const { consumer, receipts, send } = harness();
        const delivery = deliveryFor(lifecycleEvent('DISTRIBUTION_READY'));

        await consumer.handle(delivery, { uid: 'user-1' });
        await consumer.handle(delivery, { uid: 'user-1' });

        expect(send).toHaveBeenCalledTimes(1);
        expect(send).toHaveBeenCalledWith('user-1', expect.objectContaining({ title: 'Release ready to distribute' }), `master-milestone-${delivery.deliveryId}`);
        expect([...receipts.keys()]).toEqual([`users/user-1/push_receipts/${delivery.idempotencyKey}`]);
    });

    it('releases the receipt and rethrows when sending fails, so the retry can send', async () => {
        const { consumer, receipts, send } = harness();
        send.mockRejectedValueOnce(new Error('messaging unavailable'));
        const delivery = deliveryFor(lifecycleEvent('ADMIN_BLOCKED'));

        await expect(consumer.handle(delivery, { uid: 'user-1' })).rejects.toThrow('messaging unavailable');
        expect(receipts.size).toBe(0);

        await consumer.handle(delivery, { uid: 'user-1' });
        expect(send).toHaveBeenCalledTimes(2);
        expect(receipts.size).toBe(1);
    });

    it('retries when no device received it and the failures look temporary', async () => {
        const { consumer, receipts } = harness({ attempted: 2, delivered: 0, retryableFailures: 2 });
        await expect(consumer.handle(deliveryFor(lifecycleEvent('ADMIN_BLOCKED')), { uid: 'user-1' })).rejects.toThrow(/retryable/);
        expect(receipts.size).toBe(0);
    });

    it('treats partial delivery, stale registrations, or no registered phone as done', async () => {
        for (const result of [
            { attempted: 2, delivered: 1, retryableFailures: 1 },
            { attempted: 1, delivered: 0, retryableFailures: 0 },
            { attempted: 0, delivered: 0, retryableFailures: 0 },
        ]) {
            const { consumer, receipts } = harness(result);
            await expect(consumer.handle(deliveryFor(lifecycleEvent('DISTRIBUTION_READY')), { uid: 'user-1' })).resolves.toBeUndefined();
            expect(receipts.size).toBe(1);
        }
    });

    it('does nothing for a non-milestone delivery that reaches it', async () => {
        const { consumer, receipts, send } = harness();
        await consumer.handle(deliveryFor(lifecycleEvent('INGESTED')), { uid: 'user-1' });
        expect(send).not.toHaveBeenCalled();
        expect(receipts.size).toBe(0);
    });
});
