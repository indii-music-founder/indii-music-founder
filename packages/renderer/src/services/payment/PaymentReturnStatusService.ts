/**
 * Reads the server's record of a payment for the return notice (ISSUE-1828).
 *
 * - Founding Owner seat: the Stripe webhook writes `founderPaymentStatus` on the
 *   buyer's own user document (`fulfillFoundingOwnerCheckout`).
 * - Subscription: the billing record returned by `getSubscription`.
 * - Credit pack: the webhook writes `users/{uid}/credit_transactions/{sessionId}`,
 *   keyed by the Stripe session id (`handleMicroTransaction`).
 * - Marketplace purchase: the webhook writes `purchases/{sessionId}` with the
 *   buyer's id (`handleMarketplacePurchaseCompleted`). The rules let a buyer read
 *   only their own purchases, and reading a document that does not exist yet is
 *   refused, so this asks for the buyer's purchases with that session id.
 */

import { collection, doc, limit, onSnapshot, query, where } from 'firebase/firestore';
import { db } from '@/services/firebase';
import { subscriptionService } from '@/services/subscription/SubscriptionService';
import { SubscriptionTier } from '@/services/subscription/SubscriptionTier';
import type { Subscription } from '@/services/subscription/types';
import { PAYMENT_CONFIRMATION_WINDOW_MS, type PaymentServerState } from '@/services/payment/paymentReturn';
import { logger } from '@/utils/logger';

const SUBSCRIPTION_POLL_INTERVAL_MS = 5_000;

/** Watches the buyer's own user document for the webhook's founder fulfillment. */
export function watchFounderPayment(
    uid: string,
    onState: (state: PaymentServerState) => void,
): () => void {
    return onSnapshot(
        doc(db, 'users', uid),
        (snapshot) => {
            onState(snapshot.data()?.founderPaymentStatus === 'fulfilled' ? 'confirmed' : 'unknown');
        },
        (error) => {
            // Firestore ends a listener after its error callback, so the buyer is told
            // the status could not be read instead of being left on "confirming".
            logger.warn('[PaymentReturn] Founder payment status could not be read.', error);
            onState('unavailable');
        },
    );
}

/** Watches for the credit record the webhook writes for one Stripe checkout session. */
export function watchCreditPackPayment(
    uid: string,
    sessionId: string,
    onState: (state: PaymentServerState) => void,
): () => void {
    return onSnapshot(
        doc(db, 'users', uid, 'credit_transactions', sessionId),
        (snapshot) => {
            onState(snapshot.exists() ? 'confirmed' : 'unknown');
        },
        (error) => {
            logger.warn('[PaymentReturn] Credit pack status could not be read.', error);
            onState('unavailable');
        },
    );
}

/** Watches for the purchase record the webhook writes for one marketplace checkout session. */
export function watchMarketplacePurchase(
    uid: string,
    sessionId: string,
    onState: (state: PaymentServerState) => void,
): () => void {
    return onSnapshot(
        query(
            collection(db, 'purchases'),
            where('buyerId', '==', uid),
            where('transactionId', '==', sessionId),
            limit(1),
        ),
        (snapshot) => {
            onState(snapshot.empty ? 'unknown' : 'confirmed');
        },
        (error) => {
            logger.warn('[PaymentReturn] Purchase status could not be read.', error);
            onState('unavailable');
        },
    );
}

/** A billing record counts as paid only when it came from the server, not the local fallback. */
export function isPaidSubscription(subscription: Subscription): boolean {
    return subscription.isFallback !== true
        && subscription.tier !== SubscriptionTier.FREE
        && (subscription.status === 'active' || subscription.status === 'trialing');
}

/**
 * Re-reads the billing record until it shows a paid plan or the confirmation
 * window ends. Returns a function that stops the polling.
 */
export function watchSubscriptionPayment(
    uid: string,
    onState: (state: PaymentServerState) => void,
    options: { intervalMs?: number; windowMs?: number } = {},
): () => void {
    const intervalMs = options.intervalMs ?? SUBSCRIPTION_POLL_INTERVAL_MS;
    const deadline = Date.now() + (options.windowMs ?? PAYMENT_CONFIRMATION_WINDOW_MS);
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const check = async (): Promise<void> => {
        if (stopped) return;
        try {
            const subscription = await subscriptionService.getSubscription(uid, true);
            if (stopped) return;
            if (isPaidSubscription(subscription)) {
                onState('confirmed');
                return;
            }
        } catch (error: unknown) {
            if (stopped) return;
            logger.warn('[PaymentReturn] Subscription status could not be read.', error);
            onState('unavailable');
            return;
        }
        if (Date.now() < deadline) {
            timer = setTimeout(() => { void check(); }, intervalMs);
        }
    };

    void check();

    return () => {
        stopped = true;
        if (timer !== undefined) clearTimeout(timer);
    };
}
