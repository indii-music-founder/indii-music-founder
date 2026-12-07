import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({
    firestore: Object.assign(vi.fn(), {
        FieldValue: {
            serverTimestamp: () => 'SERVER_TIMESTAMP',
            arrayUnion: (...values: unknown[]) => ({ arrayUnion: values }),
        },
    }),
}));
vi.mock('firebase-functions/v2', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../../../../stripe/config.js', () => ({ stripe: {} }));

import { approvePayoutBatch } from '../approvePayoutBatch';
import {
    cardProcessingCents,
    createPayoutFundingCheckout,
    fundingCleared,
    fundingQuote,
    PAYOUT_FUNDING_CHECKOUT_TYPE,
    recordPayoutBatchFunding,
    type CheckoutApi,
    type CheckoutSessionView,
    type PayoutFunding,
} from '../payoutFunding';
import { payoutBatchIdFor, stagePayoutBatch } from '../stagePayoutBatch';
import { createFakeFirestore } from './fakeFirestore';
import { OWNER, seedEarning, seedPayees, seedScheduledRelease, type Fake } from './payoutFixtures';

let fake: Fake;
const now = () => new Date('2026-04-02T00:00:00.000Z');
const verified = vi.fn(async (_id: string) => ({ verified: true as boolean, reason: undefined as string | undefined }));
const BATCH = payoutBatchIdFor(OWNER, '2026-03');
const URLS = { successUrl: 'https://app.indii.music/finance?payout_funding=paid', cancelUrl: 'https://app.indii.music/finance?payout_funding=cancelled' };

/** Stripe Checkout stand-in: sessions by id; `pay` completes one as Stripe would. */
function fakeCheckout() {
    const sessions = new Map<string, CheckoutSessionView>();
    const requests: Array<Parameters<CheckoutApi['create']>[0]> = [];
    const api: CheckoutApi = {
        create: vi.fn(async request => {
            requests.push(request);
            const id = `cs_${requests.length}`;
            const session: CheckoutSessionView = {
                id, url: `https://checkout.stripe.com/c/pay/${id}`, status: 'open', paymentStatus: 'unpaid',
                amountTotal: request.owedCents + request.feeCents, currency: 'usd', paymentIntentId: null,
                metadata: { type: PAYOUT_FUNDING_CHECKOUT_TYPE, payoutBatchId: request.payoutBatchId, ownerUid: request.ownerUid, payoutPeriod: request.payoutPeriod },
            };
            sessions.set(id, session);
            return { ...session };
        }),
        retrieve: vi.fn(async id => ({ ...sessions.get(id)! })),
        chargeOf: vi.fn(async (paymentIntentId: string) => paymentIntentId.replace('pi_', 'ch_')),
    };
    const pay = (id: string, change: Partial<CheckoutSessionView> = {}) => {
        sessions.set(id, { ...sessions.get(id)!, status: 'complete', paymentStatus: 'paid', paymentIntentId: `pi_${id}`, ...change });
    };
    const expire = (id: string) => sessions.set(id, { ...sessions.get(id)!, status: 'expired', url: null });
    return { api, requests, pay, expire, sessions };
}

let checkout: ReturnType<typeof fakeCheckout>;
const deps = () => ({ firestore: fake.firestore, checkout: checkout.api, now });
const open = (ownerUid = OWNER) => createPayoutFundingCheckout({ ownerUid, payoutBatchId: BATCH, ...URLS }, deps());
const record = (sessionId: string) => recordPayoutBatchFunding(sessionId, deps());
const funding = () => fake.docs.get(`payoutBatches/${BATCH}`)!.funding as PayoutFunding;

async function approveMarch() {
    seedScheduledRelease(fake);
    seedEarning(fake, 'e1', 100_000_001, { isrc: 'USABC2600001', recouped: 10_000_000 });
    seedEarning(fake, 'e2', 2_000_000, { recouped: 0 });
    const staged = await stagePayoutBatch({ artistId: OWNER, payoutPeriod: '2026-03', actorUid: OWNER, trigger: 'mcp' }, { firestore: fake.firestore, verifyAccount: verified, now });
    await approvePayoutBatch({ ownerUid: OWNER, payoutBatchId: BATCH, contentHash: staged.data.contentHash! }, { firestore: fake.firestore, verifyAccount: verified, now });
}

beforeEach(() => {
    fake = createFakeFirestore();
    checkout = fakeCheckout();
    verified.mockReset().mockResolvedValue({ verified: true, reason: undefined });
    seedPayees(fake);
});

describe('card processing', () => {
    it('charges the least that still leaves the full amount after 2.9% + 30¢', () => {
        for (const owed of [1, 99, 4000, 123_457, 50_000_000]) {
            const fee = cardProcessingCents(owed);
            const charge = owed + fee;
            const stripeFee = Math.round(charge * 0.029) + 30;
            expect(charge - stripeFee).toBeGreaterThanOrEqual(owed);
            const smaller = charge - 1;
            expect(smaller - (smaller * 0.029 + 30)).toBeLessThan(owed);
        }
        expect(cardProcessingCents(4000)).toBe(151);
        expect(cardProcessingCents(0)).toBe(0);
    });

    it('quotes only what collaborators are owed and not yet paid', () => {
        const base = { role: 'collaborator' as const, stripeAccountId: 'acct_x', amountMicros: 0, attempt: 1 };
        expect(fundingQuote({
            owner: { ...base, payeeUid: 'owner', role: 'owner', stripeAccountId: null, amountCents: 9000, state: 'kept' },
            a: { ...base, payeeUid: 'a', amountCents: 4000, state: 'pending' },
            b: { ...base, payeeUid: 'b', amountCents: 500, state: 'settled' },
        })).toEqual({ state: 'unfunded', owedCents: 4000, feeCents: 151, totalCents: 4151, attempt: 1 });
        expect(fundingQuote({ owner: { ...base, payeeUid: 'owner', role: 'owner', stripeAccountId: null, amountCents: 9000, state: 'kept' } }).state).toBe('not_needed');
    });
});

describe('createPayoutFundingCheckout', () => {
    it('opens a Checkout for the collaborators plus card processing, and reuses it while it is open', async () => {
        await approveMarch();

        const first = await open();

        expect(first).toMatchObject({ kind: 'checkout', url: 'https://checkout.stripe.com/c/pay/cs_1', sessionId: 'cs_1' });
        expect(checkout.requests).toEqual([expect.objectContaining({
            payoutBatchId: BATCH, ownerUid: OWNER, payoutPeriod: '2026-03', transferGroup: `payout_${BATCH}`,
            owedCents: 4000, feeCents: 151, ...URLS, idempotencyKey: `${BATCH}:funding:1`,
        })]);
        expect(funding()).toEqual({ state: 'checkout_open', owedCents: 4000, feeCents: 151, totalCents: 4151, attempt: 1, checkoutSessionId: 'cs_1' });

        expect(await open()).toMatchObject({ kind: 'checkout', sessionId: 'cs_1' });
        expect(checkout.api.create).toHaveBeenCalledTimes(1);
    });

    it('opens a fresh session under a new key after the last one expired', async () => {
        await approveMarch();
        await open();
        checkout.expire('cs_1');

        expect(await open()).toMatchObject({ kind: 'checkout', sessionId: 'cs_2' });
        expect(checkout.requests[1]!.idempotencyKey).toBe(`${BATCH}:funding:2`);
        expect(funding()).toMatchObject({ attempt: 2, checkoutSessionId: 'cs_2' });
    });

    it('says the payment is processing when Stripe completed it before the webhook arrived', async () => {
        await approveMarch();
        await open();
        checkout.pay('cs_1');
        expect(await open()).toMatchObject({ kind: 'processing' });
        expect(checkout.api.create).toHaveBeenCalledTimes(1);
    });

    it("refuses someone else's batch, an unapproved batch, and a funded one", async () => {
        await expect(open()).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await approveMarch();
        await expect(open('u-ben')).rejects.toMatchObject({ code: 'NOT_FOUND' });
        await expect(createPayoutFundingCheckout({ ownerUid: OWNER, payoutBatchId: 'pb_nope', ...URLS }, deps())).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
        await open();
        checkout.pay('cs_1');
        await record('cs_1');
        await expect(open()).rejects.toMatchObject({ code: 'ALREADY_FUNDED' });
    });

    it('refuses a batch with nothing to pay by card', async () => {
        seedEarning(fake, 'e2', 2_000_000, { recouped: 0 });
        const staged = await stagePayoutBatch({ artistId: OWNER, payoutPeriod: '2026-03', actorUid: OWNER, trigger: 'mcp' }, { firestore: fake.firestore, verifyAccount: verified, now });
        await approvePayoutBatch({ ownerUid: OWNER, payoutBatchId: BATCH, contentHash: staged.data.contentHash! }, { firestore: fake.firestore, verifyAccount: verified, now });
        await expect(open()).rejects.toMatchObject({ code: 'NOTHING_TO_FUND' });
    });
});

describe('recordPayoutBatchFunding', () => {
    it('records the payment and its charge, once', async () => {
        await approveMarch();
        await open();
        expect(fundingCleared(fake.docs.get(`payoutBatches/${BATCH}`)!)).toBe(false);
        checkout.pay('cs_1');

        expect(await record('cs_1')).toBe('funded');
        expect(funding()).toMatchObject({ state: 'funded', paymentIntentId: 'pi_cs_1', chargeId: 'ch_cs_1', fundedAt: '2026-04-02T00:00:00.000Z' });
        expect(fundingCleared(fake.docs.get(`payoutBatches/${BATCH}`)!)).toBe(true);

        expect(await record('cs_1')).toBe('already_funded');
    });

    it('records nothing for an unpaid session or one that is not a payout funding', async () => {
        await approveMarch();
        await open();
        expect(await record('cs_1')).toBe('not_paid');
        checkout.pay('cs_1', { metadata: { type: 'marketplace_purchase' } });
        expect(await record('cs_1')).toBe('ignored');
        expect(funding().state).toBe('checkout_open');
    });

    it('marks a payment that does not match the batch as a mismatch and sends nothing', async () => {
        await approveMarch();
        await open();
        checkout.pay('cs_1', { amountTotal: 100 });

        expect(await record('cs_1')).toBe('mismatch');
        expect(funding()).toMatchObject({ state: 'mismatch', lastError: expect.stringContaining('not the 4151 usd') });
        expect(fundingCleared(fake.docs.get(`payoutBatches/${BATCH}`)!)).toBe(false);
        await expect(open()).rejects.toMatchObject({ code: 'FUNDING_MISMATCH' });
    });

    it('refuses a payment from someone other than the owner', async () => {
        await approveMarch();
        await open();
        checkout.pay('cs_1', { metadata: { type: PAYOUT_FUNDING_CHECKOUT_TYPE, payoutBatchId: BATCH, ownerUid: 'u-ben', payoutPeriod: '2026-03' } });
        expect(await record('cs_1')).toBe('mismatch');
        expect(funding().lastError).toBe('the payer is not the batch owner');
    });

    it('flags a second paid session for an already funded batch for a refund by hand', async () => {
        await approveMarch();
        await open();
        checkout.pay('cs_1');
        await record('cs_1');
        // A session this batch never stored, paid anyway.
        const stray = await checkout.api.create({ ...checkout.requests[0]!, idempotencyKey: 'stray' });
        checkout.pay(stray.id);

        expect(await record(stray.id)).toBe('mismatch');
        expect(fake.docs.get(`payoutBatches/${BATCH}`)!.duplicateFundingSessionIds).toEqual({ arrayUnion: [stray.id] });
        expect(funding()).toMatchObject({ state: 'funded', checkoutSessionId: 'cs_1' });
    });
});
