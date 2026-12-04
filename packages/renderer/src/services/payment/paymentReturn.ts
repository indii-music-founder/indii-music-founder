/**
 * Payment return handling (ISSUE-1793).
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

/** Kinds whose confirmation this screen can read from the server today. */
const VERIFIABLE_KINDS: ReadonlySet<PaymentReturnKind> = new Set(['founder', 'subscription']);

const STRIPE_SESSION_ID = /^cs_[A-Za-z0-9_]+$/;

export function isVerifiablePaymentReturn(paymentReturn: PaymentReturn): boolean {
    return paymentReturn.outcome === 'success' && VERIFIABLE_KINDS.has(paymentReturn.kind);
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
    const sessionId = params.get('session_id');
    if (sessionId && STRIPE_SESSION_ID.test(sessionId)) {
        return { kind: 'subscription', outcome: 'success' };
    }

    const marketplace = params.get('checkout') ?? params.get('purchase');
    if (marketplace === 'success') return { kind: 'purchase', outcome: 'success' };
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
    for (const key of ['payment', 'session_id', 'checkout', 'purchase']) params.delete(key);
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
            body: paymentReturn.kind === 'founder'
                ? 'Your Founding Owner access is recorded on this account.'
                : 'Your plan is active on this account.',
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
