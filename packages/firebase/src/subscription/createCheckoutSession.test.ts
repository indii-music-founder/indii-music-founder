/**
 * createCheckoutSession is the function that actually takes a paying
 * customer's money — this is the live, in-production subscription
 * revenue path. It must never let a caller create a checkout session on
 * behalf of a different user, never sell the FREE tier, never let a
 * client self-serve the manually-activated FOUNDER tier, and it must
 * reuse an existing Stripe customer rather than creating duplicates.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const mockPricesRetrieve = vi.fn();
  const mockCouponsRetrieve = vi.fn();
  const mockCustomersCreate = vi.fn();
  const mockSessionsCreate = vi.fn();
  const mockDocGet = vi.fn();
  const mockDocUpdate = vi.fn();
  const mockDoc = vi.fn(() => ({ get: mockDocGet, update: mockDocUpdate, ref: { update: mockDocUpdate } }));
  const mockCollection = vi.fn(() => ({ doc: mockDoc }));
  const mockDb = { collection: mockCollection };

  return { mockPricesRetrieve, mockCouponsRetrieve, mockCustomersCreate, mockSessionsCreate, mockDocGet, mockDocUpdate, mockDoc, mockCollection, mockDb };
});

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mocks.mockDb,
}));

vi.mock('firebase-functions/v2/https', () => ({
  onCall: (_opts: unknown, handler: unknown) => handler,
  HttpsError: class extends Error {
    code: string;
    constructor(code: string, message: string) {
      super(message);
      this.code = code;
    }
  },
}));

vi.mock('../stripe/config', () => ({
  stripe: {
    prices: { retrieve: mocks.mockPricesRetrieve },
    coupons: { retrieve: mocks.mockCouponsRetrieve },
    customers: { create: mocks.mockCustomersCreate },
    checkout: { sessions: { create: mocks.mockSessionsCreate } },
  },
  getPriceId: vi.fn(() => 'price_test_pro_monthly'),
}));

vi.mock('../config/secrets', () => ({
  stripeSecretKey: {},
  arcjetKey: {},
}));

function makeRequest(overrides: Partial<{
  userId: string;
  tier: string;
  billingPeriod: string;
  authUid: string;
  successUrl: string;
  cancelUrl: string;
}> = {}) {
  return {
    data: {
      userId: overrides.userId ?? 'user-123',
      tier: overrides.tier ?? 'pro_monthly',
      ...(overrides.billingPeriod ? { billingPeriod: overrides.billingPeriod } : {}),
      successUrl: overrides.successUrl ?? 'https://indii.music/success',
      cancelUrl: overrides.cancelUrl ?? 'https://indii.music/cancel',
    },
    auth: { uid: overrides.authUid ?? 'user-123', token: { email: 'artist@indii.music' } },
  };
}

describe('createCheckoutSession', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.mockDocGet.mockResolvedValue({ exists: false });
    for (const cadence of ['START_QUARTERLY', 'BUILD_SIX_MONTH', 'SCALE_ANNUAL']) {
      vi.stubEnv(`STRIPE_COUPON_${cadence}_INTRO`, `coupon_${cadence}`);
    }
  });

  it('rejects a request whose userId does not match the authenticated caller', async () => {
    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ userId: 'user-123', authUid: 'a-different-user' });

    await expect(
      (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(request)
    ).rejects.toMatchObject({ code: 'unauthenticated' });

    expect(mocks.mockSessionsCreate).not.toHaveBeenCalled();
    expect(mocks.mockCustomersCreate).not.toHaveBeenCalled();
  });

  it('rejects checkout for the FREE tier — there is nothing to charge for', async () => {
    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ tier: 'free' });

    await expect(
      (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(request)
    ).rejects.toMatchObject({ code: 'invalid-argument' });

    expect(mocks.mockSessionsCreate).not.toHaveBeenCalled();
  });

  it('rejects checkout for the FOUNDER tier — that seat is activated manually by an admin, never self-serve', async () => {
    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ tier: 'founder' });

    await expect(
      (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(request)
    ).rejects.toMatchObject({ code: 'invalid-argument' });

    expect(mocks.mockSessionsCreate).not.toHaveBeenCalled();
  });

  it('creates a real subscription checkout session for a new customer and returns the checkout URL', async () => {
    mocks.mockCustomersCreate.mockResolvedValue({ id: 'cus_new_customer' });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_test_123', url: 'https://checkout.stripe.com/cs_test_123' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ tier: 'pro_monthly' });

    const result = await (createCheckoutSession as unknown as (req: unknown) => Promise<{ checkoutUrl: string; sessionId: string }>)(request);

    expect(result).toEqual({ checkoutUrl: 'https://checkout.stripe.com/cs_test_123', sessionId: 'cs_test_123' });
    expect(mocks.mockCustomersCreate).toHaveBeenCalledWith(
      expect.objectContaining({ email: 'artist@indii.music', metadata: { userId: 'user-123' } }),
      { idempotencyKey: 'create_customer_user-123' }
    );
    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        mode: 'subscription',
        customer: 'cus_new_customer',
        client_reference_id: 'user-123',
        line_items: [{ price: 'price_test_pro_monthly', quantity: 1 }],
        // Stripe Tax refuses an address-less customer unless Checkout saves the address.
        automatic_tax: { enabled: true },
        customer_update: { address: 'auto' },
      })
    );
  });

  it('reuses an existing Stripe customer instead of creating a duplicate', async () => {
    mocks.mockDocGet.mockResolvedValue({
      exists: true,
      data: () => ({ stripeCustomerId: 'cus_existing_customer' }),
      ref: { update: mocks.mockDocUpdate },
    });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_test_456', url: 'https://checkout.stripe.com/cs_test_456' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ tier: 'pro_monthly' });

    await (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(request);

    expect(mocks.mockCustomersCreate).not.toHaveBeenCalled();
    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({ customer: 'cus_existing_customer', customer_update: { address: 'auto' } })
    );
  });

  it('carries the utm tags saved at sign-up into the session metadata', async () => {
    mocks.mockDocGet.mockResolvedValue({
      exists: true,
      data: () => ({ stripeCustomerId: 'cus_existing_customer', campaign: { utm_source: 'meta', utm_campaign: 'calc', tier: 'scale' } }),
      ref: { update: mocks.mockDocUpdate },
    });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_attr', url: 'https://checkout.stripe.com/cs_attr' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    await (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(makeRequest({ tier: 'pro_monthly' }));

    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({ utm_source: 'meta', utm_campaign: 'calc', userId: 'user-123', tier: 'pro_monthly' }),
      })
    );
  });

  it('clamps client-supplied trialDays to the server-side maximum', async () => {
    const { createCheckoutSession } = await import('./createCheckoutSession');
    mocks.mockSessionsCreate.mockResolvedValueOnce({ url: 'https://checkout.stripe.com/x', id: 'cs_trial' });
    const request = makeRequest();
    (request.data as Record<string, unknown>).trialDays = 3650; // abusive client value

    await (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(request);

    expect(mocks.mockSessionsCreate).toHaveBeenCalledTimes(1);
    const params = mocks.mockSessionsCreate.mock.calls[0]![0] as {
      subscription_data?: { trial_period_days?: number };
    };
    expect(params.subscription_data?.trial_period_days).toBe(14);
  });

  it('creates checkout session for Start tier with quarterly billing and passes billingPeriod in metadata', async () => {
    mocks.mockPricesRetrieve.mockResolvedValue({ active: true, currency: 'usd', unit_amount: 6600, product: 'prod_plan', billing_scheme: 'per_unit', livemode: false, recurring: { interval: 'month', interval_count: 3, usage_type: 'licensed' } });
    mocks.mockCouponsRetrieve.mockResolvedValue({ valid: true, duration: 'once', currency: 'usd', amount_off: 1000, percent_off: null, livemode: false });
    mocks.mockCustomersCreate.mockResolvedValue({ id: 'cus_quarterly_customer' });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_qtr_123', url: 'https://checkout.stripe.com/cs_qtr_123' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ tier: 'start', billingPeriod: 'quarterly' });

    const result = await (createCheckoutSession as unknown as (req: unknown) => Promise<{ checkoutUrl: string; sessionId: string }>)(request);

    expect(result).toEqual({ checkoutUrl: 'https://checkout.stripe.com/cs_qtr_123', sessionId: 'cs_qtr_123' });
    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { userId: 'user-123', tier: 'start', billingPeriod: 'quarterly' },
      })
    );
  });

  it('creates checkout session for Build tier with six-month billing', async () => {
    mocks.mockPricesRetrieve.mockResolvedValue({ active: true, currency: 'usd', unit_amount: 33000, product: 'prod_plan', billing_scheme: 'per_unit', livemode: false, recurring: { interval: 'month', interval_count: 6, usage_type: 'licensed' } });
    mocks.mockCouponsRetrieve.mockResolvedValue({ valid: true, duration: 'once', currency: 'usd', amount_off: 9900, percent_off: null, livemode: false });
    mocks.mockCustomersCreate.mockResolvedValue({ id: 'cus_six_mo_customer' });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_6mo_123', url: 'https://checkout.stripe.com/cs_6mo_123' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ tier: 'build', billingPeriod: 'six_month' });

    await (createCheckoutSession as unknown as (req: unknown) => Promise<{ checkoutUrl: string; sessionId: string }>)(request);

    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { userId: 'user-123', tier: 'build', billingPeriod: 'six_month' },
      })
    );
  });

  it('creates checkout session for Scale tier with annual billing', async () => {
    mocks.mockPricesRetrieve.mockResolvedValue({ active: true, currency: 'usd', unit_amount: 132000, product: 'prod_plan', billing_scheme: 'per_unit', livemode: false, recurring: { interval: 'month', interval_count: 12, usage_type: 'licensed' } });
    mocks.mockCouponsRetrieve.mockResolvedValue({ valid: true, duration: 'once', currency: 'usd', amount_off: 66000, percent_off: null, livemode: false });
    mocks.mockCustomersCreate.mockResolvedValue({ id: 'cus_annual_customer' });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_ann_123', url: 'https://checkout.stripe.com/cs_ann_123' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    const request = makeRequest({ tier: 'scale', billingPeriod: 'annual' });

    await (createCheckoutSession as unknown as (req: unknown) => Promise<{ checkoutUrl: string; sessionId: string }>)(request);

    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { userId: 'user-123', tier: 'scale', billingPeriod: 'annual' },
        discounts: [{ coupon: 'coupon_SCALE_ANNUAL' }],
        subscription_data: { metadata: expect.objectContaining({ introductoryOffer: 'first_prepaid_term_v1' }) },
      })
    );
    expect(mocks.mockSessionsCreate.mock.calls.at(-1)?.[0]).not.toHaveProperty('allow_promotion_codes');
  });

  it('refuses checkout before customer creation when the configured offer is missing', async () => {
    vi.stubEnv('STRIPE_COUPON_SCALE_ANNUAL_INTRO', '');
    const { createCheckoutSession } = await import('./createCheckoutSession');
    await expect((createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(
      makeRequest({ tier: 'scale', billingPeriod: 'annual' })
    )).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mocks.mockSessionsCreate).not.toHaveBeenCalled();
    expect(mocks.mockCustomersCreate).not.toHaveBeenCalled();
  });

  it('refuses a stale Stripe price rather than charging more than the advertised first term', async () => {
    mocks.mockPricesRetrieve.mockResolvedValue({ active: true, currency: 'usd', unit_amount: 105600 });
    mocks.mockCouponsRetrieve.mockResolvedValue({ valid: true, duration: 'forever', percent_off: 20 });
    const { createCheckoutSession } = await import('./createCheckoutSession');
    await expect((createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(
      makeRequest({ tier: 'scale', billingPeriod: 'annual' })
    )).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mocks.mockSessionsCreate).not.toHaveBeenCalled();
    expect(mocks.mockCustomersCreate).not.toHaveBeenCalled();
  });

  it('rejects an anonymous or unverified user', async () => {
    const { createCheckoutSession } = await import('./createCheckoutSession');
    const anonymousRequest = {
      ...makeRequest(),
      auth: { uid: 'user-123', token: { email: 'anon@indii.music', firebase: { sign_in_provider: 'anonymous' } } },
    };

    await expect(
      (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(anonymousRequest),
    ).rejects.toThrow('A verified signed-in user is required');

    const unverifiedRequest = {
      ...makeRequest(),
      auth: { uid: 'user-123', token: { email: 'anon@indii.music', email_verified: false } },
    };

    await expect(
      (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(unverifiedRequest),
    ).rejects.toThrow('A verified signed-in user is required');
  });
});
