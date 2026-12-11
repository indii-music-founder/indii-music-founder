import { StrictMode } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getCurrentSubscription: vi.fn(),
    createCheckoutSession: vi.fn(),
    getCustomerPortalUrl: vi.fn(),
    assign: vi.fn(),
}));

// Sign-in comes from Firebase itself, as on the phone surface.
let authUser: { uid: string } | null = null;
const authListeners = new Set<(user: { uid: string } | null) => void>();
function signIn(user: { uid: string } | null) {
    authUser = user;
    act(() => { authListeners.forEach(listener => listener(user)); });
}
vi.mock('@/services/remote/RemoteAuthService', () => ({
    subscribeRemoteAuthState: (listener: (user: { uid: string } | null) => void) => {
        authListeners.add(listener);
        listener(authUser);
        return () => { authListeners.delete(listener); };
    },
}));
vi.mock('@/services/subscription/SubscriptionService', () => ({
    subscriptionService: {
        getCurrentSubscription: mocks.getCurrentSubscription,
        createCheckoutSession: mocks.createCheckoutSession,
        getCustomerPortalUrl: mocks.getCustomerPortalUrl,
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
        authListeners.clear();
        authUser = { uid: 'buyer-uid' };
        mocks.getCurrentSubscription.mockResolvedValue({ tier: 'free' });
        mocks.createCheckoutSession.mockResolvedValue({ checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_1' });
        mocks.getCustomerPortalUrl.mockResolvedValue({ url: 'https://billing.stripe.com/p/session/test_1' });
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
        authUser = null;
        visit('/?plan=start');
        render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem(PLAN_CHECKOUT_INTENT_KEY)).toContain('start');

        signIn({ uid: 'buyer-uid' });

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

    it('sends an account that already pays to billing instead of starting a second subscription', async () => {
        mocks.getCurrentSubscription.mockResolvedValue({ tier: 'start' });
        visit('/?plan=scale');
        render(<PlanCheckoutIntentNotice openCheckout={mocks.assign} />);

        await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('https://billing.stripe.com/p/session/test_1'));
        expect(mocks.createCheckoutSession).not.toHaveBeenCalled();
        expect(screen.getByTestId('plan-checkout-intent-notice')).toHaveTextContent('Opening billing to change your plan to Scale');
    });

    it('still opens checkout under React StrictMode, once', async () => {
        visit('/?plan=build');
        render(<StrictMode><PlanCheckoutIntentNotice openCheckout={mocks.assign} /></StrictMode>);

        await waitFor(() => expect(mocks.assign).toHaveBeenCalledWith('https://checkout.stripe.com/c/pay/cs_test_1'));
        expect(mocks.createCheckoutSession).toHaveBeenCalledTimes(1);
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
