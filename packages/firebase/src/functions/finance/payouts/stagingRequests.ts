import { createHash } from 'node:crypto';
import * as admin from 'firebase-admin';
import { logger } from 'firebase-functions/v2';
import { onDocumentCreated } from 'firebase-functions/v2/firestore';
import { stripeSecretKey } from '../../../config/secrets';
import { PAYOUT_PERIOD_PATTERN, StageRefusal, stagePayoutBatch, type StageDeps } from './stagePayoutBatch.js';

/**
 * Every automatic or agent-requested staging goes through one function that
 * holds the Stripe key (staging asks Stripe whether each payee can be paid).
 * A trigger records a request at users/{uid}/payout_stage_requests/{id}; the
 * Firestore trigger below stages the batch and writes the outcome onto the
 * request. Nothing here moves money: every batch still needs the owner's
 * approval.
 */

export type StagingTrigger = 'mcp' | 'schedule' | 'statement';

export interface StagingRequest {
    artistId: string;
    payoutPeriod: string;
    trigger: StagingTrigger;
    actorUid: string;
    /** What caused the request (an event id, a schedule run, an MCP call); one request per source. */
    sourceId: string;
}

export const stagingRequestIdFor = (request: Pick<StagingRequest, 'artistId' | 'payoutPeriod' | 'trigger' | 'sourceId'>) =>
    `psr_${createHash('sha256').update([request.artistId, request.payoutPeriod, request.trigger, request.sourceId].join('\0')).digest('hex').slice(0, 40)}`;

const ALREADY_EXISTS = 6;

/** Records a staging request. A repeat for the same source records nothing new. */
export async function requestPayoutStaging(firestore: FirebaseFirestore.Firestore, request: StagingRequest, now: () => Date = () => new Date()): Promise<{ requestId: string; created: boolean }> {
    if (!PAYOUT_PERIOD_PATTERN.test(request.payoutPeriod)) throw new Error(`payoutPeriod must be in YYYY-MM format; received "${request.payoutPeriod}".`);
    const requestId = stagingRequestIdFor(request);
    try {
        await firestore.collection('users').doc(request.artistId).collection('payout_stage_requests').doc(requestId).create({
            ...request,
            status: 'queued',
            requestedAt: now().toISOString(),
        });
        return { requestId, created: true };
    } catch (error) {
        if ((error as { code?: unknown }).code === ALREADY_EXISTS) return { requestId, created: false };
        throw error;
    }
}

export type StagingRequestStatus = 'staged' | 'nothing_to_stage' | 'refused' | 'failed';

/** Stages the batch a request asks for and records how it ended on the request. */
export async function processStagingRequest(
    requestRef: FirebaseFirestore.DocumentReference,
    pathUid: string,
    data: FirebaseFirestore.DocumentData,
    deps: StageDeps = {},
): Promise<StagingRequestStatus> {
    const now = deps.now ?? (() => new Date());
    const finish = async (status: StagingRequestStatus, fields: Record<string, unknown>) => {
        await requestRef.update({ status, ...fields, completedAt: now().toISOString() });
        return status;
    };
    const trigger = data.trigger;
    // The owner comes from the document path, never from the document body.
    if (data.artistId !== pathUid || typeof data.payoutPeriod !== 'string' || !PAYOUT_PERIOD_PATTERN.test(data.payoutPeriod)
        || (trigger !== 'mcp' && trigger !== 'schedule' && trigger !== 'statement') || typeof data.actorUid !== 'string') {
        return finish('failed', { message: 'The staging request is malformed; nothing was staged.' });
    }
    try {
        const result = await stagePayoutBatch({ artistId: pathUid, payoutPeriod: data.payoutPeriod, actorUid: data.actorUid, trigger }, deps);
        return finish(result.outcome, {
            ...(result.data.payoutBatchId ? { payoutBatchId: result.data.payoutBatchId, batchStatus: result.data.status, revision: result.data.revision } : {}),
            warningCount: result.warnings.length,
        });
    } catch (error) {
        if (error instanceof StageRefusal) {
            return finish('refused', { refusalCode: error.code, message: error.message, retryable: error.retryable });
        }
        logger.error('[payoutStaging] staging failed', { uid: pathUid, payoutPeriod: data.payoutPeriod, error: error instanceof Error ? error.message : String(error) });
        return finish('failed', { message: error instanceof Error ? error.message.slice(0, 500) : 'Staging failed.' });
    }
}

export const onPayoutStageRequestCreated = onDocumentCreated(
    {
        document: 'users/{uid}/payout_stage_requests/{requestId}',
        secrets: [stripeSecretKey],
        timeoutSeconds: 300,
        memory: '512MiB',
    },
    async event => {
        const snapshot = event.data;
        if (!snapshot) return;
        await processStagingRequest(snapshot.ref, event.params.uid, snapshot.data(), { firestore: admin.firestore() });
    },
);
