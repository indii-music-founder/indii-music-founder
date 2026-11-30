import * as admin from 'firebase-admin';
import type { MusicDomainEvent, MusicEventDelivery } from '@indii/shared';
import type { DomainEventConsumer } from './domainEventRelay';
import { lockMasterIfReady, type LockAttempt } from '../audit/masterIngestionRunbook';

/**
 * Split-lock re-check (BOS plan §3.3).
 *
 * The master runbook evaluates the ADMIN_LOCK once, when the master is
 * processed. A split sheet that becomes fully signed later would otherwise sit
 * unused until the next upload. When `agreement.signed` fires, this consumer
 * finds every master bound to that release (`linkedReleaseId`, written by the
 * runbook's bind step) that is still SPLITS_PENDING and runs the same lock step
 * the runbook runs. A withheld lock writes nothing, and a master that already
 * left SPLITS_PENDING is skipped, so redelivery is harmless.
 */

export const SPLIT_LOCK_RECHECK_CONSUMER_ID = 'split-lock-recheck';

export interface PendingMaster {
    masterHash: string;
    generation: string;
}

export interface SplitLockRecheckDeps {
    pendingMasters(uid: string, releaseId: string): Promise<PendingMaster[]>;
    lock(params: { userId: string; masterHash: string; generation: string; releaseId: string }): Promise<LockAttempt>;
}

const defaultDeps: SplitLockRecheckDeps = {
    async pendingMasters(uid, releaseId) {
        const snapshot = await admin.firestore()
            .collection('users').doc(uid).collection('master_admin')
            .where('linkedReleaseId', '==', releaseId)
            .where('lifecycle', '==', 'SPLITS_PENDING')
            .limit(20)
            .get();
        return snapshot.docs.map(doc => ({
            masterHash: doc.id,
            generation: typeof doc.get('generation') === 'string' ? String(doc.get('generation')) : '0',
        }));
    },
    lock: lockMasterIfReady,
};

function releaseIdOf(event: MusicDomainEvent): string | null {
    if (event.eventType !== 'agreement.signed') return null;
    const releaseId = event.details['releaseId'];
    return typeof releaseId === 'string' && releaseId.length > 0 && !releaseId.includes('/') ? releaseId : null;
}

export function createSplitLockRecheckConsumer(deps: SplitLockRecheckDeps = defaultDeps): DomainEventConsumer {
    return {
        id: SPLIT_LOCK_RECHECK_CONSUMER_ID,
        eventTypes: ['agreement.signed'],
        accepts: event => releaseIdOf(event) !== null,
        async handle(delivery: MusicEventDelivery, { uid }) {
            const releaseId = releaseIdOf(delivery.event);
            if (!releaseId) return;
            const masters = await deps.pendingMasters(uid, releaseId);
            // Sequential on purpose: each lock is a small set of writes and a
            // thrown error must fail the delivery so the relay retries it.
            for (const master of masters) {
                await deps.lock({ userId: uid, masterHash: master.masterHash, generation: master.generation, releaseId });
            }
        },
    };
}
