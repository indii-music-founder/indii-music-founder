import { httpsCallable } from 'firebase/functions';
import { CollaboratorViewSchema, type CollaboratorView } from '@indii/shared';
import { functions } from '@/services/firebase';
import { signingErrorMessage } from '@/services/legal/AgreementSigningService';

/**
 * Client for the collaborator's page (BOS plan §6.1). The server builds the
 * view from the caller's own records (`getCollaboratorView` in
 * `packages/firebase/src/legal/collaboratorView.ts`); this only checks its
 * shape and starts Stripe's payout setup.
 */

/** A problem this client found itself; its message is written for the person. */
export class CollaboratorClientError extends Error {
    override name = 'CollaboratorClientError';
}

/** Plain message for a failed call: this client's own words, or the server's user-facing refusal. */
export function collaboratorErrorMessage(error: unknown): string {
    return error instanceof CollaboratorClientError ? error.message : signingErrorMessage(error);
}

export async function loadCollaboratorView(collaborationId?: string): Promise<CollaboratorView> {
    const call = httpsCallable<{ collaborationId?: string }, unknown>(functions, 'getCollaboratorView');
    const { data } = await call(collaborationId ? { collaborationId } : {});
    const parsed = CollaboratorViewSchema.safeParse(data);
    if (!parsed.success) throw new CollaboratorClientError('The app could not read your split sheets. Try again in a minute.');
    return parsed.data;
}

/** Stripe's own onboarding page; anything else is refused rather than followed. */
export function isStripeOnboardingUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false;
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && (url.hostname === 'stripe.com' || url.hostname.endsWith('.stripe.com'));
    } catch {
        return false;
    }
}

/** Leaves the app for Stripe's page (a function so tests can observe it). */
export function goToStripe(url: string): void {
    window.location.assign(url);
}

/** Pages Stripe can send a person back to; the server holds the URL for each name. */
export type PayoutReturnPage = 'collaborations' | 'finance';

/**
 * Creates (or reuses) this login's Stripe payout account and returns Stripe's
 * onboarding link. Stripe sends the person back to the named page.
 */
export async function startPayoutSetup(returnTo: PayoutReturnPage = 'collaborations'): Promise<string> {
    const call = httpsCallable<{ returnTo: PayoutReturnPage }, { accountId?: string; onboardingUrl?: unknown }>(functions, 'createStripeConnectAccount');
    const { data } = await call({ returnTo });
    if (!isStripeOnboardingUrl(data?.onboardingUrl)) throw new CollaboratorClientError('Stripe did not return a setup link. Try again in a minute.');
    return data.onboardingUrl;
}
