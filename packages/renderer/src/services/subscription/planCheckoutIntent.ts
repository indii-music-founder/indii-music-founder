import { SubscriptionTier, getTierOrder, type BillingPeriod } from '@/services/subscription/SubscriptionTier';

/**
 * A plan picked on the public pricing page (?plan=build&billing=annual).
 * Studio keeps it for this tab until the buyer is signed in, then opens
 * checkout for that plan once.
 */
export interface PlanCheckoutIntent {
    tier: SubscriptionTier.START | SubscriptionTier.BUILD | SubscriptionTier.SCALE;
    billingPeriod: BillingPeriod;
}

export const PLAN_CHECKOUT_INTENT_KEY = 'indii_plan_checkout_intent';
const PLAN_PARAMS = ['plan', 'billing'] as const;

const BUYABLE: Record<string, PlanCheckoutIntent['tier']> = {
    start: SubscriptionTier.START,
    build: SubscriptionTier.BUILD,
    scale: SubscriptionTier.SCALE,
};

function toBillingPeriod(value: string | null): BillingPeriod | null {
    if (value === null || value === '' || value === 'monthly') return 'monthly';
    if (value === 'annual' || value === 'yearly') return 'annual';
    return null;
}

function toIntent(plan: string | null | undefined, billing: string | null | undefined): PlanCheckoutIntent | null {
    const tier = plan ? BUYABLE[plan.toLowerCase()] : undefined;
    const billingPeriod = toBillingPeriod(billing ?? null);
    return tier && billingPeriod ? { tier, billingPeriod } : null;
}

/** Reads a plan choice from a query string. Anything but Start, Build or Scale is ignored. */
export function parsePlanCheckoutIntent(search: string): PlanCheckoutIntent | null {
    const params = new URLSearchParams(search);
    return toIntent(params.get('plan'), params.get('billing'));
}

/** Removes the plan choice from a query string and keeps every other parameter. */
export function stripPlanCheckoutParams(search: string): string {
    const params = new URLSearchParams(search);
    for (const key of PLAN_PARAMS) params.delete(key);
    const rest = params.toString();
    return rest ? `?${rest}` : '';
}

export function rememberPlanCheckoutIntent(intent: PlanCheckoutIntent): void {
    try {
        sessionStorage.setItem(PLAN_CHECKOUT_INTENT_KEY, JSON.stringify(intent));
    } catch {
        // Storage can be blocked; the choice then lasts only for this page load.
    }
}

export function readPlanCheckoutIntent(): PlanCheckoutIntent | null {
    try {
        const raw = sessionStorage.getItem(PLAN_CHECKOUT_INTENT_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as { tier?: string; billingPeriod?: string };
        return toIntent(parsed.tier, parsed.billingPeriod);
    } catch {
        return null;
    }
}

export function clearPlanCheckoutIntent(): void {
    try {
        sessionStorage.removeItem(PLAN_CHECKOUT_INTENT_KEY);
    } catch {
        // Nothing to clear when storage is blocked.
    }
}

/** True when the chosen plan is above the account's current plan. */
export function isUpgradeFrom(currentTier: SubscriptionTier | string | undefined, intent: PlanCheckoutIntent): boolean {
    const order = getTierOrder();
    const current = order.indexOf((currentTier ?? SubscriptionTier.FREE) as SubscriptionTier);
    // An older plan name is a paid plan; leave its change to the Subscription screen.
    if (current === -1) return false;
    return order.indexOf(intent.tier) > current;
}

export const PLAN_NAMES: Record<PlanCheckoutIntent['tier'], string> = {
    [SubscriptionTier.START]: 'Start',
    [SubscriptionTier.BUILD]: 'Build',
    [SubscriptionTier.SCALE]: 'Scale',
};
