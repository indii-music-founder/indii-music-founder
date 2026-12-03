import { stripe } from '../../../stripe/config.js';

/**
 * Payout readiness of a Stripe Connect account. Never assumed: always asks
 * Stripe. "Ready" means Stripe will accept a transfer to it and has nothing
 * outstanding from the account holder. Stripe Connect onboarding collects the
 * holder's tax identity (TIN) as one of those requirements, so an account with
 * requirements still due (or past due) is treated as missing tax details and
 * blocks the payout (BOS plan §4.2: "a collected tax form").
 */
export interface StripeAccountCheck {
    verified: boolean;
    reason?: string;
}

export async function verifyStripeAccount(accountId: string): Promise<StripeAccountCheck> {
    try {
        const account = await stripe.accounts.retrieve(accountId);
        if (!account.payouts_enabled) return { verified: false, reason: 'Stripe account is not payouts_enabled.' };
        if (!account.charges_enabled) return { verified: false, reason: 'Stripe account is not charges_enabled.' };
        const transfersCapability = account.capabilities?.transfers;
        if (transfersCapability !== 'active') {
            return { verified: false, reason: `Stripe account transfers capability is "${transfersCapability ?? 'unset'}", not active.` };
        }
        const outstanding = [...(account.requirements?.past_due ?? []), ...(account.requirements?.currently_due ?? [])];
        if (outstanding.length > 0) {
            return { verified: false, reason: `Stripe still needs details from this person (${[...new Set(outstanding)].slice(0, 5).join(', ')}), which can include tax information. They need to finish Stripe onboarding.` };
        }
        return { verified: true };
    } catch (error) {
        return { verified: false, reason: error instanceof Error ? error.message : 'Stripe account lookup failed.' };
    }
}

/**
 * A payee's Stripe Connect account, read from the payee's own user record
 * (never from the receipt or the caller). `stripeConnectAccountId` is what
 * Connect onboarding (stripe/connect.ts) writes; `stripeAccountId` is the
 * older field name, read only as a fallback (ISSUE-1762).
 */
export async function readStripeAccountId(firestore: FirebaseFirestore.Firestore, uid: string): Promise<string | undefined> {
    const userSnap = await firestore.collection('users').doc(uid).get();
    const userData = userSnap.exists ? userSnap.data() || {} : {};
    for (const field of ['stripeConnectAccountId', 'stripeAccountId'] as const) {
        const value = userData[field];
        if (typeof value === 'string' && value.trim()) return value.trim();
    }
    return undefined;
}
