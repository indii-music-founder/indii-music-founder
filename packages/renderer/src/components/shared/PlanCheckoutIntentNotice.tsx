import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Info, Loader2, X } from 'lucide-react';
import { subscribeRemoteAuthState } from '@/services/remote/RemoteAuthService';
import { subscriptionService } from '@/services/subscription/SubscriptionService';
import { SubscriptionTier } from '@/services/subscription/SubscriptionTier';
import {
    PLAN_NAMES,
    clearPlanCheckoutIntent,
    isUpgradeFrom,
    parsePlanCheckoutIntent,
    readPlanCheckoutIntent,
    rememberPlanCheckoutIntent,
    stripPlanCheckoutParams,
    type PlanCheckoutIntent,
} from '@/services/subscription/planCheckoutIntent';
import { logger } from '@/utils/logger';

type Phase = 'waiting' | 'opening' | 'changing' | 'already' | 'failed';

/**
 * Opens checkout for a plan picked on the public pricing page.
 *
 * The pricing page sends a new buyer through sign-up with ?plan=…&billing=….
 * Studio keeps that choice for this tab, and once the buyer is signed in it
 * opens Stripe checkout for that plan one time. An account that already pays
 * for a plan goes to Stripe's billing page instead, which changes the plan it
 * has rather than starting a second one. Nothing is charged here: the buyer
 * still confirms on Stripe's page.
 *
 * Sign-in is read from Firebase itself, because the phone surface does not
 * fill the app store's user.
 */
function openCheckoutPage(url: string): void {
    window.location.assign(url);
}

export function PlanCheckoutIntentNotice({ openCheckout = openCheckoutPage }: { openCheckout?: (url: string) => void } = {}) {
    const [uid, setUid] = useState<string | null>(null);
    const [intent] = useState<PlanCheckoutIntent | null>(() => {
        if (typeof window === 'undefined') return null;
        const fromUrl = parsePlanCheckoutIntent(window.location.search);
        if (fromUrl) {
            rememberPlanCheckoutIntent(fromUrl);
            return fromUrl;
        }
        return readPlanCheckoutIntent();
    });
    const [phase, setPhase] = useState<Phase>('waiting');
    const [dismissed, setDismissed] = useState(false);
    const started = useRef(false);
    const mounted = useRef(false);

    useEffect(() => {
        mounted.current = true;
        return () => { mounted.current = false; };
    }, []);

    useEffect(() => subscribeRemoteAuthState(user => setUid(user?.uid ?? null)), []);

    // Take the choice out of the address so a reload or a shared link does not replay it.
    useEffect(() => {
        if (!intent) return;
        const cleaned = stripPlanCheckoutParams(window.location.search);
        if (cleaned !== window.location.search) {
            window.history.replaceState(window.history.state, '', `${window.location.pathname}${cleaned}${window.location.hash}`);
        }
    }, [intent]);

    useEffect(() => {
        if (!intent || !uid || started.current) return;
        // One attempt per page. Not cancelled on effect cleanup: React's
        // development replay runs cleanup and setup again, and the guard above
        // would stop the second setup from starting over.
        started.current = true;
        const show = (next: Phase) => { if (mounted.current) setPhase(next); };
        void (async () => {
            show('opening');
            try {
                const subscription = await subscriptionService.getCurrentSubscription(true);
                if (!isUpgradeFrom(subscription.tier, intent)) {
                    clearPlanCheckoutIntent();
                    show('already');
                    return;
                }
                if (subscription.tier !== SubscriptionTier.FREE) {
                    // Already paying: change that plan on Stripe's billing page.
                    show('changing');
                    const portal = await subscriptionService.getCustomerPortalUrl(`${window.location.origin}/finance`);
                    clearPlanCheckoutIntent();
                    if (!portal.url) throw new Error('Billing returned no address.');
                    openCheckout(portal.url);
                    return;
                }
                const result = await subscriptionService.createCheckoutSession({
                    userId: uid,
                    tier: intent.tier,
                    billingPeriod: intent.billingPeriod,
                    successUrl: `${window.location.origin}/finance?session_id={CHECKOUT_SESSION_ID}`,
                    cancelUrl: `${window.location.origin}/finance`,
                });
                clearPlanCheckoutIntent();
                if (!result.checkoutUrl) throw new Error('Checkout returned no address.');
                openCheckout(result.checkoutUrl);
            } catch (error: unknown) {
                logger.warn('[PlanCheckoutIntent] Checkout did not open', error);
                clearPlanCheckoutIntent();
                show('failed');
            }
        })();
    }, [intent, uid, openCheckout]);

    if (!intent || dismissed || phase === 'waiting') return null;

    const planName = PLAN_NAMES[intent.tier];
    const cadence = intent.billingPeriod === 'annual' ? 'billed yearly' : 'billed monthly';
    const view = phase === 'opening'
        ? { title: `Opening checkout for ${planName}, ${cadence}`, body: 'You pay on Stripe\'s secure page. Nothing is charged until you confirm there.' }
        : phase === 'changing'
            ? { title: `Opening billing to change your plan to ${planName}`, body: 'Your account already pays for a plan, so you change it on Stripe\'s billing page. Nothing changes until you confirm there.' }
        : phase === 'already'
            ? { title: `Your account already has ${planName} or a higher plan`, body: 'Nothing was charged. You can change plans in Finance, under Subscription.' }
            : { title: 'Checkout did not open', body: `Nothing was charged. You can choose ${planName} in Finance, under Subscription.` };

    return (
        <div
            role="status"
            aria-live="polite"
            data-testid="plan-checkout-intent-notice"
            data-phase={phase}
            className="fixed left-1/2 top-4 z-[70] flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-start gap-2 rounded-lg border border-white/15 bg-neutral-900/95 px-3 py-2 text-gray-100 shadow-lg backdrop-blur"
        >
            {phase === 'opening' || phase === 'changing'
                ? <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" aria-hidden="true" />
                : phase === 'failed'
                    ? <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
                    : <Info size={14} className="mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">{view.title}</p>
                <p className="mt-0.5 text-xs opacity-80">{view.body}</p>
            </div>
            {phase !== 'opening' && phase !== 'changing' && (
                <button
                    type="button"
                    onClick={() => setDismissed(true)}
                    aria-label="Dismiss checkout notice"
                    className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/60"
                >
                    <X size={14} aria-hidden="true" />
                </button>
            )}
        </div>
    );
}
