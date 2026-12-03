import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The MCP tool authorizes the caller, checks the period and queues a staging
 * request; the staging function (which holds the Stripe key) does the rest.
 * Staging rules are tested in functions/finance/payouts/__tests__/.
 */
const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));
vi.mock('../../../functions/finance/payouts/stagingRequests.js', () => ({ requestPayoutStaging: requestMock }));
vi.mock('firebase-admin', () => ({ firestore: Object.assign(vi.fn(() => 'FIRESTORE'), { FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' } }) }));
vi.mock('../../../stripe/config.js', () => ({ stripe: {} }));

import { stageStripePayouts } from '../stageStripePayouts.js';
import { NOTHING_STAGED_WARNING, payoutBatchIdFor } from '../../../functions/finance/payouts/stagePayoutBatch.js';
import { McpContext } from '../../types.js';
import { textContent } from './mcpContent';

// `McpContext.user` is a full `DecodedIdToken`; the tool reads only uid/admin.
const context = (uid: string, isAdmin = false): McpContext => ({ user: { uid, admin: isAdmin } as never });
const run = async (args: Record<string, unknown>, ctx = context('user-1')) => JSON.parse(textContent(await stageStripePayouts.handler(args, ctx)));

describe('stageStripePayouts MCP tool', () => {
    beforeEach(() => { requestMock.mockReset().mockResolvedValue({ requestId: 'psr_1', created: true }); });

    it('queues staging for the caller and points at the request and the batch it will write', async () => {
        const result = await run({ artistId: 'user-1', payoutPeriod: '2026-03', idempotencyKey: 'key-0001' });

        expect(requestMock).toHaveBeenCalledWith('FIRESTORE', { artistId: 'user-1', payoutPeriod: '2026-03', trigger: 'mcp', actorUid: 'user-1', sourceId: 'mcp:user-1:key-0001' });
        expect(result).toMatchObject({ status: 'queued', resource: { type: 'payout_stage_request', id: 'psr_1' }, approval: { required: false }, idempotencyKey: 'key-0001' });
        expect(result.evidence).toEqual([
            { type: 'firestore_document', reference: 'users/user-1/payout_stage_requests/psr_1' },
            { type: 'firestore_document', reference: `payoutBatches/${payoutBatchIdFor('user-1', '2026-03')}` },
        ]);
        expect(result.data).toEqual({ artistId: 'user-1', payoutPeriod: '2026-03', requestId: 'psr_1', payoutBatchId: payoutBatchIdFor('user-1', '2026-03'), queued: true });
        expect(result.warnings.join(' ')).toContain('moves no money');
    });

    it('says so when the same request was already queued, and uses a fresh source without a key', async () => {
        requestMock.mockResolvedValue({ requestId: 'psr_1', created: false });
        const result = await run({ artistId: 'user-1', payoutPeriod: '2026-03' });
        expect(result.warnings[0]).toContain('already queued');
        expect(requestMock.mock.calls[0]![1].sourceId).toMatch(/^mcp:user-1:[0-9a-f-]{36}$/);
    });

    it('refuses another artist unless the caller is an admin', async () => {
        const denied = await run({ artistId: 'user-2', payoutPeriod: '2026-03' });
        expect(denied).toMatchObject({ status: 'failed', error: { code: 'FORBIDDEN' } });
        expect(requestMock).not.toHaveBeenCalled();

        await run({ artistId: 'user-2', payoutPeriod: '2026-03' }, context('admin-1', true));
        expect(requestMock).toHaveBeenCalledWith('FIRESTORE', expect.objectContaining({ artistId: 'user-2', actorUid: 'admin-1' }));
    });

    it.each([['2026-13'], ['2026-3'], ['March']])('rejects payout period %s before queuing anything', async (payoutPeriod) => {
        expect(await run({ artistId: 'user-1', payoutPeriod })).toMatchObject({ status: 'failed', error: { code: 'INVALID_ARGUMENT' } });
        expect(requestMock).not.toHaveBeenCalled();
    });

    it('rejects missing arguments and unsafe idempotency keys', async () => {
        expect(await run({ payoutPeriod: '2026-03' })).toMatchObject({ status: 'failed', error: { code: 'INVALID_ARGUMENT' } });
        expect(await run({ artistId: 'user-1', payoutPeriod: '2026-03', idempotencyKey: 'a/b' })).toMatchObject({ status: 'failed', error: { code: 'INVALID_ARGUMENT' } });
    });

    it('reports a failure to queue as retryable, with nothing staged', async () => {
        requestMock.mockRejectedValue(new Error('deadline exceeded'));
        const result = await run({ artistId: 'user-1', payoutPeriod: '2026-03' });
        expect(result).toMatchObject({ status: 'failed', error: { code: 'QUEUE_FAILED', retryable: true } });
        expect(result.warnings).toEqual([NOTHING_STAGED_WARNING]);
    });
});
