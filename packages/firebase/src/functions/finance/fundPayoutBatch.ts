import { randomUUID } from 'node:crypto';

import { logger } from 'firebase-functions/v2';
import { onDocumentUpdated } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall } from 'firebase-functions/v2/https';

import { arcjetKey, stripeSecretKey } from '../../config/secrets';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { assertAllowedStripeRedirectUrl } from '../../stripe/redirectAllowlist';
import { protectAuthenticatedApiRequest } from '../security/arcjet';
import { executePayoutBatch } from './payouts/executePayoutBatch';
import {
    createPayoutFundingCheckout as openFundingCheckout,
    FundingRefusal,
    type FundingCheckoutOutcome,
    type FundingDeps,
    type FundingRefusalCode,
    type PayoutFunding,
} from './payouts/payoutFunding';

/**
 * The owner pays for an approved payout batch by card (Stripe Checkout), and
 * the transfers go out once the payment is recorded (BOS plan §4.2, gap 5).
 * The Stripe webhook records the payment (recordPayoutBatchFunding); the
 * trigger below then sends the transfers.
 */

const REFUSAL_TO_HTTPS: Record<FundingRefusalCode, ConstructorParameters<typeof HttpsError>[0]> = {
    INVALID_ARGUMENT: 'invalid-argument',
    NOT_FOUND: 'not-found',
    NOT_APPROVED: 'failed-precondition',
    NOTHING_TO_FUND: 'failed-precondition',
    ALREADY_FUNDED: 'already-exists',
    TOO_LARGE: 'failed-precondition',
    FUNDING_MISMATCH: 'failed-precondition',
};

export async function processCreatePayoutFundingCheckout(ownerUid: string, rawInput: unknown, deps: FundingDeps = {}): Promise<FundingCheckoutOutcome> {
    const input = (rawInput ?? {}) as { payoutBatchId?: unknown; successUrl?: unknown; cancelUrl?: unknown };
    if (typeof input.payoutBatchId !== 'string') throw new HttpsError('invalid-argument', 'payoutBatchId is required.');
    const successUrl = assertAllowedStripeRedirectUrl(input.successUrl, 'successUrl');
    const cancelUrl = assertAllowedStripeRedirectUrl(input.cancelUrl, 'cancelUrl');
    try {
        return await openFundingCheckout({ ownerUid, payoutBatchId: input.payoutBatchId, successUrl, cancelUrl }, deps);
    } catch (error) {
        if (error instanceof FundingRefusal) throw new HttpsError(REFUSAL_TO_HTTPS[error.code], error.message, { code: error.code });
        throw error;
    }
}

export const createPayoutFundingCheckout = onCall(
    {
        enforceAppCheck: false,
        timeoutSeconds: 60,
        memory: '512MiB',
        secrets: [stripeSecretKey, arcjetKey],
    },
    async request => {
        validateAppCheckV2(request);
        if (!request.auth || !request.auth.uid) {
            throw new HttpsError('unauthenticated', 'Sign in to pay for a payout.');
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
                operationId: `create-payout-funding-checkout:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        return processCreatePayoutFundingCheckout(request.auth.uid, request.data);
    }
);

/** True when this update is the one that recorded the funding payment. */
export const becameFunded = (before: FirebaseFirestore.DocumentData | undefined, after: FirebaseFirestore.DocumentData | undefined) =>
    (before?.funding as PayoutFunding | undefined)?.state !== 'funded' && (after?.funding as PayoutFunding | undefined)?.state === 'funded';

/**
 * Sends a batch's transfers once its funding is recorded. A failure here
 * leaves every unpaid payee retryable: the owner's "Send unpaid payments"
 * calls approval again, which resumes execution.
 */
export const onPayoutBatchFunded = onDocumentUpdated(
    {
        document: 'payoutBatches/{batchId}',
        timeoutSeconds: 300,
        memory: '512MiB',
        secrets: [stripeSecretKey],
    },
    async event => {
        if (!becameFunded(event.data?.before.data(), event.data?.after.data())) return;
        const payoutBatchId = event.params.batchId;
        try {
            const result = await executePayoutBatch(payoutBatchId);
            logger.info('[onPayoutBatchFunded] Transfers sent after funding.', { payoutBatchId, status: result.status, payees: result.payees.map(payee => payee.state) });
        } catch (error) {
            logger.error('[onPayoutBatchFunded] Sending transfers after funding failed; the owner can resume from the payout screen.', {
                payoutBatchId,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }
);
