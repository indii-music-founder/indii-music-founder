/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * Firebase Cloud Function: Create Stripe Checkout Session
 *
 * Creates a Stripe checkout session for subscription purchase or upgrade.
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getFirestore } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { stripe, getPriceId } from '../stripe/config';
import { yearlyOffer, assertYearlyPrice } from '../stripe/yearlyPricing';
import { assertAllowedStripeRedirectUrl } from '../stripe/redirectAllowlist';
import Stripe from 'stripe';
import { CheckoutSessionParams, CheckoutSessionResponse } from '../shared/subscription/types';
import { Subscription, SubscriptionTier } from '../shared/subscription/types';
import { stripeSecretKey, arcjetKey } from '../config/secrets';
import { protectAuthenticatedApiRequest } from '../functions/security/arcjet';
import { validateAppCheckV2 } from '../middleware/appCheck';
import { readCheckoutAttribution } from './checkoutAttribution';

/** Stripe states in which an existing subscription still bills the buyer. */
const LIVE_SUBSCRIPTION_STATUSES = new Set<Subscription['status']>(['active', 'trialing', 'past_due', 'incomplete']);

export const createCheckoutSession = onCall({
  secrets: [stripeSecretKey, arcjetKey],
  timeoutSeconds: 60,
  memory: '512MiB',
  enforceAppCheck: false,
}, async (request) => {
  const { userId, tier, billingPeriod, successUrl, cancelUrl, customerEmail, trialDays } = request.data as CheckoutSessionParams;

  if (!userId || userId !== request.auth?.uid) {
    throw new HttpsError('unauthenticated', 'Unauthorized');
  }

  if (request.auth?.token?.email_verified === false || request.auth?.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'A verified signed-in user is required to create a checkout session.');
  }

  validateAppCheckV2(request);

  if (request.rawRequest) {
    const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
      userId,
      policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
      operationId: `create-checkout-session:${randomUUID()}`,
    });
    if (!protection.allowed) {
      throw new HttpsError(
        protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
        protection.message,
      );
    }
  }

  if (tier === SubscriptionTier.FREE) {
    throw new HttpsError('invalid-argument', 'Cannot create checkout session for free tier');
  }

  if (tier === SubscriptionTier.FOUNDER) {
    throw new HttpsError('invalid-argument', 'Founder passes must be activated manually via admin.');
  }

  const validatedSuccessUrl = assertAllowedStripeRedirectUrl(successUrl, 'successUrl');
  const validatedCancelUrl = assertAllowedStripeRedirectUrl(cancelUrl, 'cancelUrl');

  try {
    // Only monthly and yearly billing are offered; validate before any lookup.
    const cadence = billingPeriod ?? (tier === SubscriptionTier.PRO_YEARLY ? 'annual' : 'monthly');
    const offer = yearlyOffer(tier, cadence);
    const priceId = getPriceId(tier, cadence === 'yearly' ? 'annual' : cadence);

    if (!priceId) {
      throw new HttpsError('failed-precondition', `No Stripe price configured for tier: ${tier} (${cadence})`);
    }

    if (offer) {
      // Yearly is ten months' price every year; refuse a stale Stripe price
      // rather than charge a different amount.
      assertYearlyPrice(await stripe.prices.retrieve(priceId), offer);
    }

    const db = getFirestore();

    // Get or create Stripe customer
    const subscriptionDoc = await db.collection('subscriptions').doc(userId).get();
    let stripeCustomerId: string;

    if (subscriptionDoc.exists) {
      const subscription = subscriptionDoc.data() as Subscription;
      // A new Checkout always starts a new subscription, and the webhook would
      // then point the account at it while the old one keeps billing. An
      // account that already pays changes its plan on the billing page.
      if (subscription.stripeSubscriptionId && LIVE_SUBSCRIPTION_STATUSES.has(subscription.status)) {
        throw new HttpsError(
          'failed-precondition',
          'This account already has a paid plan. Change it from Manage billing so you are not billed twice.',
        );
      }
      if (subscription.stripeCustomerId) {
        stripeCustomerId = subscription.stripeCustomerId;
      } else {
        // Create new Stripe customer
        const customer = await stripe.customers.create({
          email: customerEmail || request.auth?.token?.email,
          metadata: { userId }
        }, { idempotencyKey: `create_customer_${userId}` });
        stripeCustomerId = customer.id;

        // Update subscription with Stripe customer ID
        await subscriptionDoc.ref.update({ stripeCustomerId });
      }
    } else {
      // Create new Stripe customer for new user
      const customer = await stripe.customers.create({
        email: customerEmail || request.auth?.token?.email,
        metadata: { userId }
      }, { idempotencyKey: `create_customer_${userId}` });
      stripeCustomerId = customer.id;
    }

    // Which creator, ad or post brought this buyer (utm tags saved at sign-up).
    const attribution = await readCheckoutAttribution(db, userId);

    // Build checkout session parameters
    const sessionParams: Stripe.Checkout.SessionCreateParams = {
      mode: 'subscription',
      payment_method_types: ['card'],
      customer: stripeCustomerId,
      line_items: [
        {
          price: priceId,
          quantity: 1
        }
      ],
      success_url: validatedSuccessUrl,
      cancel_url: validatedCancelUrl,
      metadata: { ...attribution, userId, tier, billingPeriod: cadence },
      subscription_data: { metadata: { ...attribution, userId, tier, billingPeriod: cadence } },
      // Yearly already costs ten months' price, so promotion codes apply to
      // monthly billing only.
      ...(offer ? {} : { allow_promotion_codes: true }),
      // Stripe Tax needs the buyer's address. The customer above is created
      // without one, so Checkout must collect it and save it to the customer;
      // otherwise Stripe refuses the session in live mode.
      automatic_tax: { enabled: true },
      customer_update: { address: 'auto' },
      client_reference_id: userId
    };

    // Add trial period if specified.
    // SECURITY: trialDays previously came straight from the client — any user
    // could mint an arbitrarily long free trial. Clamp to a server-side max
    // regardless of what the client sends.
    const SERVER_MAX_TRIAL_DAYS = 14;
    if (trialDays && trialDays > 0) {
      sessionParams.subscription_data = {
        ...sessionParams.subscription_data,
        trial_period_days: Math.min(Math.floor(trialDays), SERVER_MAX_TRIAL_DAYS),
        metadata: { ...sessionParams.subscription_data?.metadata, userId, tier, billingPeriod: cadence }
      };
    }

    // Create checkout session
    const session = await stripe.checkout.sessions.create(sessionParams);

    const response: CheckoutSessionResponse = {
      checkoutUrl: session.url || '',
      sessionId: session.id
    };

    return response;
  } catch (error: any) {
    if (error instanceof HttpsError) {
      throw error;
    }
    console.error('[createCheckoutSession] Error:', error);
    throw new HttpsError('internal', error.message || 'Failed to create checkout session');
  }
});
