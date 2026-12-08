/**
 * Payment return handling (ISSUE-1828).
 *
 * Every Stripe checkout sends the buyer back with a result in the URL. That
 * result is only a hint: anyone can type `?payment=success`. This module reads
 * the hint and decides what may be said about it. A payment is described as
 * received only when the server's own record says so.
 */

export type PaymentReturnKind = 'founder' | 'subscription' | 'credit_pack' | 'purchase';
export type PaymentReturnOutcome = 'success' | 'cancelled';

export interface PaymentReturn {
    kind: PaymentReturnKind;
    outcome: PaymentReturnOutcome;
    /**
     * Stripe session id of the credit pack checkout this browser tab started.
     * The return URL does not carry it, so the wallet remembers it before the
     * redirect. Without it a credit pack return cannot be matched to a record.
     */
    creditSessionId?: string;
    /**
     * Stripe session id of a marketplace checkout. Stripe writes it into the
     * return URL (`purchase_session={CHECKOUT_SESSION_ID}`). The cart checkout
     * does not send one, so a cart return cannot be confirmed (ISSUE-1769).
     */
    purchaseSessionId?: string;
}

/** What the server's record says: not seen yet, confirmed, or could not be read. */
export type PaymentServerState = 'unknown' | 'confirmed' | 'unavailable';

export type PaymentReturnPhase = 'confirmed' | 'confirming' | 'delayed' | 'unverified' | 'cancelled';

export interface PaymentReturnView {
    phase: PaymentReturnPhase;
    title: string;
    body: string;
}

/** How long the notice waits for the webhook before saying it is late. */
export const PAYMENT_CONFIRMATION_WINDOW_MS = 90_000;

const STRIPE_SESSION_ID = /^cs_[A-Za-z0-9_]+$/;

const PENDING_CREDIT_SESSION_KEY = 'indii_pending_credit_session';

/** Return-URL parameter that carries a marketplace checkout's Stripe session id. */
export const PURCHASE_SESSION_PARAM = 'purchase_session';

const CONFIRMED_BODY: Record<PaymentReturnKind, string> = {
    founder: 'Your Founding Owner access is recorded on this account.',
    subscription: 'Your plan is active on this account.',
    credit_pack: 'Your credits are in your wallet.',
    purchase: 'Your purchase is recorded on this account.',
};

export function isStripeSessionId(value: unknown): value is string {
    return typeof value === 'string' && STRIPE_SESSION_ID.test(value);
}

/** Called by the wallet just before it sends the buyer to Stripe. */
export function rememberPendingCreditSession(sessionId: string): void {
    if (typeof window === 'undefined' || !isStripeSessionId(sessionId)) return;
    try {
        window.sessionStorage.setItem(PENDING_CREDIT_SESSION_KEY, sessionId);
    } catch {
        // Storage can be blocked (private mode). The return then reads as "cannot confirm yet".
    }
}

export function readPendingCreditSession(): string | null {
    if (typeof window === 'undefined') return null;
    try {
        const value = window.sessionStorage.getItem(PENDING_CREDIT_SESSION_KEY);
        return isStripeSessionId(value) ? value : null;
    } catch {
        return null;
    }
}

export function clearPendingCreditSession(): void {
    if (typeof window === 'undefined') return;
    try {
        window.sessionStorage.removeItem(PENDING_CREDIT_SESSION_KEY);
    } catch {
        // Nothing to clear when storage is blocked.
    }
}

/** True when this screen can read a server record for the return. */
export function isVerifiablePaymentReturn(paymentReturn: PaymentReturn): boolean {
    if (paymentReturn.outcome !== 'success') return false;
    if (paymentReturn.kind === 'founder' || paymentReturn.kind === 'subscription') return true;
    if (paymentReturn.kind === 'purchase') return isStripeSessionId(paymentReturn.purchaseSessionId);
    return paymentReturn.kind === 'credit_pack' && isStripeSessionId(paymentReturn.creditSessionId);
}

/** Reads a checkout result from a URL query string. Returns null when there is none. */
export function parsePaymentReturn(search: string): PaymentReturn | null {
    const params = new URLSearchParams(search);

    const payment = params.get('payment');
    if (payment === 'success' || payment === 'cancelled') {
        const kind: PaymentReturnKind = params.get('type') === 'founder'
            ? 'founder'
            : params.has('pack') ? 'credit_pack' : 'purchase';
        return { kind, outcome: payment };
    }

    // Subscription checkout returns only Stripe's session id.
    if (isStripeSessionId(params.get('session_id'))) {
        return { kind: 'subscription', outcome: 'success' };
    }

    const marketplace = params.get('checkout') ?? params.get('purchase');
    if (marketplace === 'success') {
        const purchaseSessionId = params.get(PURCHASE_SESSION_PARAM);
        return isStripeSessionId(purchaseSessionId)
            ? { kind: 'purchase', outcome: 'success', purchaseSessionId }
            : { kind: 'purchase', outcome: 'success' };
    }
    if (marketplace === 'cancel' || marketplace === 'cancelled') return { kind: 'purchase', outcome: 'cancelled' };

    return null;
}

/** Removes the checkout result from a query string and keeps every other parameter. */
export function stripPaymentReturnParams(search: string): string {
    const params = new URLSearchParams(search);
    if (params.has('payment')) {
        // `type` and `pack` belong to the result only when `payment` is present.
        params.delete('type');
        params.delete('pack');
    }
    for (const key of ['payment', 'session_id', 'checkout', 'purchase', PURCHASE_SESSION_PARAM]) params.delete(key);
    const rest = params.toString();
    return rest ? `?${rest}` : '';
}

/** Decides what the notice may say. Pure: same inputs, same words. */
export function describePaymentReturn(
    paymentReturn: PaymentReturn,
    serverState: PaymentServerState,
    elapsedMs: number,
): PaymentReturnView {
    if (paymentReturn.outcome === 'cancelled') {
        return {
            phase: 'cancelled',
            title: 'Checkout cancelled',
            body: 'You left Stripe before paying, so nothing was charged.',
        };
    }

    if (!isVerifiablePaymentReturn(paymentReturn)) {
        return {
            phase: 'unverified',
            title: 'Back from Stripe',
            body: 'This screen cannot confirm this purchase yet. It shows in your account once Stripe confirms it.',
        };
    }

    if (serverState === 'confirmed') {
        return {
            phase: 'confirmed',
            title: 'Payment received',
            body: CONFIRMED_BODY[paymentReturn.kind],
        };
    }

    if (serverState === 'unavailable') {
        return {
            phase: 'delayed',
            title: 'Payment status unavailable',
            body: 'Your payment status could not be checked just now. Reload this page in a minute.',
        };
    }

    if (elapsedMs < PAYMENT_CONFIRMATION_WINDOW_MS) {
        return {
            phase: 'confirming',
            title: 'Confirming your payment',
            body: 'Stripe sent you back here. Waiting for its confirmation, which usually takes under a minute.',
        };
    }

    return {
        phase: 'delayed',
        title: 'Still waiting for confirmation',
        body: 'Stripe has not confirmed a payment yet. If you paid, it can take a few minutes. If it does not appear, contact support with the email on your receipt.',
    };
}
