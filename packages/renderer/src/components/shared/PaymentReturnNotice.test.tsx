import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    watchCreditPackPayment: vi.fn(),
    watchFounderPayment: vi.fn(),
    watchMarketplacePurchase: vi.fn(),
    watchSubscriptionPayment: vi.fn(),
    stop: vi.fn(),
}));

let mockStore: Record<string, unknown> = {};
vi.mock('@/core/store', () => ({ useStore: (selector: (state: Record<string, unknown>) => unknown) => selector(mockStore) }));
vi.mock('@/services/payment/PaymentReturnStatusService', () => ({
    watchCreditPackPayment: mocks.watchCreditPackPayment,
    watchFounderPayment: mocks.watchFounderPayment,
    watchMarketplacePurchase: mocks.watchMarketplacePurchase,
    watchSubscriptionPayment: mocks.watchSubscriptionPayment,
}));

import { PaymentReturnNotice } from '@/components/shared/PaymentReturnNotice';
import { PAYMENT_CONFIRMATION_WINDOW_MS, type PaymentServerState } from '@/services/payment/paymentReturn';

function visit(url: string) {
    window.history.replaceState(null, '', url);
}

function reportFromServer(state: PaymentServerState) {
    const onState = mocks.watchFounderPayment.mock.calls[0]?.[1] as (next: PaymentServerState) => void;
    act(() => { onState(state); });
}

