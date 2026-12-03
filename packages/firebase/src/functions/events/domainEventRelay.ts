import { randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions/v2';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { Inngest } from 'inngest';
import {
    createMusicEventDelivery,
    MusicDomainEventSchema,
    MusicEventDeliverySchema,
    MusicEventDeliveryTransitionError,
    transitionMusicEventDelivery,
    type MusicDomainEvent,
    type MusicDomainEventType,
    type MusicEventDelivery,
    type MusicEventDeliveryCommand,
} from '@indii/shared';
import { inngestEventKey } from '../../config/secrets';
import { getInngestClient } from '../../lib/inngestClient.js';
import { createMasterMilestonePushConsumer } from './masterMilestonePush';
import { createSplitLockRecheckConsumer } from './splitLockRecheck';
import { createStatementPayoutConsumer } from '../finance/payouts/payoutTriggers';

/**
 * Domain event relay (docs/plans/deel-patterns-bos-plan-2026-11-28.md §2.3).
 *
 * Events recorded in `users/{uid}/musicCatalogEvents` (atomically with their
 * state change, §2.2) fan out to registered consumers. Each consumer gets one
 * deterministic delivery record in `users/{uid}/musicEventDeliveries`
 * (server-only), driven through the shared delivery state machine: claim with
 * a lease, then acknowledge or fail, with retry and dead-letter handling.
 * Delivery is at-least-once; consumers must be idempotent on
 * `delivery.idempotencyKey`.
 *
 * Consumers run only after owner approval. The first, approved 2026-11-29, is
 * `master-milestone-push` (phone push when a master is distribution-ready or
 * blocked). With no consumers the trigger returns before any read or write.
 */

export const DOMAIN_EVENT_DELIVER_EVENT = 'indii/domain-event.deliver';
export const DELIVERY_LEASE_MS = 5 * 60_000;
/** Orphan grace: the worker normally handles its own retries, so the sweep waits this long past due. */
export const SWEEP_GRACE_MS = 5 * 60_000;
export const SWEEP_LIMIT = 200;
const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 60 * 60_000;

export interface DomainEventConsumer {
    /** Stable internal name (ConsumerIdSchema), e.g. `mobile-push`. */
    readonly id: string;
    readonly eventTypes: readonly MusicDomainEventType[];
    readonly maxAttempts?: number;
    /** Optional finer filter; events it rejects get no delivery record at all. */
    accepts?(event: MusicDomainEvent): boolean;
    /** Performs the effect. Must be idempotent on `delivery.idempotencyKey`. */
    handle(delivery: MusicEventDelivery, context: { uid: string }): Promise<void>;
}

/** Throw from a consumer when retrying cannot help (bad payload, unsupported event). */
export class PermanentDeliveryError extends Error {
    constructor(message: string, readonly code: 'INVALID_PAYLOAD' | 'UNSUPPORTED_EVENT' | 'AUTHENTICATION' | 'OTHER' = 'OTHER') {
        super(message);
        this.name = 'PermanentDeliveryError';
    }
}

/** Approved consumers only. */
export const DOMAIN_EVENT_CONSUMERS: readonly DomainEventConsumer[] = [
    createMasterMilestonePushConsumer(),
    createSplitLockRecheckConsumer(),
    createStatementPayoutConsumer(),
];

export interface DeliveryDispatch {
    uid: string;
    deliveryId: string;
}

interface DocumentSnapshotLike {
    exists: boolean;
    data(): Record<string, unknown> | undefined;
}
interface DocumentReferenceLike {
    create(data: Record<string, unknown>): Promise<unknown>;
}
interface TransactionLike {
    get(reference: never): Promise<DocumentSnapshotLike>;
    set(reference: never, data: Record<string, unknown>): unknown;
}
export interface RelayFirestore {
    doc(path: string): unknown;
    runTransaction<T>(fn: (transaction: TransactionLike) => Promise<T>): Promise<T>;
}

function deliveryPath(uid: string, deliveryId: string): string {
    return `users/${uid}/musicEventDeliveries/${deliveryId}`;
}

/** Firestore rejects `undefined`; transitions clear fields by setting them undefined. */
function toFirestoreData(delivery: MusicEventDelivery): Record<string, unknown> {
    return JSON.parse(JSON.stringify(delivery)) as Record<string, unknown>;
}

function isAlreadyExists(error: unknown): boolean {
    const code = (error as { code?: unknown } | null)?.code;
    return code === 6 || code === 'already-exists' || code === 'ALREADY_EXISTS';
}

export function retryDelayMs(attemptCount: number): number {
    return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, attemptCount - 1));
}

/**
 * Creates one delivery per accepting consumer. Re-running for the same event
 * converges on the same delivery ids, so a retried trigger never duplicates.
 */
