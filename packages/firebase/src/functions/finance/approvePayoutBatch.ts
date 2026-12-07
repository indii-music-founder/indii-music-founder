import { randomUUID } from 'node:crypto';

import { HttpsError, onCall } from 'firebase-functions/v2/https';

import { arcjetKey, stripeSecretKey } from '../../config/secrets';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { protectAuthenticatedApiRequest } from '../security/arcjet';
import { ApprovalRefusal, approvePayoutBatch as approveBatch, type ApprovalRefusalCode } from './payouts/approvePayoutBatch';
import * as admin from 'firebase-admin';
import { executePayoutBatch, type ExecutionResult } from './payouts/executePayoutBatch';
import { fundingCleared, fundingQuote, PayoutFundingRequired, type PayoutFunding } from './payouts/payoutFunding';

/**
 * The owner approves a staged payout batch (BOS plan §4.2 step 3). The owner
 * must present the batch's content hash, so approval applies only to the
 * figures they reviewed. Transfers (step 4) go out here only when nothing is
 * owed or the owner's funding payment is recorded; otherwise the response
 * carries what the owner must pay (fundPayoutBatch.ts). Calling again with the
 * same hash retries any payee not yet paid; a paid payee is never paid twice.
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
    /** What the batch's funding stands at; present when nothing was sent because payment is still due. */
    funding?: PayoutFunding;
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
    const batch = (await admin.firestore().collection('payoutBatches').doc(input.payoutBatchId).get()).data() || {};
    const fundingDue = () => ({
        payoutBatchId: input.payoutBatchId as string,
        status: String(batch.status),
        payees: [],
        approvedNow,
        funding: (batch.funding as PayoutFunding | undefined) ?? fundingQuote(batch.transfers ?? {}),
    });
    if (!fundingCleared(batch)) return fundingDue();
    try {
        return { ...await executePayoutBatch(input.payoutBatchId), approvedNow };
    } catch (error) {
        // Funding changed between the read above and execution's own check.
        if (error instanceof PayoutFundingRequired) return fundingDue();
        throw error;
    }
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
