import { describe, expect, it } from 'vitest';
import type Stripe from 'stripe';
import { assertYearlyPrice, checkoutBillingPeriod, yearlyOffer } from './yearlyPricing';
import { SubscriptionTier } from '../shared/subscription/SubscriptionTier';

function scaleYearlyPrice(): Stripe.Price {
  return {
    active: true, currency: 'usd', unit_amount: 110000, product: 'prod_scale', billing_scheme: 'per_unit', transform_quantity: null,
    livemode: false, recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' },
  } as Stripe.Price;
}
const offer = yearlyOffer(SubscriptionTier.SCALE, 'annual')!;

describe('yearly billing at ten months of the monthly price', () => {
  it.each([
    [SubscriptionTier.START, 22000],
    [SubscriptionTier.BUILD, 55000],
    [SubscriptionTier.SCALE, 110000],
  ] as const)('charges %s %i cents every year', (tier, yearlyCents) => {
    expect(yearlyOffer(tier, 'annual')).toMatchObject({ yearlyCents, months: 12 });
  });

  it('accepts a Stripe price that charges the yearly amount every year', () => {
    expect(() => assertYearlyPrice(scaleYearlyPrice(), offer)).not.toThrow();
  });

  it('normalizes the legacy aliases and leaves monthly billing alone', () => {
    expect(yearlyOffer(SubscriptionTier.PRO_YEARLY, 'yearly')).toMatchObject({ tier: SubscriptionTier.START, yearlyCents: 22000 });
    expect(yearlyOffer(SubscriptionTier.STUDIO, 'annual')).toMatchObject({ tier: SubscriptionTier.BUILD, yearlyCents: 55000 });
    expect(yearlyOffer(SubscriptionTier.START, 'monthly')).toBeNull();
  });

  it.each(['quarterly', 'six_month', 'six-month', 'forever'])('refuses %s billing', (cadence) => {
    expect(() => checkoutBillingPeriod(cadence)).toThrow('Only monthly and yearly billing are offered.');
    expect(() => yearlyOffer(SubscriptionTier.START, cadence)).toThrow('Only monthly and yearly billing are offered.');
  });

  it.each([
    // The old full-price yearly price that a first-year coupon used to discount.
    { unit_amount: 132000 },
    // Last year's 50%-off first-year amount.
    { unit_amount: 66000 },
    { currency: 'eur' }, { active: false },
    { recurring: { interval: 'month', interval_count: 1, usage_type: 'licensed' } },
    { recurring: { interval: 'year', interval_count: 1, usage_type: 'metered' } },
  ])('refuses a Stripe price that does not match: %j', (override) => {
    expect(() => assertYearlyPrice({ ...scaleYearlyPrice(), ...override } as Stripe.Price, offer))
      .toThrow('Yearly billing is not set up yet. Please choose monthly billing.');
  });
});
