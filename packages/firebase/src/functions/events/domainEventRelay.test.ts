import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin/firestore', () => ({ getFirestore: vi.fn() }));
vi.mock('../../lib/inngestClient.js', () => ({ getInngestClient: vi.fn() }));

import {
    deliverDomainEvent,
    DELIVERY_LEASE_MS,
    fanOutDomainEvent,
    isOrphanedDelivery,
    PermanentDeliveryError,
    retryDelayMs,
    SWEEP_GRACE_MS,
    type DomainEventConsumer,
    type RelayFirestore,
} from './domainEventRelay';
import type { MusicEventDelivery } from '@indii/shared';

const T0 = Date.parse('2026-11-29T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

const stagedEvent = {
    schemaVersion: 'music-domain-event.v1',
    eventId: 'payout.batch_staged:batch-1:1',
    eventType: 'payout.batch_staged',
    subject: { entityId: 'payout_batch:batch-1', entityType: 'payout_batch' },
    relatedEntities: [],
    occurredAt: iso(T0),
    recordedAt: iso(T0),
    details: { status: 'staged_pending_approval' },
    provenance: { state: 'DOCUMENTED', sourceType: 'SYSTEM', sourceId: 'stage_stripe_payouts', evidence: [], observedAt: iso(T0) },
};

/** In-memory Firestore double: doc(path).create plus get/set transactions. */
function memoryFirestore() {
    const store = new Map<string, Record<string, unknown>>();
    const creates: string[] = [];
    const firestore: RelayFirestore = {
        doc: (path: string) => ({
            path,
            create: async (data: Record<string, unknown>) => {
                creates.push(path);
                if (store.has(path)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
                store.set(path, structuredClone(data));
            },
        }),
        runTransaction: async (fn) => fn({
            get: async (reference: never) => {
                const data = store.get((reference as { path: string }).path);
                return { exists: data !== undefined, data: () => (data ? structuredClone(data) : undefined) };
            },
            set: (reference: never, data: Record<string, unknown>) => {
                store.set((reference as { path: string }).path, structuredClone(data));
            },
        }),
    };
    return { firestore, store, creates };
}

function consumer(overrides: Partial<DomainEventConsumer> & { handle?: DomainEventConsumer['handle'] } = {}): DomainEventConsumer {
    return {
        id: 'test-consumer',
        eventTypes: ['payout.batch_staged'],
        handle: vi.fn(async () => undefined),
        ...overrides,
    };
}

const clock = (ms: number) => () => new Date(ms);
let leaseSeq = 0;
const nextLease = () => `lease-${++leaseSeq}`;

async function oneDelivery(consumers: DomainEventConsumer[]) {
    const env = memoryFirestore();
    const [dispatch] = await fanOutDomainEvent(env.firestore, 'user-1', stagedEvent, consumers, iso(T0));
    return { ...env, dispatch: dispatch! };
}

describe('fanOutDomainEvent', () => {
    it('does nothing at all when no consumer is registered', async () => {
        const { firestore, store, creates } = memoryFirestore();
        expect(await fanOutDomainEvent(firestore, 'user-1', stagedEvent, [], iso(T0))).toEqual([]);
        expect(store.size).toBe(0);
        expect(creates).toEqual([]);
    });

    it('creates one PENDING delivery per accepting consumer under the owner, skipping others', async () => {
        const { firestore, store } = memoryFirestore();
        const dispatches = await fanOutDomainEvent(firestore, 'user-1', stagedEvent, [
            consumer({ id: 'payouts-a' }),
            consumer({ id: 'payouts-b' }),
            consumer({ id: 'masters-only', eventTypes: ['master.lifecycle_changed'] }),
        ], iso(T0));

        expect(dispatches).toHaveLength(2);
        expect(new Set(dispatches.map(d => d.deliveryId)).size).toBe(2);
        for (const dispatch of dispatches) {
            const record = store.get(`users/user-1/musicEventDeliveries/${dispatch.deliveryId}`);
            expect(record).toMatchObject({ status: 'PENDING', attemptCount: 0, idempotencyKey: dispatch.deliveryId });
            expect(record).not.toHaveProperty('lease');
        }
    });

    it('converges on the same delivery ids when the trigger runs again', async () => {
        const { firestore, store } = memoryFirestore();
        const first = await fanOutDomainEvent(firestore, 'user-1', stagedEvent, [consumer()], iso(T0));
        const second = await fanOutDomainEvent(firestore, 'user-1', stagedEvent, [consumer()], iso(T0 + 1_000));
        expect(second).toEqual(first);
        expect(store.size).toBe(1);
        expect(store.get(`users/user-1/musicEventDeliveries/${first[0]!.deliveryId}`)?.createdAt).toBe(iso(T0));
    });

    it('rejects an event that does not match the canonical schema before writing', async () => {
        const { firestore, store } = memoryFirestore();
        await expect(fanOutDomainEvent(firestore, 'user-1', { ...stagedEvent, eventType: 'unknown.type' }, [consumer()], iso(T0)))
            .rejects.toThrow();
        expect(store.size).toBe(0);
    });
});

describe('deliverDomainEvent', () => {
    it('acknowledges a successful delivery once and never re-runs the consumer', async () => {
        const handle = vi.fn(async (_delivery: MusicEventDelivery) => undefined);
        const consumers = [consumer({ handle })];
        const { firestore, store, dispatch } = await oneDelivery(consumers);

        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 1_000), leaseId: nextLease }))
            .toEqual({ outcome: 'delivered' });
        expect(handle).toHaveBeenCalledTimes(1);
        expect(handle.mock.calls[0]![0]).toMatchObject({ consumerId: 'test-consumer', idempotencyKey: dispatch.deliveryId });
        expect(store.get(`users/user-1/musicEventDeliveries/${dispatch.deliveryId}`)).toMatchObject({ status: 'DELIVERED', attemptCount: 1 });

        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 2_000), leaseId: nextLease }))
            .toEqual({ outcome: 'terminal' });
        expect(handle).toHaveBeenCalledTimes(1);
    });

    it('schedules a backed-off retry on a transient failure and refuses to retry early', async () => {
        const handle = vi.fn()
            .mockRejectedValueOnce(new Error('socket hang up'))
            .mockResolvedValueOnce(undefined);
        const consumers = [consumer({ handle })];
        const { firestore, dispatch } = await oneDelivery(consumers);

        const failed = await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 1_000), leaseId: nextLease });
        expect(failed).toEqual({ outcome: 'retry_wait', nextAttemptAt: iso(T0 + 1_000 + retryDelayMs(1)) });

        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 2_000), leaseId: nextLease }))
            .toEqual({ outcome: 'not_due' });
        expect(handle).toHaveBeenCalledTimes(1);

        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 1_000 + retryDelayMs(1)), leaseId: nextLease }))
            .toEqual({ outcome: 'delivered' });
        expect(handle).toHaveBeenCalledTimes(2);
    });

    it('dead-letters a permanent failure without retrying', async () => {
        const consumers = [consumer({ handle: vi.fn(async () => { throw new PermanentDeliveryError('bad payload', 'INVALID_PAYLOAD'); }) })];
        const { firestore, store, dispatch } = await oneDelivery(consumers);

        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 1_000), leaseId: nextLease }))
            .toEqual({ outcome: 'dead_lettered', code: 'INVALID_PAYLOAD' });
        expect(store.get(`users/user-1/musicEventDeliveries/${dispatch.deliveryId}`)).toMatchObject({ status: 'DEAD_LETTER' });
    });

    it('dead-letters a delivery whose consumer is no longer registered', async () => {
        const { firestore, dispatch } = await oneDelivery([consumer()]);
        expect(await deliverDomainEvent(firestore, dispatch, [], { now: clock(T0 + 1_000), leaseId: nextLease }))
            .toEqual({ outcome: 'dead_lettered', code: 'UNSUPPORTED_EVENT' });
    });

    it('dead-letters a transient failure once attempts are exhausted', async () => {
        const consumers = [consumer({ maxAttempts: 1, handle: vi.fn(async () => { throw new Error('timeout'); }) })];
        const { firestore, dispatch } = await oneDelivery(consumers);
        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 1_000), leaseId: nextLease }))
            .toEqual({ outcome: 'dead_lettered', code: 'UNAVAILABLE' });
    });

    it('drops the outcome of a worker whose lease expired mid-delivery, and the next claim dead-letters when exhausted', async () => {
        let nowMs = T0 + 1_000;
        const consumers = [consumer({
            maxAttempts: 1,
            handle: vi.fn(async () => { nowMs += DELIVERY_LEASE_MS + 1; }),
        })];
        const { firestore, store, dispatch } = await oneDelivery(consumers);

        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: () => new Date(nowMs), leaseId: nextLease }))
            .toEqual({ outcome: 'lease_lost' });
        expect(store.get(`users/user-1/musicEventDeliveries/${dispatch.deliveryId}`)).toMatchObject({ status: 'IN_FLIGHT' });

        expect(await deliverDomainEvent(firestore, dispatch, consumers, { now: () => new Date(nowMs), leaseId: nextLease }))
            .toEqual({ outcome: 'dead_lettered', code: 'ATTEMPTS_EXHAUSTED' });
    });

    it('reports a missing delivery without touching anything', async () => {
        const { firestore, store } = memoryFirestore();
        expect(await deliverDomainEvent(firestore, { uid: 'user-1', deliveryId: 'music-delivery:0000' }, [consumer()]))
            .toEqual({ outcome: 'missing' });
        expect(store.size).toBe(0);
    });
});