export async function fanOutDomainEvent(
    firestore: RelayFirestore,
    uid: string,
    rawEvent: unknown,
    consumers: readonly DomainEventConsumer[],
    nowIso: string,
): Promise<DeliveryDispatch[]> {
    if (consumers.length === 0) return [];
    const event = MusicDomainEventSchema.parse(rawEvent);
    const dispatches: DeliveryDispatch[] = [];
    for (const consumer of consumers) {
        if (!consumer.eventTypes.includes(event.eventType)) continue;
        if (consumer.accepts && !consumer.accepts(event)) continue;
        const delivery = createMusicEventDelivery({
            event,
            consumerId: consumer.id,
            createdAt: nowIso,
            ...(consumer.maxAttempts ? { maxAttempts: consumer.maxAttempts } : {}),
        });
        const reference = firestore.doc(deliveryPath(uid, delivery.deliveryId)) as DocumentReferenceLike;
        try {
            await reference.create(toFirestoreData(delivery));
        } catch (error) {
            if (!isAlreadyExists(error)) throw error;
        }
        dispatches.push({ uid, deliveryId: delivery.deliveryId });
    }
    return dispatches;
}

export type DeliveryOutcome =
    | { outcome: 'missing' | 'terminal' | 'not_due' | 'lease_lost' }
    | { outcome: 'delivered' }
    | { outcome: 'retry_wait'; nextAttemptAt: string }
    | { outcome: 'dead_lettered'; code: string };

/** Reads, transitions, and writes one delivery in a transaction; `null` command = leave as is. */
async function applyCommand(
    firestore: RelayFirestore,
    path: string,
    command: (current: MusicEventDelivery) => MusicEventDeliveryCommand | null,
): Promise<{ before: MusicEventDelivery; after: MusicEventDelivery } | 'missing'> {
    const reference = firestore.doc(path);
    return firestore.runTransaction(async transaction => {
        const snapshot = await transaction.get(reference as never);
        if (!snapshot.exists) return 'missing' as const;
        const before = MusicEventDeliverySchema.parse(snapshot.data());
        const next = command(before);
        if (!next) return { before, after: before };
        const after = transitionMusicEventDelivery(before, next);
        transaction.set(reference as never, toFirestoreData(after));
        return { before, after };
    });
}

/**
 * One delivery attempt: claim under a fresh lease, run the consumer outside the
 * transaction, then acknowledge or fail. A transition the ledger rejects (not
 * due yet, lease taken over) is reported, never forced.
 */
export async function deliverDomainEvent(
    firestore: RelayFirestore,
    dispatch: DeliveryDispatch,
    consumers: readonly DomainEventConsumer[],
    options: { now?: () => Date; leaseId?: () => string } = {},
): Promise<DeliveryOutcome> {
    const now = options.now ?? (() => new Date());
    const newLeaseId = options.leaseId ?? (() => `lease-${randomUUID()}`);
    const path = deliveryPath(dispatch.uid, dispatch.deliveryId);
    const leaseId = newLeaseId();

    let claim: { before: MusicEventDelivery; after: MusicEventDelivery } | 'missing';
    try {
        claim = await applyCommand(firestore, path, current =>
            current.status === 'DELIVERED' || current.status === 'DEAD_LETTER'
                ? null
                : { type: 'CLAIM', leaseId, now: now().toISOString(), leaseDurationMs: DELIVERY_LEASE_MS });
    } catch (error) {
        if (error instanceof MusicEventDeliveryTransitionError) return { outcome: 'not_due' };
        throw error;
    }
    if (claim === 'missing') return { outcome: 'missing' };
    const { before, after: claimed } = claim;
    if (before.status === 'DELIVERED' || before.status === 'DEAD_LETTER') return { outcome: 'terminal' };
    // Reclaiming an expired lease with no attempts left dead-letters instead of claiming.
    if (claimed.status === 'DEAD_LETTER') return { outcome: 'dead_lettered', code: claimed.lastFailure?.code ?? 'OTHER' };
    if (claimed.status !== 'IN_FLIGHT' || claimed.lease?.leaseId !== leaseId) return { outcome: 'lease_lost' };

    const consumer = consumers.find(candidate => candidate.id === claimed.consumerId);
    let failure: { classification: 'TRANSIENT' | 'PERMANENT'; code: string } | null = null;
    if (!consumer) {
        failure = { classification: 'PERMANENT', code: 'UNSUPPORTED_EVENT' };
    } else {
        try {
            await consumer.handle(claimed, { uid: dispatch.uid });
        } catch (error) {
            failure = error instanceof PermanentDeliveryError
                ? { classification: 'PERMANENT', code: error.code }
                : { classification: 'TRANSIENT', code: 'UNAVAILABLE' };
            logger.warn('[domainEventRelay] consumer failed', {
                consumerId: claimed.consumerId,
                deliveryId: claimed.deliveryId,
                classification: failure.classification,
            });
        }
    }

    try {
        const finished = await applyCommand(firestore, path, current => {
            const nowIso = now().toISOString();
            if (!failure) return { type: 'ACKNOWLEDGE', leaseId, now: nowIso };
            const canRetry = failure.classification === 'TRANSIENT' && current.attemptCount < current.maxAttempts;
            return {
                type: 'FAIL',
                leaseId,
                now: nowIso,
                classification: failure.classification,
                code: failure.code as never,
                ...(canRetry ? { retryAt: new Date(Date.parse(nowIso) + retryDelayMs(current.attemptCount)).toISOString() } : {}),
            };
        });
        if (finished === 'missing') return { outcome: 'missing' };
        const { after } = finished;
        if (after.status === 'DELIVERED') return { outcome: 'delivered' };
        if (after.status === 'RETRY_WAIT') return { outcome: 'retry_wait', nextAttemptAt: after.nextAttemptAt! };
        return { outcome: 'dead_lettered', code: after.lastFailure?.code ?? 'OTHER' };
    } catch (error) {
        // The lease expired while the consumer ran; the next claim records LEASE_EXPIRED.
        if (error instanceof MusicEventDeliveryTransitionError) return { outcome: 'lease_lost' };
        throw error;
    }
}

