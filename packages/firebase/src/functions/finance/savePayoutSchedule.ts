import { randomUUID } from 'node:crypto';

import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
    AdminLedgerReceiptSchema,
    MAX_MINIMUM_PAYOUT_MICROS,
    PayoutCadenceSchema,
    PayoutScheduleSchema,
    type PayoutCadence,
    type PayoutSchedule,
    type PayoutScheduleReceiptRef,
} from '@indii/shared';

import { arcjetKey } from '../../config/secrets';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { protectAuthenticatedApiRequest } from '../security/arcjet';

/**
 * Saves the payout schedule for one release (BOS plan §4.1). Allowed only when
 * every mastered track linked to the release is locked, and every recording
 * share line on those locks was signed by an indii account (`payeeUid`, from
 * an executed in-app split sheet). Otherwise there is no one the money could
 * correctly be sent to, so nothing is saved. The schedule holds the owner's
 * choices (cadence, minimum); shares stay on the receipts.
 */

/** A release with more tracks than this is refused rather than half-checked. */
const MAX_LINKED_MASTERS = 200;

export interface SavePayoutScheduleInput {
    releaseId: unknown;
    cadence: unknown;
    minimumPayoutMicros: unknown;
}

export interface SavePayoutScheduleResult {
    releaseId: string;
    cadence: PayoutCadence;
    minimumPayoutMicros: number;
    payeeUids: string[];
    trackCount: number;
    created: boolean;
}

function requiredReleaseId(value: unknown): string {
    if (typeof value !== 'string' || !value.trim() || value.length > 200 || value.includes('/')) {
        throw new HttpsError('invalid-argument', 'releaseId is invalid.');
    }
    return value.trim();
}

function trackLabel(ref: { masterHash: string; isrc?: string }): string {
    return ref.isrc ? `ISRC ${ref.isrc}` : `master ${ref.masterHash.slice(0, 12)}`;
}

export async function processSavePayoutSchedule(
    userId: string,
    rawInput: SavePayoutScheduleInput,
    firestore: FirebaseFirestore.Firestore = admin.firestore(),
    now: () => Date = () => new Date(),
): Promise<SavePayoutScheduleResult> {
    const releaseId = requiredReleaseId(rawInput?.releaseId);
    const cadence = PayoutCadenceSchema.safeParse(rawInput?.cadence);
    if (!cadence.success) {
        throw new HttpsError('invalid-argument', 'cadence must be on_statement, monthly or quarterly.');
    }
    const minimumPayoutMicros = rawInput?.minimumPayoutMicros;
    if (!Number.isSafeInteger(minimumPayoutMicros) || (minimumPayoutMicros as number) < 0 || (minimumPayoutMicros as number) > MAX_MINIMUM_PAYOUT_MICROS) {
        throw new HttpsError('invalid-argument', 'minimumPayoutMicros must be a whole number of micros from 0 to 1,000,000,000,000.');
    }

    const userRef = firestore.collection('users').doc(userId);
    const scheduleRef = userRef.collection('payout_schedules').doc(releaseId);
    const mastersQuery = userRef.collection('master_admin')
        .where('linkedReleaseId', '==', releaseId)
        .limit(MAX_LINKED_MASTERS + 1);

    return firestore.runTransaction(async transaction => {
        const masters = await transaction.get(mastersQuery);
        if (masters.empty) {
            throw new HttpsError('failed-precondition', 'No mastered track is linked to this release yet.');
        }
        if (masters.size > MAX_LINKED_MASTERS) {
            throw new HttpsError('failed-precondition', `This release has more than ${MAX_LINKED_MASTERS} tracks; payout schedules support up to ${MAX_LINKED_MASTERS}.`);
        }

        const pending = masters.docs
            .map(doc => ({ masterHash: doc.id, ledgerReceiptId: doc.get('ledgerReceiptId') }))
            .sort((left, right) => (left.masterHash < right.masterHash ? -1 : 1));
        const unlocked = pending.filter(entry => typeof entry.ledgerReceiptId !== 'string' || !entry.ledgerReceiptId);
        if (unlocked.length > 0) {
            throw new HttpsError('failed-precondition', `${unlocked.length} track(s) on this release do not have locked splits yet. Everyone has to sign the split sheet first.`);
        }

        const receiptSnaps = await Promise.all(pending.map(entry =>
            transaction.get(userRef.collection('admin_ledger').doc(String(entry.ledgerReceiptId)))));
        const receipts: PayoutScheduleReceiptRef[] = [];
        const payees = new Set<string>();
        receiptSnaps.forEach((snap, index) => {
            const { masterHash } = pending[index]!;
            const parsed = snap.exists ? AdminLedgerReceiptSchema.safeParse(snap.data()) : null;
            if (!parsed?.success) {
                throw new HttpsError('failed-precondition', `The locked split for ${trackLabel({ masterHash })} is missing or failed validation. Nothing was saved.`);
            }
            const receipt = parsed.data;
            const ref: PayoutScheduleReceiptRef = {
                masterHash,
                ledgerReceiptId: receipt.id,
                ...(receipt.identifiers.isrc ? { isrc: receipt.identifiers.isrc } : {}),
            };
            const unsigned = receipt.splits.recording.filter(line => !line.payeeUid).length;
            if (unsigned > 0) {
                throw new HttpsError('failed-precondition', `${unsigned} recording share(s) on ${trackLabel(ref)} were not signed with an indii account. Have everyone sign the split sheet in indii, then try again.`);
            }
            receipt.splits.recording.forEach(line => payees.add(line.payeeUid!));
            receipts.push(ref);
        });

        const existing = await transaction.get(scheduleRef);
        const nowIso = now().toISOString();
        const createdAt = existing.exists && typeof existing.get('createdAt') === 'string' ? String(existing.get('createdAt')) : nowIso;
        const schedule: PayoutSchedule = PayoutScheduleSchema.parse({
            schemaVersion: 'payout-schedule.v1',
            ownerUid: userId,
            releaseId,
            cadence: cadence.data,
            minimumPayoutMicros,
            receipts,
            payeeUids: [...payees].sort(),
            createdAt,
            updatedAt: nowIso,
        });
        transaction.set(scheduleRef, schedule);

        return {
            releaseId,
            cadence: schedule.cadence,
            minimumPayoutMicros: schedule.minimumPayoutMicros,
            payeeUids: schedule.payeeUids,
            trackCount: receipts.length,
            created: !existing.exists,
        };
    });
}

export const savePayoutSchedule = onCall(
    {
        enforceAppCheck: false,
        timeoutSeconds: 30,
        memory: '512MiB',
        secrets: [arcjetKey],
    },
    async request => {
        validateAppCheckV2(request);
        if (!request.auth || !request.auth.uid) {
            throw new HttpsError('unauthenticated', 'Sign in to set a payout schedule.');
        }
        if (request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
            throw new HttpsError('permission-denied', 'Anonymous accounts may not perform this operation.');
        }
        if (request.auth.token?.email_verified === false) {
            throw new HttpsError('permission-denied', 'Verified email is required.');
        }
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: request.auth.uid,
                policy: 'verified-free',
                operationId: `save-payout-schedule:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        return processSavePayoutSchedule(request.auth.uid, request.data as SavePayoutScheduleInput);
    }
);
