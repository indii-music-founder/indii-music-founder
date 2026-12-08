/**
 * Firebase Cloud Function: Poll Delivery Status
 *
 * Runs every hour to check the delivery status of pending releases and
 * update the `deliveryStatus` field in Firestore. Acts as the background
 * heartbeat for multi-distributor delivery tracking.
 *
 * Item 218: Delivery Status Polling & Webhooks.
 *
 * Architecture:
 * - Queries `releases` collection for documents with `deliveryStatus` in
 *   ['pending', 'processing', 'validating', 'in_review']
 * - For each pending delivery, applies time-based heuristics that stop at
 *   'likely_live'. No distributor offers indii a status API (ISSUE-1772: the
 *   TuneCore, ONErpm and UnitedMasters endpoints this used to call do not
 *   exist), so a confirmed 'live' comes only from a DDEX acknowledgement
 *   (processDDEXAck.ts).
 * - Writes status updates + timestamps back to Firestore
 * - Triggers a Firestore write that client-side listeners can react to
 */

import { onSchedule } from 'firebase-functions/v2/scheduler';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';

/** Statuses that are still in-flight and warrant polling */
// ISSUE-1288: 'likely_live' is included deliberately. It is a GUESS, not a terminal
// state, so it must keep being polled — otherwise a heuristically-promoted release
// would never get the real API confirmation that upgrades it to 'live' (or the
// correction that moves it elsewhere).
export const PENDING_STATUSES = ['pending', 'processing', 'validating', 'in_review', 'pending_review', 'likely_live'];

/** Minimum hours a release must be in a pending state before we attempt a status check */
const MIN_HOURS_BEFORE_CHECK = 1;

/** Distributor-specific heuristic lead times (hours) */
const DISTRIBUTOR_LEAD_HOURS: Record<string, number> = {
    distrokid: 48,
    tunecore: 72,
    cdbaby: 240,   // 10 days
    symphonic: 120, // 5 days
    unitedmasters: 72,
    onerpm: 168,   // 7 days
    believe: 504,  // 21 days
};

interface DeliveryRecord {
    releaseId: string;
    distributorId: string;
    deliveryStatus: string;
    distributorReleaseId?: string;
    deliveredAt?: number;
    lastStatusCheck?: number;
}

/**
 * Apply time-based heuristics when no API status is available.
 * Transitions pending → in_review → likely_live based on expected lead times.
 *
 * ISSUE-1288: this used to promote a release all the way to the terminal `'live'`
 * purely because enough wall-clock hours had passed, with no confirmation from any
 * DSP. `deliveryStatus: 'live'` therefore meant two different things — "a
 * distributor API confirmed it" and "we guessed" — and the only record of which was
 * a `source: 'heuristic'` tag buried in statusHistory that virtually no reader
 * consults. A guess must not be able to produce the same value as a confirmation, so
 * the heuristic now stops at `'likely_live'`. Only a real API status (or a DDEX ack,
 * see processDDEXAck.ts) can write `'live'`.
 */
export function applyStatusHeuristic(
    currentStatus: string,
    distributorId: string,
    deliveredAtMs?: number
): string {
    if (!deliveredAtMs) return currentStatus;

    const hoursSinceDelivery = (Date.now() - deliveredAtMs) / (1000 * 60 * 60);
    const leadHours = DISTRIBUTOR_LEAD_HOURS[distributorId] ?? 72;

    if (currentStatus === 'pending' || currentStatus === 'pending_review') {
        if (hoursSinceDelivery >= 2) return 'in_review';
    }

    if (currentStatus === 'in_review' || currentStatus === 'validating' || currentStatus === 'processing') {
        if (hoursSinceDelivery >= leadHours) return 'likely_live';
    }

    return currentStatus;
}

/**
 * Scheduled Cloud Function — runs every hour.
 * Polls pending release deliveries and updates their status in Firestore.
 */
export const pollDeliveryStatus = onSchedule({
    schedule: 'every 60 minutes',
    timeoutSeconds: 300,
    // Cold start loads the whole bundled functions/index.js module graph, not
    // just this file. That graph has grown past 256MiB (observed 264-266MiB in
    // production logs) as more functions/schemas were added elsewhere in the
    // codebase, so this container was OOM-killed before it could bind its
    // startup health-check port — every hourly run, indefinitely, with no
    // in-app error since the process never got far enough to log one. 512MiB
    // gives real headroom over the observed peak; matches the tier already used
    // by comparable scheduled/background functions in this codebase.
    memory: '512MiB',
    region: 'us-central1',
}, async (_event) => {
    const db = getFirestore();
    const now = Date.now();
    const cutoffMs = now - MIN_HOURS_BEFORE_CHECK * 60 * 60 * 1000;

    try {
        // Query all in-flight deliveries
        const snapshot = await db.collection('releases')
            .where('deliveryStatus', 'in', PENDING_STATUSES)
            .limit(100)
            .get();

        if (snapshot.empty) {
            logger.info('[pollDeliveryStatus] No pending deliveries to check.');
            return;
        }

        logger.info(`[pollDeliveryStatus] Checking ${snapshot.size} pending releases.`);

        const eligibleDocs = snapshot.docs.filter((doc) => {
            const data = doc.data() as DeliveryRecord;
            return !data.lastStatusCheck || data.lastStatusCheck <= cutoffMs;
        });

        const BATCH_SIZE = 10;
        let processedCount = 0;

        for (let i = 0; i < eligibleDocs.length; i += BATCH_SIZE) {
            const chunk = eligibleDocs.slice(i, i + BATCH_SIZE);
            await Promise.allSettled(
                chunk.map(async (doc) => {
                    const data = doc.data() as DeliveryRecord;

                    const newStatus = applyStatusHeuristic(
                        data.deliveryStatus,
                        data.distributorId,
                        data.deliveredAt
                    );

                    if (newStatus !== data.deliveryStatus || !data.lastStatusCheck) {
                        await doc.ref.update({
                            deliveryStatus: newStatus,
                            lastStatusCheck: now,
                            statusHistory: FieldValue.arrayUnion({
                                status: newStatus,
                                checkedAt: now,
                                source: 'heuristic',
                            }),
                        });
                        logger.info(
                            `[pollDeliveryStatus] ${doc.id} (${data.distributorId}): ${data.deliveryStatus} → ${newStatus}`
                        );
                    } else {
                        // Just update the heartbeat timestamp
                        await doc.ref.update({ lastStatusCheck: now });
                    }
                    processedCount++;
                })
            );
        }

        logger.info(`[pollDeliveryStatus] Completed. Processed ${processedCount} updates.`);

    } catch (error) {
        const errMsg = error instanceof Error ? error.message : String(error);
        logger.error({ message: '[pollDeliveryStatus] Error during status poll', errorCode: 'POLL_FAILED', detail: errMsg });
    }
});