/** Deliveries the sweep should re-dispatch: orphaned past their due time plus grace. */
export function isOrphanedDelivery(data: Record<string, unknown>, nowMs: number): boolean {
    const parsed = MusicEventDeliverySchema.safeParse(data);
    if (!parsed.success) return false;
    const delivery = parsed.data;
    const dueMs = delivery.status === 'PENDING'
        ? Date.parse(delivery.createdAt)
        : delivery.status === 'RETRY_WAIT'
            ? Date.parse(delivery.nextAttemptAt!)
            : delivery.status === 'IN_FLIGHT'
                ? Date.parse(delivery.lease!.expiresAt)
                : Number.POSITIVE_INFINITY;
    return nowMs >= dueMs + SWEEP_GRACE_MS;
}

function inngestDispatchEvents(dispatches: DeliveryDispatch[], suffix?: string) {
    return dispatches.map(dispatch => ({
        // Inngest deduplicates on id for 24h; sweeps use a distinct suffix per attempt.
        id: suffix ? `${dispatch.deliveryId}:${suffix}` : dispatch.deliveryId,
        name: DOMAIN_EVENT_DELIVER_EVENT,
        data: dispatch,
        user: { id: dispatch.uid },
    }));
}

export const relayDomainEvent = onDocumentCreated(
    {
        document: 'users/{uid}/musicCatalogEvents/{eventId}',
        secrets: [inngestEventKey],
        retry: false,
    },
    async event => {
        if (DOMAIN_EVENT_CONSUMERS.length === 0) return;
        const snapshot = event.data;
        if (!snapshot) return;
        const dispatches = await fanOutDomainEvent(
            getFirestore() as unknown as RelayFirestore,
            event.params.uid,
            snapshot.data(),
            DOMAIN_EVENT_CONSUMERS,
            new Date().toISOString(),
        );
        // If this send fails the PENDING deliveries stay recorded and the sweep re-dispatches them.
        if (dispatches.length > 0) await getInngestClient().send(inngestDispatchEvents(dispatches) as never);
    },
);

export const sweepDomainEventDeliveries = onSchedule(
    { schedule: 'every 15 minutes', secrets: [inngestEventKey], retryCount: 0 },
    async () => {
        const nowMs = Date.now();
        const snapshot = await getFirestore()
            .collectionGroup('musicEventDeliveries')
            .where('status', 'in', ['PENDING', 'RETRY_WAIT', 'IN_FLIGHT'])
            .limit(SWEEP_LIMIT)
            .get();
        const orphaned: DeliveryDispatch[] = [];
        for (const document of snapshot.docs) {
            const uid = document.ref.parent.parent?.id;
            if (uid && isOrphanedDelivery(document.data(), nowMs)) orphaned.push({ uid, deliveryId: document.id });
        }
        if (orphaned.length === 0) return;
        // Errors propagate so the scheduler records the failed run (Anti-Pattern #13).
        await getInngestClient().send(inngestDispatchEvents(orphaned, `sweep-${nowMs}`) as never);
        logger.info('[domainEventRelay] re-dispatched orphaned deliveries', { count: orphaned.length });
    },
);

export const deliverDomainEventFn = (inngestClient: Inngest) =>
    inngestClient.createFunction(
        // The delivery ledger owns retries; Inngest retries would bypass its backoff.
        { id: 'deliver-domain-event', retries: 0, concurrency: { limit: 10 } },
        { event: DOMAIN_EVENT_DELIVER_EVENT },
        async ({ event, step }) => {
            const dispatch = event.data as DeliveryDispatch;
            const firestore = getFirestore() as unknown as RelayFirestore;
            for (let attempt = 1; attempt <= 100; attempt += 1) {
                const result = await step.run(`attempt-${attempt}`, () =>
                    deliverDomainEvent(firestore, dispatch, DOMAIN_EVENT_CONSUMERS));
                if (result.outcome !== 'retry_wait') return result;
                await step.sleepUntil(`backoff-${attempt}`, result.nextAttemptAt);
            }
            return { outcome: 'not_due' as const };
        },
    );
