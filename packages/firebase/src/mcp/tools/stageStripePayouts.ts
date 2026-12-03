import { randomUUID } from 'node:crypto';
import * as admin from 'firebase-admin';
import { failedOperationResult, operationResult, optionalIdempotencyKey, requireString, toolResponse } from '../helpers.js';
import { IndiiMcpTool } from '../types.js';
import { NOTHING_STAGED_WARNING, PAYOUT_PERIOD_PATTERN, payoutBatchIdFor } from '../../functions/finance/payouts/stagePayoutBatch.js';
import { requestPayoutStaging } from '../../functions/finance/payouts/stagingRequests.js';

/**
 * MCP entry to payout staging. Staging asks Stripe whether each payee can be
 * paid, and only the staging-request function holds the Stripe key
 * (ISSUE-1763), so this records a staging request and returns at once. The
 * batch then appears in Finance for the owner to review and approve. Every
 * staging rule lives in functions/finance/payouts/. Never moves money.
 */

const TOOL_NAME = 'stage_stripe_payouts';

export const stageStripePayouts: IndiiMcpTool = {
    name: TOOL_NAME,
    description:
        'Queues staging of a royalty payout batch from real Firestore earnings, locked split receipts and payout schedules, for the owner to review and approve in Finance. Never moves money — creates no Stripe transfer or payout.',
    inputSchema: {
        type: 'object',
        properties: {
            artistId: { type: 'string', description: 'Must equal the authenticated caller uid (admins may act on behalf of an artist).' },
            payoutPeriod: { type: 'string', description: 'Payout period in YYYY-MM format.' },
            idempotencyKey: { type: 'string', description: 'Optional. Repeating a call with the same key queues nothing new.' },
        },
        required: ['artistId', 'payoutPeriod'],
    },
    handler: async (args, context) => {
        const actorUid = context.user.uid;
        const fail = (code: string, message: string, retryable: boolean, warnings?: string[]) => toolResponse(failedOperationResult({
            tool: TOOL_NAME,
            actorUid,
            resourceType: 'payout_stage_request',
            resourceId: 'none',
            code,
            message,
            retryable,
            ...(warnings ? { warnings } : {}),
        }));

        let artistId: string;
        let payoutPeriod: string;
        let idempotencyKey: string | undefined;
        try {
            artistId = requireString(args, 'artistId', 200);
            payoutPeriod = requireString(args, 'payoutPeriod', 16);
            idempotencyKey = optionalIdempotencyKey(args);
        } catch (error) {
            return fail('INVALID_ARGUMENT', error instanceof Error ? error.message : 'Invalid arguments.', false);
        }

        // The artistId argument IS the payout target. It must be the
        // authenticated caller (or the caller must be an admin).
        if (artistId !== actorUid && context.user.admin !== true) {
            return fail('FORBIDDEN', `Forbidden: caller ${actorUid} cannot stage payouts for artist ${artistId}.`, false);
        }
        if (!PAYOUT_PERIOD_PATTERN.test(payoutPeriod)) {
            return fail('INVALID_ARGUMENT', `payoutPeriod must be in YYYY-MM format; received "${payoutPeriod}".`, false);
        }

        try {
            const { requestId, created } = await requestPayoutStaging(admin.firestore(), {
                artistId,
                payoutPeriod,
                trigger: 'mcp',
                actorUid,
                sourceId: `mcp:${actorUid}:${idempotencyKey ?? randomUUID()}`,
            });
            const payoutBatchId = payoutBatchIdFor(artistId, payoutPeriod);
            return toolResponse(operationResult({
                tool: TOOL_NAME,
                actorUid,
                status: 'queued',
                resourceType: 'payout_stage_request',
                resourceId: requestId,
                ...(idempotencyKey ? { idempotencyKey } : {}),
                warnings: [
                    created ? 'Staging was queued; it usually finishes within a minute.' : 'This staging request was already queued; nothing new was queued.',
                    'Queuing moves no money. The owner reviews the batch in Finance and must approve it before anyone is paid.',
                ],
                evidence: [
                    { type: 'firestore_document', reference: `users/${artistId}/payout_stage_requests/${requestId}` } as never,
                    { type: 'firestore_document', reference: `payoutBatches/${payoutBatchId}` } as never,
                ],
                data: { artistId, payoutPeriod, requestId, payoutBatchId, queued: created },
            }));
        } catch (error) {
            return fail('QUEUE_FAILED', error instanceof Error ? error.message : 'Could not queue payout staging.', true, [NOTHING_STAGED_WARNING]);
        }
    },
};
