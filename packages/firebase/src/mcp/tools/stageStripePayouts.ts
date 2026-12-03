import { failedOperationResult, operationResult, requireString, toolResponse } from '../helpers.js';
import { IndiiMcpTool } from '../types.js';
import {
    NOTHING_STAGED_WARNING,
    PAYOUT_PERIOD_PATTERN,
    StageRefusal,
    stagePayoutBatch,
} from '../../functions/finance/payouts/stagePayoutBatch.js';

/**
 * MCP entry to payout staging. Every rule lives in
 * functions/finance/payouts/stagePayoutBatch.ts (shared with the scheduled and
 * statement-driven triggers); this only authorizes the caller and maps the
 * result. Never moves money.
 */

const TOOL_NAME = 'stage_stripe_payouts';
const RESOURCE_TYPE = 'payout_batch';

export const stageStripePayouts: IndiiMcpTool = {
    name: TOOL_NAME,
    description:
        'Stages a royalty payout batch from real Firestore earnings, locked split receipts and payout schedules for the owner to approve. Never moves money — creates no Stripe transfer or payout.',
    inputSchema: {
        type: 'object',
        properties: {
            artistId: { type: 'string', description: 'Must equal the authenticated caller uid (admins may act on behalf of an artist).' },
            payoutPeriod: { type: 'string', description: 'Payout period in YYYY-MM format.' },
        },
        required: ['artistId', 'payoutPeriod'],
    },
    handler: async (args, context) => {
        const actorUid = context.user.uid;
        const fail = (code: string, message: string, retryable: boolean, warnings?: string[]) => toolResponse(failedOperationResult({
            tool: TOOL_NAME,
            actorUid,
            resourceType: RESOURCE_TYPE,
            resourceId: 'none',
            code,
            message,
            retryable,
            ...(warnings ? { warnings } : {}),
        }));

        let artistId: string;
        let payoutPeriod: string;
        try {
            artistId = requireString(args, 'artistId', 200);
            payoutPeriod = requireString(args, 'payoutPeriod', 16);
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
            const result = await stagePayoutBatch({ artistId, payoutPeriod, actorUid, trigger: 'mcp' });
            const staged = result.outcome === 'staged';
            return toolResponse(operationResult({
                tool: TOOL_NAME,
                actorUid,
                status: 'succeeded',
                resourceType: RESOURCE_TYPE,
                resourceId: result.data.payoutBatchId ?? 'none',
                ...(staged && result.data.status !== 'carried_forward' ? { approvalRequired: true } : {}),
                warnings: result.warnings,
                ...(staged ? { evidence: [{ type: 'firestore_document', reference: `payoutBatches/${result.data.payoutBatchId}` } as never] } : {}),
                data: { ...result.data },
            }));
        } catch (error) {
            if (error instanceof StageRefusal) return fail(error.code, error.message, error.retryable, [NOTHING_STAGED_WARNING]);
            return fail('LEDGER_READ_FAILED', error instanceof Error ? error.message : 'Payout staging failed reading Firestore ledgers.', true, [NOTHING_STAGED_WARNING]);
        }
    },
};
