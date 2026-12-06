import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ openFundingCheckout: vi.fn(), executePayoutBatch: vi.fn() }));

vi.mock('firebase-functions/v2', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('firebase-functions/v2/firestore', () => ({ onDocumentUpdated: (_opts: unknown, handler: unknown) => handler }));
vi.mock('firebase-functions/v2/https', async importOriginal => ({
    ...(await importOriginal<typeof import('firebase-functions/v2/https')>()),
    onCall: (_opts: unknown, handler: unknown) => handler,
}));
vi.mock('../../config/secrets', () => ({ arcjetKey: {}, stripeSecretKey: {} }));
vi.mock('../../middleware/appCheck', () => ({ validateAppCheckV2: vi.fn() }));
vi.mock('../security/arcjet', () => ({ protectAuthenticatedApiRequest: vi.fn() }));
vi.mock('./payouts/executePayoutBatch', () => ({ executePayoutBatch: mocks.executePayoutBatch }));
vi.mock('./payouts/payoutFunding', async importOriginal => ({
    ...(await importOriginal<typeof import('./payouts/payoutFunding')>()),
    createPayoutFundingCheckout: mocks.openFundingCheckout,
}));
vi.mock('../../../stripe/config.js', () => ({ stripe: {} }));

import { becameFunded, onPayoutBatchFunded, processCreatePayoutFundingCheckout } from './fundPayoutBatch';
import { FundingRefusal } from './payouts/payoutFunding';

const BATCH = `pb_${'a'.repeat(40)}`;
const URLS = { successUrl: 'https://app.indii.music/finance?payout_funding=paid', cancelUrl: 'https://app.indii.music/finance?payout_funding=cancelled' };

beforeEach(() => {
    vi.clearAllMocks();
    mocks.openFundingCheckout.mockResolvedValue({ kind: 'checkout', url: 'https://checkout.stripe.com/c/pay/cs_1', sessionId: 'cs_1' });
});

describe('processCreatePayoutFundingCheckout', () => {
    it('opens the Checkout for the signed-in owner with the checked return URLs', async () => {
        await expect(processCreatePayoutFundingCheckout('u-owner', { payoutBatchId: BATCH, ...URLS })).resolves.toMatchObject({ kind: 'checkout', sessionId: 'cs_1' });
        expect(mocks.openFundingCheckout).toHaveBeenCalledWith({ ownerUid: 'u-owner', payoutBatchId: BATCH, ...URLS }, {});
    });

    it('refuses return URLs outside indii before touching Stripe', async () => {
        await expect(processCreatePayoutFundingCheckout('u-owner', { payoutBatchId: BATCH, ...URLS, successUrl: 'https://evil.test/finance' }))
            .rejects.toMatchObject({ code: 'invalid-argument' });
        await expect(processCreatePayoutFundingCheckout('u-owner', { payoutBatchId: 7, ...URLS })).rejects.toMatchObject({ code: 'invalid-argument' });
        expect(mocks.openFundingCheckout).not.toHaveBeenCalled();
    });

    it('maps each refusal to an HTTPS error that keeps its code', async () => {
        mocks.openFundingCheckout.mockRejectedValueOnce(new FundingRefusal('ALREADY_FUNDED', 'already paid'));
        await expect(processCreatePayoutFundingCheckout('u-owner', { payoutBatchId: BATCH, ...URLS }))
            .rejects.toMatchObject({ code: 'already-exists', details: { code: 'ALREADY_FUNDED' } });
        mocks.openFundingCheckout.mockRejectedValueOnce(new FundingRefusal('NOT_FOUND', 'missing'));
        await expect(processCreatePayoutFundingCheckout('u-owner', { payoutBatchId: BATCH, ...URLS })).rejects.toMatchObject({ code: 'not-found' });
    });
});

describe('onPayoutBatchFunded', () => {
    const deliver = (before: unknown, after: unknown) =>
        (onPayoutBatchFunded as unknown as (event: unknown) => Promise<void>)({
            params: { batchId: BATCH },
            data: { before: { data: () => before }, after: { data: () => after } },
        });

    it('sends the transfers only on the update that recorded the payment', async () => {
        mocks.executePayoutBatch.mockResolvedValue({ payoutBatchId: BATCH, status: 'settled', payees: [] });
        await deliver({ funding: { state: 'checkout_open' } }, { funding: { state: 'funded' } });
        expect(mocks.executePayoutBatch).toHaveBeenCalledWith(BATCH);

        await deliver({ funding: { state: 'funded' } }, { funding: { state: 'funded' }, status: 'settled' });
        await deliver({ funding: { state: 'unfunded' } }, { funding: { state: 'checkout_open' } });
        expect(mocks.executePayoutBatch).toHaveBeenCalledTimes(1);
        expect(becameFunded(undefined, { funding: { state: 'funded' } })).toBe(true);
    });

    it('logs rather than throws when sending fails, leaving payees to resume', async () => {
        mocks.executePayoutBatch.mockRejectedValue(new Error('Stripe down'));
        await expect(deliver({}, { funding: { state: 'funded' } })).resolves.toBeUndefined();
    });
});
