import type Stripe from 'stripe';
import { HttpsError } from 'firebase-functions/v2/https';
import { calculateBillingTotal, isBillingPeriod, SubscriptionTier, TIER_CONFIGS, type BillingPeriod } from '../shared/subscription/SubscriptionTier';

export interface YearlyOffer {
  tier: SubscriptionTier;
  period: BillingPeriod;
  months: number;
  /** Charged every year: ten months of the monthly price. */
  yearlyCents: number;
}

/** Normalizes a checkout cadence, refusing anything but monthly and yearly. */
export function checkoutBillingPeriod(cadence: string): BillingPeriod {
  const period = cadence === 'yearly' ? 'annual' : cadence;
  if (!isBillingPeriod(period)) {
    throw new HttpsError('invalid-argument', 'Only monthly and yearly billing are offered.');
  }
  return period;
}

/** The yearly price for a plan, or null for monthly billing. */
export function yearlyOffer(tier: SubscriptionTier, cadence: string): YearlyOffer | null {
  const period = checkoutBillingPeriod(cadence);
  if (period === 'monthly') return null;
  const canonicalTier = tier === SubscriptionTier.PRO_MONTHLY || tier === SubscriptionTier.PRO_YEARLY
    ? SubscriptionTier.START : tier === SubscriptionTier.STUDIO ? SubscriptionTier.BUILD : tier;
  if (![SubscriptionTier.START, SubscriptionTier.BUILD, SubscriptionTier.SCALE].includes(canonicalTier)) {
    throw new HttpsError('invalid-argument', 'Unsupported yearly subscription tier');
  }
  const quote = calculateBillingTotal(TIER_CONFIGS[canonicalTier].price, period);
  return { tier: canonicalTier, period, months: quote.months, yearlyCents: quote.total * 100 };
}

/**
 * Refuses checkout unless the configured Stripe price charges exactly the
 * published yearly amount, every year, in USD.
 */
export function assertYearlyPrice(price: Stripe.Price, offer: YearlyOffer): void {
  const recurring = price.recurring;
  const yearly = recurring?.interval === 'year' && recurring.interval_count === 1
    || recurring?.interval === 'month' && recurring.interval_count === offer.months;
  if (!price.active || price.currency !== 'usd' || price.unit_amount !== offer.yearlyCents
    || price.billing_scheme !== 'per_unit' || price.transform_quantity || !yearly
    || recurring?.usage_type !== 'licensed') {
    throw new HttpsError('failed-precondition', 'Yearly billing is not set up yet. Please choose monthly billing.');
  }
}
