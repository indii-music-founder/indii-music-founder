# Yearly pricing

Policy decided 2026-12-11 (pricing and payments plan): plans are sold monthly or
yearly, nothing else. Yearly costs ten months of the monthly price, every year,
so the price at renewal is the same as the price paid up front. There are no
first-term coupons. The quarterly and six-month options, the 15/30/50 percent
first-term discounts and their coupons were removed.

| Plan | Monthly | Yearly (every year) |
| --- | ---: | ---: |
| Start | $22 | $220 |
| Build | $55 | $550 |
| Scale | $110 | $1,100 |

Totals are whole USD before tax. Customer-entered promotion codes are allowed on
monthly checkout only.

## Where it lives in code

- Billing math: `calculateBillingTotal` in
  `packages/firebase/src/shared/subscription/SubscriptionTier.ts` and the renderer
  copy in `packages/renderer/src/services/subscription/SubscriptionTier.ts`.
- Checkout guard: `packages/firebase/src/stripe/yearlyPricing.ts`. Before a yearly
  checkout session is created, the configured Stripe price must be active, USD,
  licensed, per unit, recurring every year (or every 12 months) and exactly the
  yearly amount above. Anything else is refused with "Yearly billing is not set up
  yet. Please choose monthly billing." and no customer is charged.
- Quarterly and six-month requests are refused with "Only monthly and yearly
  billing are offered."

## Stripe setup before yearly checkout works

The `STRIPE_PRICE_{START|BUILD|SCALE}_ANNUAL` prices set in
`.github/workflows/deploy.yml` on 2026-12-11 still point at the old full-price
yearly prices ($264, $660 and $1,320), so yearly checkout is refused until new
prices exist. The owner creates three recurring yearly USD prices in the live
Stripe account (22000, 55000 and 110000 cents) on the existing Start, Build and
Scale products, and the three `_ANNUAL` IDs in `deploy.yml` are replaced with them.
Never move existing subscriptions to the new prices as part of this change.

Structural tests cover these paths; they do not prove a live charge or renewal.