describe('PaymentReturnNotice', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.watchFounderPayment.mockReturnValue(mocks.stop);
        mocks.watchCreditPackPayment.mockReturnValue(mocks.stop);
        mocks.watchMarketplacePurchase.mockReturnValue(mocks.stop);
        window.sessionStorage.clear();
        mocks.watchSubscriptionPayment.mockReturnValue(mocks.stop);
        mockStore = { user: { uid: 'buyer-uid' } };
    });

    afterEach(() => {
        vi.useRealTimers();
        visit('/');
    });

    it('renders nothing on an ordinary visit', () => {
        visit('/finance?section=billing');
        const { container } = render(<PaymentReturnNotice />);

        expect(container).toBeEmptyDOMElement();
        expect(mocks.watchFounderPayment).not.toHaveBeenCalled();
    });

    it('shows "confirming", not "received", when only the URL says success', () => {
        visit('/finance?payment=success&type=founder');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Confirming your payment')).toBeInTheDocument();
        expect(screen.queryByText('Payment received')).not.toBeInTheDocument();
        expect(mocks.watchFounderPayment).toHaveBeenCalledWith('buyer-uid', expect.any(Function));
    });

    it("confirms once the server's record says the seat is fulfilled", () => {
        visit('/finance?payment=success&type=founder');
        render(<PaymentReturnNotice />);

        reportFromServer('confirmed');

        expect(screen.getByText('Payment received')).toBeInTheDocument();
        expect(screen.getByTestId('payment-return-notice')).toHaveAttribute('data-phase', 'confirmed');
    });

    it('removes the result from the address and keeps other parameters', () => {
        visit('/finance?payment=success&type=founder&section=billing#top');
        render(<PaymentReturnNotice />);

        expect(window.location.pathname).toBe('/finance');
        expect(window.location.search).toBe('?section=billing');
        expect(window.location.hash).toBe('#top');
    });

    it('says the confirmation is late after the window, still without claiming payment', () => {
        vi.useFakeTimers();
        visit('/finance?payment=success&type=founder');
        render(<PaymentReturnNotice />);

        act(() => { vi.advanceTimersByTime(PAYMENT_CONFIRMATION_WINDOW_MS + 2_000); });

        expect(screen.getByText('Still waiting for confirmation')).toBeInTheDocument();
        expect(screen.queryByText('Payment received')).not.toBeInTheDocument();
    });

    it('tells the buyer when the status could not be read', () => {
        visit('/finance?payment=success&type=founder');
        render(<PaymentReturnNotice />);

        reportFromServer('unavailable');

        expect(screen.getByText('Payment status unavailable')).toBeInTheDocument();
    });

    it('states a cancelled checkout and reads nothing from the server', () => {
        visit('/finance?payment=cancelled&type=founder');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Checkout cancelled')).toBeInTheDocument();
        expect(mocks.watchFounderPayment).not.toHaveBeenCalled();
    });

    it('checks the billing record for a subscription return', () => {
        visit('/finance?session_id=cs_test_a1B2c3');
        render(<PaymentReturnNotice />);

        expect(mocks.watchSubscriptionPayment).toHaveBeenCalledWith('buyer-uid', expect.any(Function));
        expect(mocks.watchFounderPayment).not.toHaveBeenCalled();
    });

    it('does not claim confirmation for a credit pack, which this screen cannot check yet', () => {
        visit('/?payment=success&pack=starter');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Back from Stripe')).toBeInTheDocument();
        expect(mocks.watchFounderPayment).not.toHaveBeenCalled();
        expect(mocks.watchSubscriptionPayment).not.toHaveBeenCalled();
        expect(mocks.watchCreditPackPayment).not.toHaveBeenCalled();
    });

    it('confirms a credit pack from the record for the checkout this tab started, then forgets it', () => {
        window.sessionStorage.setItem('indii_pending_credit_session', 'cs_test_pack');
        visit('/?payment=success&pack=starter');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Confirming your payment')).toBeInTheDocument();
        expect(mocks.watchCreditPackPayment).toHaveBeenCalledWith('buyer-uid', 'cs_test_pack', expect.any(Function));

        const onState = mocks.watchCreditPackPayment.mock.calls[0]?.[2] as (next: PaymentServerState) => void;
        act(() => { onState('confirmed'); });

        expect(screen.getByText('Payment received')).toBeInTheDocument();
        expect(screen.getByText('Your credits are in your wallet.')).toBeInTheDocument();
        expect(window.sessionStorage.getItem('indii_pending_credit_session')).toBeNull();
    });

    it('forgets the remembered checkout when the buyer cancels', () => {
        window.sessionStorage.setItem('indii_pending_credit_session', 'cs_test_pack');
        visit('/?payment=cancelled&pack=starter');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Checkout cancelled')).toBeInTheDocument();
        expect(mocks.watchCreditPackPayment).not.toHaveBeenCalled();
        expect(window.sessionStorage.getItem('indii_pending_credit_session')).toBeNull();
    });

    it('confirms a marketplace purchase from the record for the session Stripe returned', () => {
        visit('/marketplace?purchase=success&purchase_session=cs_test_buy1');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Confirming your payment')).toBeInTheDocument();
        expect(mocks.watchMarketplacePurchase).toHaveBeenCalledWith('buyer-uid', 'cs_test_buy1', expect.any(Function));
        expect(mocks.watchSubscriptionPayment).not.toHaveBeenCalled();
        expect(window.location.search).toBe('');

        const onState = mocks.watchMarketplacePurchase.mock.calls[0]?.[2] as (next: PaymentServerState) => void;
        act(() => { onState('confirmed'); });

        expect(screen.getByText('Payment received')).toBeInTheDocument();
        expect(screen.getByText('Your purchase is recorded on this account.')).toBeInTheDocument();
    });

    it('confirms a cart checkout from the records for the session Stripe returned', () => {
        visit('/marketplace?checkout=success&purchase_session=cs_test_cart1');
        render(<PaymentReturnNotice />);

        expect(mocks.watchMarketplacePurchase).toHaveBeenCalledWith('buyer-uid', 'cs_test_cart1', expect.any(Function));
        expect(window.location.search).toBe('');
    });

    it('does not claim confirmation for a cart return that carries no session id', () => {
        visit('/marketplace?checkout=success');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Back from Stripe')).toBeInTheDocument();
        expect(mocks.watchMarketplacePurchase).not.toHaveBeenCalled();
        expect(mocks.watchSubscriptionPayment).not.toHaveBeenCalled();
    });

    it('waits for sign-in before reading the server record', () => {
        mockStore = { user: null };
        visit('/finance?payment=success&type=founder');
        render(<PaymentReturnNotice />);

        expect(screen.getByText('Confirming your payment')).toBeInTheDocument();
        expect(mocks.watchFounderPayment).not.toHaveBeenCalled();
    });

    it('can be dismissed, which stops the server watch', () => {
        visit('/finance?payment=success&type=founder');
        render(<PaymentReturnNotice />);

        fireEvent.click(screen.getByRole('button', { name: 'Dismiss payment status' }));

        expect(screen.queryByTestId('payment-return-notice')).not.toBeInTheDocument();
        expect(mocks.stop).toHaveBeenCalled();
    });
});
