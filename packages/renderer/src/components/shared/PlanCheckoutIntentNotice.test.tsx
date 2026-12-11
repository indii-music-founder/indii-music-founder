import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getCurrentSubscription: vi.fn(),
    createCheckoutSession: vi.fn(),
    assign: vi.fn(),
}));

let mockStore: Record<string, unknown> = {};
vi.mock('@/core/store', () => ({ useStore: (selector: (state: Record<string, unknown>) => unknown) => selector(mockStore) }));
vi.mock('@/services/subscription/SubscriptionService', () => ({
    subscriptionService: {
        getCurrentSubscription: mocks.getCurrentSubscription,
        createCheckoutSession: mocks.createCheckoutSession,
    },
}));

import { PlanCheckoutIntentNotice } from '@/components/shared/PlanCheckoutIntentNotice';
import { PLAN_CHECKOUT_INTENT_KEY } from '@/services/subscription/planCheckoutIntent';

function visit(url: string) {
    window.history.replaceState(null, '', url);
}

describe('PlanCheckoutIntentNotice', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.sessionStorage.clear();
        mockStore = { user: { uid: 'buyer-uid' } };
        mocks.getCurrentSubscription.mockResolvedValue({ tier: 'free' });
        mocks.createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_1' });
    });

    afterEach(() => {
        visit('/');
    });

    it('renders nothing and opens nothing on an ordinary visit', () => {
        visit('/dashboard');
        const { container } = render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        expect(container).toBeEmptyDOMElement();
        expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
    });

    it('opens checkout once for the plan and billing chosen on the pricing page', async () => {
        visit('/?plan=build&billing=annual&utm_source=site');
        render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'));
        expect(mocks.createCheckoutSession).toHaveBeenCalledTimes(1);
        expect(mocks.createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
            userId: 'buyer-uid',
            tier: 'build',
            billingPeriod: 'annual',
        }));
        expect(window.location.search).toBe('?utm_source=site');
        expect(window.sessionStorage.getItem(PLAN_CHECKOUT_INTENT_KEY)).toBeNull();
        expect(screen.getByTestId('plan-checkout-intent-notice')).toHaveTextContent('Opening checkout for Build, billed yearly');
    });

    it('waits for sign-in, keeping the choice for this tab', async () => {
        mockStore = { user: null };
        visit('/?plan=start');
        const { rerender } = render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem(PLAN_CHECKOUT_INTENT_KEY)).toContain('start');

        mockStore = { user: { uid: 'buyer-uid' } };
        rerender(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        await waitFor(() => expect(mocks.createCheckoutSession).toHaveBeenCalledWith(expect.objectContaining({
            tier: 'start',
            billingPeriod: 'monthly',
        })));
    });

    it('does not charge an account that already has that plan or a higher one', async () => {
        mocks.getCurrentSubscription.mockResolvedValue({ tier: 'scale' });
        visit('/?plan=build');
        render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        expect(await screen.findByText('Your account already has Build or a higher plan')).toBeInTheDocument();
        expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
    });

    it('says nothing was charged when checkout cannot open', async () => {
        mocks.createCheckoutSession.mockRejectedValue(new Error('no yearly price'));
        visit('/?plan=scale&billing=yearly');
        render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        expect(await screen.findByText('Checkout did not open')).toBeInTheDocument();
        expect(screen.getByText(/Nothing was charged/)).toBeInTheDocument();
        expect(mocks.assign).not.toHaveBeenCalled();
    });

    it('ignores a plan that cannot be bought here', () => {
        visit('/?plan=founder');
        const { container } = render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        expect(container).toBeEmptyDOMElement();
        expect(mocks.getCurrentSubscription).not.toHaveBeenCalled();
    });
});
