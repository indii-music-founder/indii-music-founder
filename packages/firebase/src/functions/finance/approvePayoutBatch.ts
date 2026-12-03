import { randomUUID } from 'node:crypto';

import { HttpsError, onCall } from 'firebase-functions/v2/https';

import { arcjetKey, stripeSecretKey } from '../../config/secrets';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { protectAuthenticatedApiRequest } from '../security/arcjet';
import { ApprovalRefusal, approvePayoutBatch as approveBatch, type ApprovalRefusalCode } from './payouts/approvePayoutBatch';
import { executePayoutBatch, type ExecutionResult } from './payouts/executePayoutBatch';

/**
 * The owner approves a staged payout batch and its transfers are sent
 * (BOS plan §4.2 steps 3 and 4). The owner must present the batch's content
 * hash, so approval applies only to the figures they reviewed. Calling again
 * with the same hash retries any payee not yet paid; a paid payee is never
 * paid twice.
 */

const REFUSAL_TO_HTTPS: Record<ApprovalRefusalCode, ConstructorParameters<typeof HttpsError>[0]> = {
    INVALID_ARGUMENT: 'invalid-argument',
    NOT_FOUND: 'not-found',
    NOT_APPROVABLE: 'failed-precondition',
    BATCH_CHANGED: 'aborted',
    BATCH_INTEGRITY: 'failed-precondition',
    CARRY_CHANGED: 'aborted',
    EARNINGS_ALREADY_PAID: 'failed-precondition',
    PAYEE_NOT_READY: 'failed-precondition',
    BATCH_TOO_LARGE: 'failed-precondition',
};

export interface ApprovePayoutBatchResponse extends ExecutionResult {
    approvedNow: boolean;
}

export async function processApprovePayoutBatch(ownerUid: string, rawInput: unknown): Promise<ApprovePayoutBatchResponse> {
    const input = (rawInput ?? {}) as { payoutBatchId?: unknown; contentHash?: unknown };
    if (typeof input.payoutBatchId !== 'string' || typeof input.contentHash !== 'string') {
        throw new HttpsError('invalid-argument', 'payoutBatchId and contentHash are required.');
    }
    let approvedNow: boolean;
    try {
        ({ approvedNow } = await approveBatch({ ownerUid, payoutBatchId: input.payoutBatchId, contentHash: input.contentHash }));
    } catch (error) {
        if (error instanceof ApprovalRefusal) throw new HttpsError(REFUSAL_TO_HTTPS[error.code], error.message, { code: error.code });
        throw error;
    }
    const execution = await executePayoutBatch(input.payoutBatchId);
    return { ...execution, approvedNow };
}

export const approvePayoutBatch = onCall(
    {
        enforceAppCheck: false,
        timeoutSeconds: 300,
        memory: '512MiB',
        concurrency: 1,
        secrets: [stripeSecretKey, arcjetKey],
    },
    async request => {
        validateAppCheckV2(request);
        if (!request.auth || !request.auth.uid) {
            throw new HttpsError('unauthenticated', 'Sign in to approve payouts.');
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
                operationId: `approve-payout-batch:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        return processApprovePayoutBatch(request.auth.uid, request.data);
    }
);
