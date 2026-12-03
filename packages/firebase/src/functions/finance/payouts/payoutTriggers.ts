import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import type { MusicEventDelivery } from '@indii/shared';
import type { DomainEventConsumer } from '../../events/domainEventRelay';
import { requestPayoutStaging, type StagingRequest } from './stagingRequests.js';

/**
 * When payout batches get staged without anyone asking (BOS plan §4.2 step 1):
 *
 * - On statement: a royalty statement was ingested or allocated
 *   (`royalty_ledger.updated`) for an owner with at least one release paid
 *   "when each royalty statement arrives". Stages the current month.
 * - Monthly: early each month, for every owner with a payout schedule,
 *   stages the month that just ended. Quarterly releases wait inside staging.
 *
 * Both only record a staging request; the request trigger (stagingRequests.ts)
 * does the staging. Nothing is paid until the owner approves.
 */

export const STATEMENT_PAYOUT_CONSUMER_ID = 'statement-payout-staging';

/** YYYY-MM of a date, in UTC. */
export const monthOf = (date: Date) => date.toISOString().slice(0, 7);

/** YYYY-MM of the month before the date's month, in UTC. */
export function previousMonthOf(date: Date): string {
    const previous = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - 1, 1));
    return monthOf(previous);
}

export interface StatementPayoutDeps {
    hasOnStatementSchedule(uid: string): Promise<boolean>;
    request(request: StagingRequest): Promise<unknown>;
    now(): Date;
}

const defaultStatementDeps: StatementPayoutDeps = {
    async hasOnStatementSchedule(uid) {
        const snapshot = await admin.firestore().collection('users').doc(uid).collection('payout_schedules')
            .where('cadence', '==', 'on_statement').limit(1).get();
        return !snapshot.empty;
    },
    request: request => requestPayoutStaging(admin.firestore(), request),
    now: () => new Date(),
};

export function createStatementPayoutConsumer(deps: StatementPayoutDeps = defaultStatementDeps): DomainEventConsumer {
    return {
        id: STATEMENT_PAYOUT_CONSUMER_ID,
        eventTypes: ['royalty_ledger.updated'],
        async handle(delivery: MusicEventDelivery, { uid }) {
            if (!(await deps.hasOnStatementSchedule(uid))) return;
            // One request per event: a redelivery finds it and adds nothing.
            await deps.request({ artistId: uid, payoutPeriod: monthOf(deps.now()), trigger: 'statement', actorUid: uid, sourceId: delivery.event.eventId });
        },
    };
}

const OWNER_PAGE_SIZE = 500;

/** Every owner with at least one payout schedule, read from the schedules' paths. */
export async function ownersWithSchedules(firestore: FirebaseFirestore.Firestore): Promise<string[]> {
    const owners = new Set<string>();
    let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
    for (;;) {
        let query = firestore.collectionGroup('payout_schedules').orderBy(admin.firestore.FieldPath.documentId()).limit(OWNER_PAGE_SIZE);
        if (cursor) query = query.startAfter(cursor);
        const page = await query.get();
        page.docs.forEach(doc => {
            const owner = doc.ref.parent.parent;
            if (owner && owner.parent.id === 'users') owners.add(owner.id);
        });
        if (page.size < OWNER_PAGE_SIZE) break;
        cursor = page.docs[page.docs.length - 1];
    }
    return [...owners].sort();
}

/** Requests staging of the month before `now` for each scheduled owner. Returns how many requests were new. */
export async function requestMonthlyStaging(firestore: FirebaseFirestore.Firestore, now: Date): Promise<{ owners: number; requested: number }> {
    const payoutPeriod = previousMonthOf(now);
    const owners = await ownersWithSchedules(firestore);
    let requested = 0;
    for (const uid of owners) {
        const { created } = await requestPayoutStaging(firestore, { artistId: uid, payoutPeriod, trigger: 'schedule', actorUid: uid, sourceId: `monthly:${payoutPeriod}` }, () => now);
        if (created) requested += 1;
    }
    return { owners: owners.length, requested };
}

export const stageMonthlyPayouts = onSchedule(
    // 05:23 UTC on the 3rd, after most statements for the month have landed.
    { schedule: '23 5 3 * *', timeZone: 'UTC', retryCount: 2, timeoutSeconds: 540 },
    async () => {
        const result = await requestMonthlyStaging(admin.firestore(), new Date());
        logger.info('[payoutStaging] monthly staging requested', result);
    },
);
