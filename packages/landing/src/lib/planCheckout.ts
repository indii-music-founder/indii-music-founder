/**
 * A paid plan picked on the pricing section. It rides through sign-up or
 * log-in to Studio as ?plan=…&billing=…, and Studio opens checkout for it.
 */
export type BuyablePlan = 'start' | 'build' | 'scale';
export type PlanBilling = 'monthly' | 'annual';

const BUYABLE_PLANS: ReadonlySet<string> = new Set(['start', 'build', 'scale']);
const BILLINGS: ReadonlySet<string> = new Set(['monthly', 'annual']);

/** The plan and billing from a query string, or nothing when they are not a paid plan. */
export function readPlanCheckout(search: string): { plan: BuyablePlan; billing: PlanBilling } | null {
  const params = new URLSearchParams(search);
  const plan = params.get('plan')?.toLowerCase() ?? '';
  const billing = params.get('billing')?.toLowerCase() || 'monthly';
  if (!BUYABLE_PLANS.has(plan) || !BILLINGS.has(billing)) return null;
  return { plan: plan as BuyablePlan, billing: billing as PlanBilling };
}

/** Adds a valid plan choice from `search` to `params`. */
export function carryPlanCheckout(search: string, params: URLSearchParams): void {
  const choice = readPlanCheckout(search);
  if (!choice) return;
  params.set('plan', choice.plan);
  params.set('billing', choice.billing);
}

/** Where a paid plan's button goes: sign-up, keeping campaign tags and the choice. */
export function planSignupHref(plan: BuyablePlan, billing: PlanBilling, campaignSearch: string): string {
  const params = new URLSearchParams(campaignSearch);
  params.set('plan', plan);
  params.set('billing', billing);
  return `/signup?${params.toString()}`;
}
