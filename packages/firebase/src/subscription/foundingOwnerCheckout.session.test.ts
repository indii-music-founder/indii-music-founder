import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  customersCreate: vi.fn(),
  sessionsCreate: vi.fn(),
}));

function makeDocRef(path: string) {
  return {
    path,
    id: path.split('/').pop()!,
    get: async () => {
      const data = mocks.docs.get(path);
      return { exists: data !== undefined, id: path.split('/').pop()!, data: () => data };
    },
  };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => '__SERVER_TS__' },
  getFirestore: () => ({
    collection: (name: string) => ({
      doc: (id: string) => makeDocRef(`${name}/${id}`),
      get: async () => {
        const children = [...mocks.docs.entries()].filter(([key]) => key.startsWith(`${name}/`));
        return { size: children.length, docs: children.map(([, data]) => ({ data: () => data })) };
      },
    }),
  }),
}));

vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(public code: string, message: string) {
      super(message);
    }
  },
  onCall: (_opts: unknown, handler: unknown) => handler,
}));

vi.mock('firebase-functions/logger', () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

vi.mock('../stripe/config', () => ({
  stripe: {
    customers: { create: mocks.customersCreate },
    checkout: { sessions: { create: mocks.sessionsCreate } },
  },
  getPriceId: vi.fn().mockReturnValue('price_founder_2500'),
}));

vi.mock('../stripe/redirectAllowlist', () => ({
  assertAllowedStripeRedirectUrl: (url: string) => url,
}));

vi.mock('../config/secrets', () => ({ stripeSecretKey: {}, arcjetKey: {} }));

vi.mock('../functions/security/arcjet', () => ({
  protectAuthenticatedApiRequest: vi.fn().mockResolvedValue({ allowed: true }),
}));

vi.mock('../middleware/appCheck', () => ({
  validateAppCheckV2: vi.fn(),
  requireVerifiedEmailV2: (request: { auth: { uid: string } }) => request.auth.uid,
}));

import { createFoundingOwnerCheckout } from './foundingOwnerCheckout';

type Handler = (request: unknown) => Promise<{ checkoutUrl: string; sessionId: string }>;

describe('createFoundingOwnerCheckout session parameters', () => {
  beforeEach(() => {
    mocks.docs.clear();
    mocks.customersCreate.mockReset().mockResolvedValue({ id: 'cus_founder_1' });
    mocks.sessionsCreate.mockReset().mockResolvedValue({
      id: 'cs_founder_1',
      url: 'https://checkout.stripe.com/cs_founder_1',
    });
    mocks.docs.set('foundingArtistWaitlist/founder-uid', {
      email: 'artist@example.com',
      emailVerified: true,
      status: 'invited',
      queuePosition: 3,
    });
  });

  it('collects the buyer address for Stripe Tax, because the new customer has none', async () => {
    const result = await (createFoundingOwnerCheckout as unknown as Handler)({
      auth: { uid: 'founder-uid', token: { email: 'artist@example.com', email_verified: true } },
      data: {
        successUrl: 'https://app.indii.music/finance?payment=success&type=founder',
        cancelUrl: 'https://app.indii.music/founders-checkout',
      },
    });

    expect(result.sessionId).toBe('cs_founder_1');
    const customerParams = mocks.customersCreate.mock.calls[0][0] as Record<string, unknown>;
    expect(customerParams).not.toHaveProperty('address');
    expect(mocks.sessionsCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        customer: 'cus_founder_1',
        automatic_tax: { enabled: true },
        customer_update: { address: 'auto' },
        consent_collection: { terms_of_service: 'required' },
        custom_text: expect.objectContaining({
          terms_of_service_acceptance: { message: expect.stringContaining('All sales are final') },
        }),
      }),
    );
  });

  it('sells to a verified account that was never invited', async () => {
    mocks.docs.clear();
    const result = await (createFoundingOwnerCheckout as unknown as Handler)({
      auth: { uid: 'stranger-uid', token: { email: 'stranger@example.com', email_verified: true } },
      data: { successUrl: 'https://app.indii.music/finance', cancelUrl: 'https://app.indii.music/founders-checkout' },
    });
    expect(result.sessionId).toBe('cs_founder_1');
    expect(mocks.customersCreate).toHaveBeenCalledWith(expect.objectContaining({ email: 'stranger@example.com' }), expect.anything());
  });

  it('refuses before payment when the owner has set a seat limit and it is full', async () => {
    vi.stubEnv('FOUNDER_SEAT_LIMIT', '2');
    mocks.docs.set('founders/owner-uid', { seat: 1 });
    mocks.docs.set('founders/other-uid', { seat: 2 });
    await expect((createFoundingOwnerCheckout as unknown as Handler)({
      auth: { uid: 'founder-uid', token: { email: 'artist@example.com', email_verified: true } },
      data: { successUrl: 'https://app.indii.music/finance', cancelUrl: 'https://app.indii.music/founders-checkout' },
    })).rejects.toMatchObject({ code: 'resource-exhausted' });
    expect(mocks.sessionsCreate).not.toHaveBeenCalled();
    vi.unstubAllEnvs();
  });

  it('carries the utm tags saved at sign-up into the payment, and never lets them overwrite the seat fields', async () => {
    mocks.docs.set('users/founder-uid', {
      campaign: { utm_source: 'andrew-southworth', utm_medium: 'youtube', userId: 'attacker', type: 'one_time' },
    });

    await (createFoundingOwnerCheckout as unknown as Handler)({
      auth: { uid: 'founder-uid', token: { email: 'artist@example.com', email_verified: true } },
      data: {
        successUrl: 'https://app.indii.music/finance?payment=success&type=founder',
        cancelUrl: 'https://app.indii.music/founders-checkout',
      },
    });

    const params = mocks.sessionsCreate.mock.calls[0][0] as { metadata: Record<string, string> };
    expect(params.metadata).toMatchObject({
      utm_source: 'andrew-southworth',
      utm_medium: 'youtube',
      type: 'founder_seat',
      userId: 'founder-uid',
    });
  });
});