describe('isOrphanedDelivery and retryDelayMs', () => {
    it('flags only deliveries past due plus grace that are not terminal', async () => {
        const consumers = [consumer({ handle: vi.fn(async () => { throw new Error('flaky'); }) })];
        const { firestore, store, dispatch } = await oneDelivery(consumers);
        const path = `users/user-1/musicEventDeliveries/${dispatch.deliveryId}`;

        expect(isOrphanedDelivery(store.get(path)!, T0 + SWEEP_GRACE_MS - 1)).toBe(false);
        expect(isOrphanedDelivery(store.get(path)!, T0 + SWEEP_GRACE_MS)).toBe(true);

        const failed = await deliverDomainEvent(firestore, dispatch, consumers, { now: clock(T0 + 1_000), leaseId: nextLease });
        if (failed.outcome !== 'retry_wait') throw new Error('expected retry_wait');
        const dueMs = Date.parse(failed.nextAttemptAt);
        expect(isOrphanedDelivery(store.get(path)!, dueMs)).toBe(false);
        expect(isOrphanedDelivery(store.get(path)!, dueMs + SWEEP_GRACE_MS)).toBe(true);

        expect(isOrphanedDelivery({ ...store.get(path)!, status: 'DELIVERED' }, Number.MAX_SAFE_INTEGER)).toBe(false);
        expect(isOrphanedDelivery({ garbage: true }, Number.MAX_SAFE_INTEGER)).toBe(false);
    });

    it('doubles the retry delay and caps it at one hour', () => {
        expect(retryDelayMs(1)).toBe(30_000);
        expect(retryDelayMs(2)).toBe(60_000);
        expect(retryDelayMs(20)).toBe(60 * 60_000);
    });
});
