import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    callable: vi.fn(),
    httpsCallable: vi.fn(),
}));

vi.mock('@/services/firebase', () => ({ functions: 'mock-functions' }));
vi.mock('firebase/functions', () => ({ httpsCallable: mocks.httpsCallable }));

import { formatCents, startCartCheckout } from '@/services/marketplace/MarketplaceCheckoutService';

describe('startCartCheckout (ISSUE-1769)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.httpsCallable.mockReturnValue(mocks.callable);
        window.history.replaceState(null, '', '/marketplace?tab=shop');
    });

    it('calls the cart checkout, not the subscription checkout, with only ids and quantities', async () => {
        mocks.callable.mockResolvedValue({ data: { checkoutUrl: 'https://checkout.stripe.com/c/cs_test_1', sessionId: 'cs_test_1' } });

        const url = await startCartCheckout([
            { productId: 'beat', quantity: 2, title: 'Beat', price: 1, currency: 'USD' } as never,
        ]);

        expect(url).toBe('https://checkout.stripe.com/c/cs_test_1');
        expect(mocks.httpsCallable).toHaveBeenCalledWith('mock-functions', 'createMarketplaceCartCheckout');
        const payload = mocks.callable.mock.calls[0][0];
        expect(payload.items).toEqual([{ productId: 'beat', quantity: 2 }]);
        // Stripe fills in the session id so the return notice can confirm from the server record.
        expect(payload.successUrl).toBe(`${window.location.origin}/marketplace?checkout=success&purchase_session={CHECKOUT_SESSION_ID}`);
        expect(payload.cancelUrl).toBe(`${window.location.origin}/marketplace?checkout=cancel`);
    });

    it('fails plainly when the server returns no checkout address', async () => {
        mocks.callable.mockResolvedValue({ data: { checkoutUrl: '', sessionId: '' } });
        await expect(startCartCheckout([{ productId: 'beat', quantity: 1 }])).rejects.toThrow('Nothing was charged');
    });
});

describe('formatCents', () => {
    it('formats integer cents in the item currency', () => {
        expect(formatCents(5500, 'USD')).toBe('$55.00');
        expect(formatCents(999, 'EUR')).toBe('€9.99');
        expect(formatCents(100, 'not-a-currency')).toBe('1.00 not-a-currency');
    });
});
