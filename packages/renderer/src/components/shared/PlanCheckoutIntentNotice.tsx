import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Info, Loader2, X } from 'lucide-react';
import { useStore } from '@/core/store';
import { subscriptionService } from '@/services/subscription/SubscriptionService';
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

type Phase = 'waiting' | 'opening' | 'already' | 'failed';

/**
 * Opens checkout for a plan picked on the public pricing page.
 *
 * The pricing page sends a new buyer through sign-up with ?plan=…&billing=….
 * Studio keeps that choice for this tab, and once the buyer is signed in it
 * opens Stripe checkout for that plan one time. Nothing is charged here: the
 * buyer still pays on Stripe's page.
 */
function openCheckoutPage(url: string): void {
    window.location.assign(url);
}

export function PlanCheckoutIntentNotice({ openCheckout = openCheckoutPage }: { openCheckout?: (url: string) => void } = {}) {
    const uid = useStore(state => state.user?.uid ?? null);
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
        started.current = true;
        let cancelled = false;
        void (async () => {
            setPhase('opening');
            try {
                const subscription = await subscriptionService.getCurrentSubscription(true);
                if (cancelled) return;
                if (!isUpgradeFrom(subscription.tier, intent)) {
                    clearPlanCheckoutIntent();
                    setPhase('already');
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
                if (cancelled) return;
                if (!result.checkoutUrl) throw new Error('Checkout returned no address.');
                openCheckout(result.checkoutUrl);
            } catch (error: unknown) {
                logger.warn('[PlanCheckoutIntent] Checkout did not open', error);
                clearPlanCheckoutIntent();
                if (!cancelled) setPhase('failed');
            }
        })();
        return () => { cancelled = true; };
    }, [intent, uid, openCheckout]);

    if (!intent || dismissed || phase === 'waiting') return null;

    const planName = PLAN_NAMES[intent.tier];
    const cadence = intent.billingPeriod === 'annual' ? 'billed yearly' : 'billed monthly';
    const view = phase === 'opening'
        ? { title: `Opening checkout for ${planName}, ${cadence}`, body: 'You pay on Stripe\'s secure page. Nothing is charged until you confirm there.' }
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
            {phase === 'opening'
                ? <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" aria-hidden="true" />
                : phase === 'failed'
                    ? <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />
                    : <Info size={14} className="mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />}
            <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">{view.title}</p>
                <p className="mt-0.5 text-xs opacity-80">{view.body}</p>
            </div>
            {phase !== 'opening' && (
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
