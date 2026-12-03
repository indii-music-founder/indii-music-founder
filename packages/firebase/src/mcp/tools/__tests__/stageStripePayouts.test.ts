import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The MCP tool is a thin wrapper: it authorizes the caller, checks the period
 * and maps the result. The staging rules themselves are tested against an
 * in-memory Firestore in functions/finance/payouts/__tests__/.
 */
const { stageMock } = vi.hoisted(() => ({ stageMock: vi.fn() }));
vi.mock('../../../functions/finance/payouts/stagePayoutBatch.js', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../../../functions/finance/payouts/stagePayoutBatch.js')>()),
    stagePayoutBatch: stageMock,
}));
vi.mock('firebase-admin', () => ({ firestore: Object.assign(vi.fn(), { FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' } }) }));
vi.mock('../../../stripe/config.js', () => ({ stripe: {} }));

import { stageStripePayouts } from '../stageStripePayouts.js';
import { NOTHING_STAGED_WARNING, StageRefusal } from '../../../functions/finance/payouts/stagePayoutBatch.js';
import { McpContext } from '../../types.js';
import { textContent } from './mcpContent';

// `McpContext.user` is a full `DecodedIdToken`; the tool reads only uid/admin.
const context = (uid: string, isAdmin = false): McpContext => ({ user: { uid, admin: isAdmin } as never });
const run = async (args: Record<string, unknown>, ctx = context('user-1')) => JSON.parse(textContent(await stageStripePayouts.handler(args, ctx)));

const baseData = {
    artistId: 'user-1', payoutPeriod: '2026-03', stagedNetMicros: 0, carriedForwardMicros: 0, earningsCount: 0, earningsNetMicros: 0,
    heldNetMicros: 0, heldEarnings: [], recoupmentAppliedMicros: 0, recipients: [], legs: [],
};

describe('stageStripePayouts MCP tool', () => {
    beforeEach(() => { stageMock.mockReset(); });

    it('stages for the caller with the mcp trigger and asks for approval', async () => {
        stageMock.mockResolvedValue({ outcome: 'staged', warnings: ['w'], data: { ...baseData, payoutBatchId: 'pb_1', status: 'staged_pending_approval', stagedNetMicros: 5 } });

        const result = await run({ artistId: 'user-1', payoutPeriod: '2026-03' });

        expect(stageMock).toHaveBeenCalledWith({ artistId: 'user-1', payoutPeriod: '2026-03', actorUid: 'user-1', trigger: 'mcp' });
        expect(result).toMatchObject({ status: 'succeeded', resource: { type: 'payout_batch', id: 'pb_1' }, approval: { required: true, state: 'pending' }, warnings: ['w'] });
        expect(result.evidence).toEqual([{ type: 'firestore_document', reference: 'payoutBatches/pb_1' }]);
        expect(result.data.stagedNetMicros).toBe(5);
    });

    it('needs no approval when everything carried forward, or when there was nothing to stage', async () => {
        stageMock.mockResolvedValueOnce({ outcome: 'staged', warnings: [], data: { ...baseData, payoutBatchId: 'pb_1', status: 'carried_forward' } });
        expect((await run({ artistId: 'user-1', payoutPeriod: '2026-03' })).approval).toEqual({ required: false, state: 'not_required' });

        stageMock.mockResolvedValueOnce({ outcome: 'nothing_to_stage', warnings: ['none'], data: baseData });
        const empty = await run({ artistId: 'user-1', payoutPeriod: '2026-03' });
        expect(empty).toMatchObject({ status: 'succeeded', resource: { id: 'none' }, approval: { required: false } });
        expect(empty.evidence).toEqual([]);
    });

    it('refuses another artist unless the caller is an admin', async () => {
        const denied = await run({ artistId: 'user-2', payoutPeriod: '2026-03' });
        expect(denied).toMatchObject({ status: 'failed', error: { code: 'FORBIDDEN' } });
        expect(stageMock).not.toHaveBeenCalled();

        stageMock.mockResolvedValue({ outcome: 'nothing_to_stage', warnings: [], data: { ...baseData, artistId: 'user-2' } });
        await run({ artistId: 'user-2', payoutPeriod: '2026-03' }, context('admin-1', true));
        expect(stageMock).toHaveBeenCalledWith(expect.objectContaining({ artistId: 'user-2', actorUid: 'admin-1' }));
    });

    it.each([['2026-13'], ['2026-3'], ['March']])('rejects payout period %s before reading anything', async (payoutPeriod) => {
        expect(await run({ artistId: 'user-1', payoutPeriod })).toMatchObject({ status: 'failed', error: { code: 'INVALID_ARGUMENT' } });
        expect(stageMock).not.toHaveBeenCalled();
    });

    it('rejects missing arguments', async () => {
        expect(await run({ payoutPeriod: '2026-03' })).toMatchObject({ status: 'failed', error: { code: 'INVALID_ARGUMENT' } });
    });

    it('passes a staging refusal through with its code and says no money moved', async () => {
        stageMock.mockRejectedValue(new StageRefusal('STAGING_RACE', 'changed underneath', true));
        const result = await run({ artistId: 'user-1', payoutPeriod: '2026-03' });
        expect(result).toMatchObject({ status: 'failed', error: { code: 'STAGING_RACE', message: 'changed underneath', retryable: true } });
        expect(result.warnings).toEqual([NOTHING_STAGED_WARNING]);
    });

    it('reports any other failure as a retryable ledger read failure', async () => {
        stageMock.mockRejectedValue(new Error('deadline exceeded'));
        expect(await run({ artistId: 'user-1', payoutPeriod: '2026-03' })).toMatchObject({ status: 'failed', error: { code: 'LEDGER_READ_FAILED', retryable: true } });
    });
});
