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
  const mockCustomersCreate = vi.fn();
  const mockSessionsCreate = vi.fn();
  const mockDocGet = vi.fn();
  const mockDocUpdate = vi.fn();
  const mockDoc = vi.fn(() => ({ get: mockDocGet, update: mockDocUpdate, ref: { update: mockDocUpdate } }));
  const mockCollection = vi.fn(() => ({ doc: mockDoc }));
  const mockDb = { collection: mockCollection };

  return { mockPricesRetrieve, mockCustomersCreate, mockSessionsCreate, mockDocGet, mockDocUpdate, mockDoc, mockCollection, mockDb };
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

  it('refuses a second subscription for an account that already pays', async () => {
    mocks.mockDocGet.mockResolvedValue({
      exists: true,
      data: () => ({ stripeCustomerId: 'cus_existing_customer', stripeSubscriptionId: 'sub_live', status: 'active', tier: 'pro_monthly' }),
      ref: { update: mocks.mockDocUpdate },
    });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    await expect((createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(makeRequest({ tier: 'pro_monthly' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(mocks.mockSessionsCreate).not.toHaveBeenCalled();
  });

  it('lets an account whose old subscription ended buy again', async () => {
    mocks.mockDocGet.mockResolvedValue({
      exists: true,
      data: () => ({ stripeCustomerId: 'cus_existing_customer', stripeSubscriptionId: 'sub_old', status: 'canceled' }),
      ref: { update: mocks.mockDocUpdate },
    });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_again', url: 'https://checkout.stripe.com/cs_again' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    await (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(makeRequest({ tier: 'pro_monthly' }));

    expect(mocks.mockSessionsCreate).toHaveBeenCalledTimes(1);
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

  it.each(['quarterly', 'six_month', 'six-month'])('refuses %s billing before any Stripe call', async (billingPeriod) => {
    const { createCheckoutSession } = await import('./createCheckoutSession');
    await expect((createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(
      makeRequest({ tier: 'start', billingPeriod })
    )).rejects.toMatchObject({ code: 'invalid-argument', message: 'Only monthly and yearly billing are offered.' });
    expect(mocks.mockPricesRetrieve).not.toHaveBeenCalled();
    expect(mocks.mockCustomersCreate).not.toHaveBeenCalled();
    expect(mocks.mockSessionsCreate).not.toHaveBeenCalled();
  });

  it('sells Scale yearly at ten months of the monthly price, with no first-year coupon', async () => {
    mocks.mockPricesRetrieve.mockResolvedValue({ active: true, currency: 'usd', unit_amount: 110000, product: 'prod_plan', billing_scheme: 'per_unit', livemode: false, recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' } });
    mocks.mockCustomersCreate.mockResolvedValue({ id: 'cus_annual_customer' });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_ann_123', url: 'https://checkout.stripe.com/cs_ann_123' });

    const { createCheckoutSession } = await import('./createCheckoutSession');
    await (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(makeRequest({ tier: 'scale', billingPeriod: 'annual' }));

    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: { userId: 'user-123', tier: 'scale', billingPeriod: 'annual' },
        subscription_data: { metadata: { userId: 'user-123', tier: 'scale', billingPeriod: 'annual' } },
      })
    );
    const params = mocks.mockSessionsCreate.mock.calls.at(-1)?.[0];
    expect(params).not.toHaveProperty('discounts');
    expect(params).not.toHaveProperty('allow_promotion_codes');
  });

  it('lets monthly buyers use promotion codes', async () => {
    mocks.mockCustomersCreate.mockResolvedValue({ id: 'cus_monthly' });
    mocks.mockSessionsCreate.mockResolvedValue({ id: 'cs_month', url: 'https://checkout.stripe.com/cs_month' });
    const { createCheckoutSession } = await import('./createCheckoutSession');
    await (createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(makeRequest({ tier: 'start', billingPeriod: 'monthly' }));
    expect(mocks.mockPricesRetrieve).not.toHaveBeenCalled();
    expect(mocks.mockSessionsCreate).toHaveBeenCalledWith(expect.objectContaining({ allow_promotion_codes: true }));
  });

  it.each([
    ['the old full-price yearly price', 132000],
    ['the old half-price first year', 66000],
  ])('refuses yearly checkout while Stripe still holds %s', async (_label, unitAmount) => {
    mocks.mockPricesRetrieve.mockResolvedValue({ active: true, currency: 'usd', unit_amount: unitAmount, product: 'prod_plan', billing_scheme: 'per_unit', livemode: false, recurring: { interval: 'year', interval_count: 1, usage_type: 'licensed' } });
    const { createCheckoutSession } = await import('./createCheckoutSession');
    await expect((createCheckoutSession as unknown as (req: unknown) => Promise<unknown>)(
      makeRequest({ tier: 'scale', billingPeriod: 'annual' })
    )).rejects.toMatchObject({ code: 'failed-precondition', message: 'Yearly billing is not set up yet. Please choose monthly billing.' });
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
