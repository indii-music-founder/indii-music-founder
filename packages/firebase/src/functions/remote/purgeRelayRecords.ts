import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';

/**
 * ISSUE-1730: clients may not delete Studio commands or any response, so old
 * relay records are removed here. The phone feed shows the last 24 hours only;
 * a week keeps recent records available for support.
 */
export const RELAY_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 200;
const MAX_PAGES = 25;

/** A `pending` command is a request Studio has not run yet: never removed. */
const REMOVABLE_COMMAND_STATUSES = new Set(['completed', 'failed', 'cancelled', 'processing']);

const COLLECTIONS = [
    { name: 'remote-relay-commands', dateField: 'createdAt', removable: (status: unknown) => REMOVABLE_COMMAND_STATUSES.has(String(status)) },
    { name: 'remote-relay-responses', dateField: 'timestamp', removable: () => true },
] as const;

export interface RelayPurgeResult {
    deleted: number;
    kept: number;
    failed: number;
    /** True when the page budget ran out; the next run continues. */
    truncated: boolean;
}

export async function purgeOldRelayRecords(
    now: Date = new Date(),
    db: admin.firestore.Firestore = admin.firestore(),
): Promise<RelayPurgeResult> {
    const cutoff = admin.firestore.Timestamp.fromMillis(now.getTime() - RELAY_RETENTION_MS);
    const result: RelayPurgeResult = { deleted: 0, kept: 0, failed: 0, truncated: false };

    for (const { name, dateField, removable } of COLLECTIONS) {
        let cursor: admin.firestore.QueryDocumentSnapshot | undefined;
        for (let page = 0; ; page++) {
            if (page === MAX_PAGES) {
                result.truncated = true;
                break;
            }
            let query = db.collectionGroup(name)
                .where(dateField, '<', cutoff)
                .orderBy(dateField)
                .limit(PAGE_SIZE);
            // The cursor moves past kept records, so they cannot starve the run.
            if (cursor) query = query.startAfter(cursor);
            const { docs } = await query.get();

            const targets = docs.filter((doc) => /^users\/[^/]+\/[^/]+\/[^/]+$/.test(doc.ref.path) && removable(doc.get('status')));
            result.kept += docs.length - targets.length;
            // The precondition leaves a record alone if it changed after the read.
            const outcomes = await Promise.allSettled(
                targets.map((doc) => doc.ref.delete({ lastUpdateTime: doc.updateTime })),
            );
            for (const outcome of outcomes) {
                if (outcome.status === 'fulfilled') result.deleted += 1;
                else result.failed += 1;
            }

            if (docs.length < PAGE_SIZE) break;
            cursor = docs[docs.length - 1];
        }
    }
    return result;
}

export const purgeRelayRecords = onSchedule(
    {
        schedule: '20 4 * * *',
        timeZone: 'America/Detroit',
        region: 'us-central1',
        memory: '512MiB',
        timeoutSeconds: 300,
        maxInstances: 1,
    },
    async () => {
        const result = await purgeOldRelayRecords();
        console.info('[RelayPurge] Old relay records processed', result);
        if (result.failed > 0) console.warn(`[RelayPurge] ${result.failed} records could not be removed; the next run retries them.`);
    },
);
