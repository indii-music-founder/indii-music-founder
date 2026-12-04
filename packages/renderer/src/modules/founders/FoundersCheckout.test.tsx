import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';

function filterDomProps(props: Record<string, unknown>): Record<string, unknown> {
    const invalid = ['initial', 'animate', 'exit', 'transition', 'whileHover', 'whileTap', 'layout'];
    const filtered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
        if (!invalid.includes(key)) filtered[key] = value;
    }
    return filtered;
}

vi.mock('motion/react', () => ({
    motion: {
        div: React.forwardRef(({ children, ...p }: React.PropsWithChildren<Record<string, unknown>>, ref: React.Ref<HTMLDivElement>) => <div ref={ref} {...filterDomProps(p)}>{children}</div>),
    },
    AnimatePresence: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));

vi.mock('react-router-dom', () => ({
    useSearchParams: () => [new URLSearchParams(), vi.fn()],
}));

let mockStore: Record<string, unknown> = {};
vi.mock('@/core/store', () => ({ useStore: (s: (st: Record<string, unknown>) => unknown) => s(mockStore) }));
vi.mock('zustand/react/shallow', () => ({ useShallow: (fn: unknown) => fn }));
vi.mock('@/utils/logger', () => ({ 
    logger: { 
        error: vi.fn(),
        info: vi.fn(),
        warn: vi.fn()
    } 
}));

const checkoutMocks = vi.hoisted(() => ({
    createFoundingOwnerCheckout: vi.fn(),
    createOneTimePayment: vi.fn(),
}));

// The seat must go through the Founding Owner checkout (ISSUE-1424); the real
// error class and constants are kept so the component's handling is exercised.
vi.mock('@/services/founders/FoundingOwnerCheckoutService', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/services/founders/FoundingOwnerCheckoutService')>()),
    createFoundingOwnerCheckout: checkoutMocks.createFoundingOwnerCheckout,
}));

// The generic one-off checkout stamps `type: 'one_time'`, which the webhook
// never fulfills as a founder seat. It must not be called from this screen.
vi.mock('@/services/payment/PaymentService', () => ({
    createOneTimePayment: checkoutMocks.createOneTimePayment,
}));

import FoundersCheckout from '@/modules/founders/FoundersCheckout';
import { FoundingOwnerCheckoutError } from '@/services/founders/FoundingOwnerCheckoutService';

function goToPaymentStep() {
    fireEvent.click(screen.getByText('Business Software Purchase'));
    fireEvent.click(screen.getByText('Proceed to Payment'));
}

describe('FoundersCheckout', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        checkoutMocks.createFoundingOwnerCheckout.mockRejectedValue(new Error('Stripe offline mock fallback'));
        mockStore = {
            setModule: vi.fn(),
            user: { uid: 'test-founder-uid', email: 'founder@test.com', displayName: 'Test Founder' }
        };
    });

    it('starts the Founding Owner checkout with the recognition line, not the generic one-off checkout', async () => {
        // Never resolves: the screen stays on "Connecting to Stripe" and no redirect runs in jsdom.
        checkoutMocks.createFoundingOwnerCheckout.mockReturnValue(new Promise(() => undefined));
        render(<FoundersCheckout />);

        fireEvent.click(screen.getByText('Business Software Purchase'));
        fireEvent.change(screen.getByPlaceholderText(/Your name, business name/), {
            target: { value: 'North Shore Records' },
        });
        fireEvent.click(screen.getByText('Proceed to Payment'));
        fireEvent.click(screen.getByText('Proceed to Secure Stripe Checkout'));

        await waitFor(() => {
            expect(checkoutMocks.createFoundingOwnerCheckout).toHaveBeenCalledWith({
                recognitionName: 'North Shore Records',
            });
        });
        expect(checkoutMocks.createOneTimePayment).not.toHaveBeenCalled();
    });

    it("shows the server's reason when the account has no invitation yet", async () => {
        const reason = 'Founding Owner access is available once your waitlist invitation is issued.';
        checkoutMocks.createFoundingOwnerCheckout.mockRejectedValue(
            new FoundingOwnerCheckoutError('not_eligible', reason),
        );
        render(<FoundersCheckout />);

        goToPaymentStep();
        fireEvent.click(screen.getByText('Proceed to Secure Stripe Checkout'));

        await waitFor(() => {
            expect(screen.getByText(reason)).toBeInTheDocument();
        });
        // The buyer is returned to the payment step and can still reach the manual options.
        expect(screen.getByText('Proceed to Secure Stripe Checkout')).toBeInTheDocument();
    });

    it('asks a signed-out visitor to sign in instead of calling the server', async () => {
        mockStore = { setModule: vi.fn(), user: null };
        render(<FoundersCheckout />);

        goToPaymentStep();
        fireEvent.click(screen.getByText('Proceed to Secure Stripe Checkout'));

        await waitFor(() => {
            expect(screen.getByText('Sign in with a verified email address before purchasing Founding Owner access.')).toBeInTheDocument();
        });
        expect(checkoutMocks.createFoundingOwnerCheckout).not.toHaveBeenCalled();
    });

    it('renders the path selection view on mount', () => {
        render(<FoundersCheckout />);
        expect(screen.getByText('Secure Founder Access')).toBeInTheDocument();
        expect(screen.getByText('Business Software Purchase')).toBeInTheDocument();
        expect(screen.getByText('Founding Support')).toBeInTheDocument();
    });

    it('renders the return to studio button', () => {
        render(<FoundersCheckout />);
        expect(screen.getByText('Return to Studio')).toBeInTheDocument();
    });

    it('navigates to agreement review and allows path checkout flow', async () => {
        render(<FoundersCheckout />);
        
        // Select 'Business Software Purchase' path
        const softwarePathBtn = screen.getByText('Business Software Purchase');
        fireEvent.click(softwarePathBtn);

        // Verify we transitioned to agreement review
        expect(screen.getByText('Founder Software Access Agreement')).toBeInTheDocument();
        expect(screen.getByText('Proceed to Payment')).toBeInTheDocument();
        expect(screen.getByText(/wiil@indii.music/)).toBeInTheDocument();

        // Click Proceed to Payment
        const paymentBtn = screen.getByText('Proceed to Payment');
        fireEvent.click(paymentBtn);

        // Verify we are on payment options screen
        expect(screen.getByText('Proceed to Secure Stripe Checkout')).toBeInTheDocument();

        // Click Stripe Checkout button
        const stripeBtn = screen.getByText('Proceed to Secure Stripe Checkout');
        fireEvent.click(stripeBtn);

        // Should show connection status or transition state (using waitFor for async state update)
        await waitFor(() => {
            expect(screen.getByText(/Connecting to Stripe/i)).toBeInTheDocument();
        });
    });

    it('shows an honest unavailable message when Stripe checkout cannot be created', async () => {
        render(<FoundersCheckout />);

        fireEvent.click(screen.getByText('Business Software Purchase'));
        fireEvent.click(screen.getByText('Proceed to Payment'));
        fireEvent.click(screen.getByText('Proceed to Secure Stripe Checkout'));

        await waitFor(() => {
            expect(screen.getByText('Stripe checkout is temporarily unavailable. Please try again or contact support.')).toBeInTheDocument();
        });
    });
});
