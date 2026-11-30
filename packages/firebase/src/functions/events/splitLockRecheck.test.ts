import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({ firestore: vi.fn() }));
vi.mock('../audit/masterIngestionRunbook', () => ({ lockMasterIfReady: vi.fn() }));

import { createMusicEventDelivery, type MusicDomainEvent } from '@indii/shared';
import { createSplitLockRecheckConsumer, SPLIT_LOCK_RECHECK_CONSUMER_ID, type SplitLockRecheckDeps } from './splitLockRecheck';
import { DOMAIN_EVENT_CONSUMERS, fanOutDomainEvent, type RelayFirestore } from './domainEventRelay';

const NOW = '2026-11-30T12:00:00.000Z';
const agreementId = `agr_${'b'.repeat(40)}`;

function agreementEvent(eventType: 'agreement.signed' | 'agreement.generated', details: Record<string, string | number | boolean> = { releaseId: 'rel-1' }): MusicDomainEvent {
    return {
        schemaVersion: 'music-domain-event.v1',
        eventId: `${eventType}:${agreementId}:4`,
        eventType,
        subject: { entityId: `agreement:${agreementId}`, entityType: 'agreement' },
        relatedEntities: [],
        occurredAt: NOW,
        recordedAt: NOW,
        details: { templateId: 'split_sheet', templateVersion: 1, status: 'executed', signerCount: 2, ...details },
        provenance: { state: 'DOCUMENTED', sourceType: 'SYSTEM', sourceId: 'agreementSigning', evidence: [], observedAt: NOW },
    };
}

const deliveryFor = (event: MusicDomainEvent) =>
    createMusicEventDelivery({ event, consumerId: SPLIT_LOCK_RECHECK_CONSUMER_ID, createdAt: NOW });

function harness(masters: Array<{ masterHash: string; generation: string }>) {
    const pendingMasters = vi.fn<SplitLockRecheckDeps['pendingMasters']>(async () => masters);
    const lock = vi.fn<SplitLockRecheckDeps['lock']>(async params => ({ locked: true, ledgerReceiptId: `rcpt-${params.masterHash}`, reason: 'ok' }));
    return { consumer: createSplitLockRecheckConsumer({ pendingMasters, lock }), pendingMasters, lock };
}

describe('split lock re-check consumer', () => {
    it('is registered with the relay', () => {
        expect(DOMAIN_EVENT_CONSUMERS.map(consumer => consumer.id)).toContain(SPLIT_LOCK_RECHECK_CONSUMER_ID);
    });

    it('creates a delivery only for a fully signed agreement that names a release', async () => {
        const created: string[] = [];
        const firestore: RelayFirestore = {
            doc: (path: string) => ({ create: async () => { created.push(path); } }),
            runTransaction: async () => { throw new Error('not used'); },
        };
        const { consumer } = harness([]);
        expect(await fanOutDomainEvent(firestore, 'owner-1', agreementEvent('agreement.generated'), [consumer], NOW)).toEqual([]);
        expect(await fanOutDomainEvent(firestore, 'owner-1', agreementEvent('agreement.signed', { releaseId: '' }), [consumer], NOW)).toEqual([]);
        expect(await fanOutDomainEvent(firestore, 'owner-1', agreementEvent('agreement.signed', { releaseId: 'a/b' }), [consumer], NOW)).toEqual([]);
        expect(created).toEqual([]);
        expect(await fanOutDomainEvent(firestore, 'owner-1', agreementEvent('agreement.signed'), [consumer], NOW)).toHaveLength(1);
        expect(created).toHaveLength(1);
    });

    it('runs the lock for every pending master bound to the signed release, as the owner', async () => {
        const { consumer, pendingMasters, lock } = harness([
            { masterHash: 'm1', generation: '17' },
            { masterHash: 'm2', generation: '0' },
        ]);
        await consumer.handle(deliveryFor(agreementEvent('agreement.signed')), { uid: 'owner-1' });

        expect(pendingMasters).toHaveBeenCalledWith('owner-1', 'rel-1');
        expect(lock.mock.calls.map(([params]) => params)).toEqual([
            { userId: 'owner-1', masterHash: 'm1', generation: '17', releaseId: 'rel-1' },
            { userId: 'owner-1', masterHash: 'm2', generation: '0', releaseId: 'rel-1' },
        ]);
    });

    it('does nothing when no master is waiting on that release', async () => {
        const { consumer, lock } = harness([]);
        await consumer.handle(deliveryFor(agreementEvent('agreement.signed')), { uid: 'owner-1' });
        expect(lock).not.toHaveBeenCalled();
    });

    it('fails the delivery when a lock attempt throws, so the relay retries it', async () => {
        const { consumer, lock } = harness([{ masterHash: 'm1', generation: '1' }]);
        lock.mockRejectedValueOnce(new Error('firestore unavailable'));
        await expect(consumer.handle(deliveryFor(agreementEvent('agreement.signed')), { uid: 'owner-1' })).rejects.toThrow('firestore unavailable');
    });

    it('ignores an agreement event that is not a signature', async () => {
        const { consumer, pendingMasters } = harness([{ masterHash: 'm1', generation: '1' }]);
        await consumer.handle(deliveryFor(agreementEvent('agreement.generated')), { uid: 'owner-1' });
        expect(pendingMasters).not.toHaveBeenCalled();
    });
});
