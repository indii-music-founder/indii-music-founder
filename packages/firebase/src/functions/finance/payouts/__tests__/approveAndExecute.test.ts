import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({
    firestore: Object.assign(vi.fn(), { FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' } }),
}));
vi.mock('../../../../stripe/config.js', () => ({ stripe: {} }));

import { approvePayoutBatch, ApprovalRefusal, type PayeeTransfer } from '../approvePayoutBatch';
import { CLAIM_LEASE_MS, executePayoutBatch, type TransferApi, type TransferRequest } from '../executePayoutBatch';
import { carryIdFor, OWNER_BUCKET_ID, releaseBucketId } from '../payoutPlan';
import { payoutBatchIdFor, stagePayoutBatch } from '../stagePayoutBatch';
import { createFakeFirestore } from './fakeFirestore';
import { OWNER, seedEarning, seedPayees, seedScheduledRelease, type Fake } from './payoutFixtures';

let fake: Fake;
let clock: number;
const now = () => new Date(clock);
const verified = vi.fn(async (_id: string) => ({ verified: true as boolean, reason: undefined as string | undefined }));
const BATCH = payoutBatchIdFor(OWNER, '2026-03');

/** Stripe stand-in: records every create, and can be told how each call ends. */
function fakeStripe() {
    const created: TransferRequest[] = [];
    const existing: Array<{ id: string; group: string; metadata: Record<string, string> }> = [];
    const outcomes: Array<'ok' | 'refuse' | 'timeout' | 'timeout-after-create'> = [];
    const api: TransferApi = {
        create: vi.fn(async (request: TransferRequest) => {
            const outcome = outcomes.shift() ?? 'ok';
            if (outcome === 'refuse') throw Object.assign(new Error('Insufficient funds in Stripe account.'), { type: 'StripeInvalidRequestError' });
            if (outcome === 'timeout') throw Object.assign(new Error('Request timed out'), { type: 'StripeConnectionError' });
            created.push(request);
            const id = `tr_${created.length}`;
            existing.push({ id, group: request.transferGroup, metadata: request.metadata });
            if (outcome === 'timeout-after-create') throw Object.assign(new Error('socket hang up'), { type: 'StripeConnectionError' });
            return { id };
        }),
        findExisting: vi.fn(async (group: string, meta: { payoutBatchId: string; payeeUid: string; attempt: string }) => {
            const match = existing.find(transfer => transfer.group === group && transfer.metadata.payeeUid === meta.payeeUid && transfer.metadata.attempt === meta.attempt && transfer.metadata.payoutBatchId === meta.payoutBatchId);
            return match ? { id: match.id } : null;
        }),
    };
    return { api, created, outcomes };
}

async function stageMarch() {
    seedScheduledRelease(fake);
    seedEarning(fake, 'e1', 100_000_001, { isrc: 'USABC2600001', recouped: 10_000_000 });
    seedEarning(fake, 'e2', 2_000_000, { recouped: 0 });
    const staged = await stagePayoutBatch({ artistId: OWNER, payoutPeriod: '2026-03', actorUid: OWNER, trigger: 'mcp' }, { firestore: fake.firestore, verifyAccount: verified, now });
    expect(staged.data.status).toBe('staged_pending_approval');
    return staged.data.contentHash!;
}

const approve = (contentHash: string, ownerUid = OWNER) =>
    approvePayoutBatch({ ownerUid, payoutBatchId: BATCH, contentHash }, { firestore: fake.firestore, verifyAccount: verified, now });
const batch = () => fake.docs.get(`payoutBatches/${BATCH}`)!;
const transfers = () => batch().transfers as Record<string, PayeeTransfer>;
const eventIds = () => [...fake.docs.keys()].filter(key => key.startsWith(`users/${OWNER}/musicCatalogEvents/`)).map(key => key.split('/').pop());

beforeEach(() => {
    fake = createFakeFirestore();
    clock = Date.parse('2026-04-02T00:00:00.000Z');
    verified.mockReset().mockResolvedValue({ verified: true, reason: undefined });
    seedPayees(fake);
});

describe('approvePayoutBatch', () => {
    it('approves the exact figures reviewed, records the payees to pay in cents, and commits the carried remainder', async () => {
        const hash = await stageMarch();

        expect(await approve(hash)).toEqual({ payoutBatchId: BATCH, approvedNow: true, status: 'approved' });

        expect(batch()).toMatchObject({ status: 'approved', approvedContentHash: hash, approvedBy: OWNER });
        expect(batch().transfers).toEqual({
            [OWNER]: { payeeUid: OWNER, role: 'owner', stripeAccountId: 'acct_owner', amountMicros: 52_000_000, amountCents: 5200, state: 'pending', attempt: 1 },
            'u-ben': { payeeUid: 'u-ben', role: 'collaborator', stripeAccountId: 'acct_ben', amountMicros: 40_000_000, amountCents: 4000, state: 'pending', attempt: 1 },
        });
        expect(fake.docs.get(`users/${OWNER}/payout_carry/${carryIdFor(releaseBucketId('rel-1'), OWNER)}`)).toMatchObject({ amountMicros: 1, lastBatchId: BATCH });
        expect(fake.docs.get(`users/${OWNER}/payout_carry/${carryIdFor(OWNER_BUCKET_ID, OWNER)}`)).toMatchObject({ amountMicros: 0 });
        expect(eventIds()).toContain(`payout.batch_approved:${BATCH}`);
    });

    it('is idempotent for the approved hash and refuses any other', async () => {
        const hash = await stageMarch();
        await approve(hash);
        const commits = fake.commits.length;
        expect(await approve(hash)).toEqual({ payoutBatchId: BATCH, approvedNow: false, status: 'approved' });
        await expect(approve('f'.repeat(64))).rejects.toMatchObject({ code: 'BATCH_CHANGED' });
        expect(fake.commits.length).toBe(commits);
    });

    it('refuses figures the owner did not review, and changes nothing', async () => {
        await stageMarch();
        await expect(approve('f'.repeat(64))).rejects.toMatchObject({ code: 'BATCH_CHANGED' });
        expect(batch().status).toBe('staged_pending_approval');
    });

    it("treats someone else's batch as missing", async () => {
        const hash = await stageMarch();
        await expect(approve(hash, 'u-ben')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await expect(approve('not-a-hash')).rejects.toBeInstanceOf(ApprovalRefusal);
    });

    it('refuses a blocked batch', async () => {
        seedScheduledRelease(fake);
        seedEarning(fake, 'e1', 10_000_000, { isrc: 'USABC2600001', recouped: 0 });
        verified.mockResolvedValueOnce({ verified: true, reason: undefined }).mockResolvedValueOnce({ verified: false, reason: 'Stripe still needs details' });
        const staged = await stagePayoutBatch({ artistId: OWNER, payoutPeriod: '2026-03', actorUid: OWNER, trigger: 'mcp' }, { firestore: fake.firestore, verifyAccount: verified, now });
        await expect(approve(staged.data.contentHash!)).rejects.toMatchObject({ code: 'NOT_APPROVABLE' });
    });

    it('asks Stripe again and refuses if a payee can no longer be paid or changed accounts', async () => {
        const hash = await stageMarch();
        verified.mockResolvedValueOnce({ verified: true, reason: undefined }).mockResolvedValueOnce({ verified: false, reason: 'Stripe still needs details from this person (individual.ssn_last_4).' });
        await expect(approve(hash)).rejects.toMatchObject({ code: 'PAYEE_NOT_READY', message: expect.stringContaining('ssn_last_4') });

        fake.docs.set('users/u-ben', { stripeConnectAccountId: 'acct_other' });
        await expect(approve(hash)).rejects.toMatchObject({ code: 'PAYEE_NOT_READY' });
        expect(batch().status).toBe('staged_pending_approval');
    });

    it('refuses when carried balances changed after staging', async () => {
        const hash = await stageMarch();
        fake.docs.set(`users/${OWNER}/payout_carry/pc_late`, { bucketId: OWNER_BUCKET_ID, payeeUid: OWNER, amountMicros: 7 });
        await expect(approve(hash)).rejects.toMatchObject({ code: 'CARRY_CHANGED' });
    });

    it('refuses when another final batch already paid one of its earnings', async () => {
        const hash = await stageMarch();
        fake.docs.set('payoutBatches/pb_other', { artistId: OWNER, status: 'settled', revision: 1, earningsDocIds: ['e2'] });
        await expect(approve(hash)).rejects.toMatchObject({ code: 'EARNINGS_ALREADY_PAID' });
    });

    it('refuses a stored batch that no longer matches its own hash', async () => {
        const hash = await stageMarch();
        const tampered = batch();
        (tampered.recipients as Array<{ amountMicros: number }>)[1]!.amountMicros = 90_000_000;
        fake.docs.set(`payoutBatches/${BATCH}`, tampered);
        await expect(approve(hash)).rejects.toMatchObject({ code: 'BATCH_INTEGRITY' });
    });
});

describe('executePayoutBatch', () => {
    const execute = (api: TransferApi) => executePayoutBatch(BATCH, { firestore: fake.firestore, transfers: api, now });

    it('pays each payee once, owner first, and a second run pays nobody', async () => {
        await approve(await stageMarch());
        const stripe = fakeStripe();

        const result = await execute(stripe.api);

        expect(result.status).toBe('settled');
        expect(stripe.created.map(request => [request.destination, request.amountCents, request.idempotencyKey])).toEqual([
            ['acct_owner', 5200, `${BATCH}:${OWNER}:1`],
            ['acct_ben', 4000, `${BATCH}:u-ben:1`],
        ]);
        expect(stripe.created[0]).toMatchObject({ transferGroup: `payout_${BATCH}`, metadata: { payoutBatchId: BATCH, payeeUid: OWNER, attempt: '1', payoutPeriod: '2026-03' } });
        expect(transfers()['u-ben']).toMatchObject({ state: 'settled', transferId: 'tr_2' });
        expect(eventIds()).toEqual(expect.arrayContaining([`payout.transfer_settled:${BATCH}:${OWNER}:1`, `payout.transfer_settled:${BATCH}:u-ben:1`]));

        const again = await execute(stripe.api);
        expect(again.payees.map(payee => payee.state)).toEqual(['settled', 'settled']);
        expect(stripe.api.create).toHaveBeenCalledTimes(2);
    });

    it('marks a refused transfer failed, settles the rest, and retries it under a new key', async () => {
        await approve(await stageMarch());
        const stripe = fakeStripe();
        stripe.outcomes.push('ok', 'refuse');

        const first = await execute(stripe.api);

        expect(first.status).toBe('partially_settled');
        expect(first.payees[1]).toMatchObject({ payeeUid: 'u-ben', state: 'failed', error: 'Insufficient funds in Stripe account.' });
        expect(eventIds()).toContain(`payout.transfer_failed:${BATCH}:u-ben:1`);

        const second = await execute(stripe.api);
        expect(second.status).toBe('settled');
        expect(stripe.created.map(request => request.idempotencyKey)).toEqual([`${BATCH}:${OWNER}:1`, `${BATCH}:u-ben:2`]);
    });

    it('after an unknown outcome, waits out the claim, then finds the transfer instead of sending another', async () => {
        await approve(await stageMarch());
        const stripe = fakeStripe();
        stripe.outcomes.push('ok', 'timeout-after-create');

        const first = await execute(stripe.api);
        expect(first.status).toBe('partially_settled');
        expect(transfers()['u-ben']).toMatchObject({ state: 'in_flight', attempt: 1, lastError: 'socket hang up' });
        expect(eventIds().some(id => id?.startsWith('payout.transfer_failed'))).toBe(false);

        const busy = await execute(stripe.api);
        expect(busy.payees[1]!.state).toBe('busy');
        expect(stripe.api.findExisting).not.toHaveBeenCalled();

        clock += CLAIM_LEASE_MS + 1;
        const recovered = await execute(stripe.api);
        expect(recovered.status).toBe('settled');
        expect(transfers()['u-ben']).toMatchObject({ state: 'settled', transferId: 'tr_2' });
        expect(stripe.api.create).toHaveBeenCalledTimes(2);
    });

    it('after an unknown outcome where nothing was created, sends again under the same key', async () => {
        await approve(await stageMarch());
        const stripe = fakeStripe();
        stripe.outcomes.push('ok', 'timeout');
        await execute(stripe.api);
        clock += CLAIM_LEASE_MS + 1;

        await execute(stripe.api);

        expect(stripe.api.findExisting).toHaveBeenCalledTimes(1);
        expect(stripe.created.map(request => request.idempotencyKey)).toEqual([`${BATCH}:${OWNER}:1`, `${BATCH}:u-ben:1`]);
        expect(batch().status).toBe('settled');
    });

    it('sends nothing for a batch that is not approved', async () => {
        await stageMarch();
        const stripe = fakeStripe();
        await expect(execute(stripe.api)).rejects.toThrow('not approved');
        expect(stripe.api.create).not.toHaveBeenCalled();
    });
});
