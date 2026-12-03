import { getFunctions, httpsCallable } from 'firebase/functions';

export interface MarketplaceCheckoutRequest<TItem = unknown> {
    items: TItem[];
    successUrl: string;
    cancelUrl: string;
}

/**
 * Initiates a marketplace checkout session via Cloud Functions and returns the redirect payload.
 */
export async function createMarketplaceCheckoutSession<TItem = unknown>(
    payload: MarketplaceCheckoutRequest<TItem>,
): Promise<{ url: string }> {
    const functions = getFunctions();
    const createCheckoutSession = httpsCallable<MarketplaceCheckoutRequest<TItem>, { url: string }>(
        functions,
        'createCheckoutSession',
    );
    const result = await createCheckoutSession(payload);
    return result.data;
}
