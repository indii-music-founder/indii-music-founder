import { httpsCallable } from 'firebase/functions';
import { functions } from '@/services/firebase';
import { PURCHASE_SESSION_PARAM } from '@/services/payment/paymentReturn';

/** What the server needs for one cart line. Prices are never sent: the server reads them. */
export interface CartCheckoutLine {
    productId: string;
    quantity: number;
}

interface CartCheckoutRequest {
    items: CartCheckoutLine[];
    successUrl: string;
    cancelUrl: string;
}

interface CartCheckoutResponse {
    checkoutUrl: string;
    sessionId: string;
}

/**
 * Starts a Stripe checkout for the whole cart through `createMarketplaceCartCheckout`
 * (ISSUE-1769) and returns the Stripe URL to send the buyer to. The server prices
 * and reserves every line in one step; nothing is recorded as sold until Stripe
 * confirms payment.
 */
export async function startCartCheckout(lines: CartCheckoutLine[]): Promise<string> {
    const createCartCheckout = httpsCallable<CartCheckoutRequest, CartCheckoutResponse>(
        functions,
        'createMarketplaceCartCheckout',
    );
    const here = `${window.location.origin}${window.location.pathname}`;
    const result = await createCartCheckout({
        items: lines.map(({ productId, quantity }) => ({ productId, quantity })),
        // Stripe replaces {CHECKOUT_SESSION_ID}; the return notice confirms the
        // purchase from the records the webhook writes for that session (ISSUE-1828).
        successUrl: `${here}?checkout=success&${PURCHASE_SESSION_PARAM}={CHECKOUT_SESSION_ID}`,
        cancelUrl: `${here}?checkout=cancel`,
    });
    if (!result.data?.checkoutUrl) {
        throw new Error('Checkout could not be started. Nothing was charged; please try again.');
    }
    return result.data.checkoutUrl;
}

/** Formats integer cents for display, e.g. 1999 USD → "$19.99". */
export function formatCents(cents: number, currency: string): string {
    try {
        return new Intl.NumberFormat('en-US', { style: 'currency', currency: currency || 'USD' }).format(cents / 100);
    } catch {
        return `${(cents / 100).toFixed(2)} ${currency}`;
    }
}
