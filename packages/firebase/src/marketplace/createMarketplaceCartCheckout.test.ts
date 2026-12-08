/**
 * ISSUE-1769: the cart checkout must price every line on the server, reserve
 * the whole cart or nothing, and give the stock back if checkout cannot start.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createMarketplaceFakeFirestore, INCREMENT, SERVER_TIMESTAMP } from './__tests__/marketplaceFakeFirestore';

const state = vi.hoisted(() => ({
  fake: null as ReturnType<typeof import('./__tests__/marketplaceFakeFirestore').createMarketplaceFakeFirestore> | null,
  sessionsCreate: vi.fn(),
  sessionsExpire: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => state.fake!.firestore,
  FieldValue: {
    serverTimestamp: () => '__serverTimestamp',
    increment: (n: number) => ({ __increment: n }),
  },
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
vi.mock('firebase-functions', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock('../stripe/config', () => ({
  stripe: { checkout: { sessions: { create: state.sessionsCreate, expire: state.sessionsExpire } } },
}));
vi.mock('../config/secrets', () => ({
  stripeSecretKey: { value: vi.fn(() => 'sk_test_mock') },
  arcjetKey: { value: vi.fn(() => 'ajkey_test_mock') },
}));

import { createMarketplaceCartCheckout, parseCartLines, MAX_CART_LINES } from './createMarketplaceCartCheckout';

type Call = (request: { data: unknown; auth?: { uid: string; token?: Record<string, unknown> } }) => Promise<{ checkoutUrl: string; sessionId: string }>;
const call = createMarketplaceCartCheckout as unknown as Call;
const URLS = { successUrl: 'https://indii.music/marketplace?checkout=success&purchase_session={CHECKOUT_SESSION_ID}', cancelUrl: 'https://indii.music/marketplace?checkout=cancel' };
const buyer = { uid: 'buyer-1', token: { email: 'buyer@example.com' } };

function fake() {
  return state.fake!;
}

function seedProducts() {
  fake().seed('products/beat', { isActive: true, sellerId: 'seller-a', title: 'Beat Pack', price: 1500, currency: 'USD', inventory: 5 });
  fake().seed('products/shirt', { isActive: true, sellerId: 'seller-b', title: 'Tour Shirt', price: 2500, currency: 'usd', inventory: 2 });
  fake().seed('products/stems', { isActive: true, sellerId: 'seller-a', title: 'Stems', price: 900, currency: 'USD' });
}

describe('parseCartLines', () => {
  it('keeps only product ids and whole quantities', () => {
    expect(parseCartLines([{ productId: 'beat', quantity: 2, price: 1, title: 'x' }])).toEqual([{ productId: 'beat', quantity: 2 }]);
  });

  it('refuses an empty, oversized, duplicated or malformed cart', () => {
    for (const bad of [
      undefined,
      [],
      Array.from({ length: MAX_CART_LINES + 1 }, (_, i) => ({ productId: `p${i}`, quantity: 1 })),
      [{ productId: 'beat', quantity: 1 }, { productId: 'beat', quantity: 1 }],
      [{ productId: 'beat', quantity: 0 }],
      [{ productId: 'beat', quantity: 1.5 }],
      [{ productId: 'beat', quantity: 11 }],
      [{ productId: 'a/b', quantity: 1 }],
      [{ quantity: 1 }],
    ]) {
      expect(() => parseCartLines(bad)).toThrow(expect.objectContaining({ code: 'invalid-argument' }));
    }
  });
});

describe('createMarketplaceCartCheckout', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    state.fake = createMarketplaceFakeFirestore();
    seedProducts();
    state.sessionsCreate.mockResolvedValue({ id: 'cs_test_cart', url: 'https://checkout.stripe.com/c/cs_test_cart' });
    state.sessionsExpire.mockResolvedValue({});
  });

  it('refuses a signed-out or anonymous buyer', async () => {
    await expect(call({ data: { items: [{ productId: 'beat', quantity: 1 }], ...URLS } }))
      .rejects.toThrow(expect.objectContaining({ code: 'unauthenticated' }));
    await expect(call({ data: { items: [{ productId: 'beat', quantity: 1 }], ...URLS }, auth: { uid: 'anon', token: { firebase: { sign_in_provider: 'anonymous' } } } }))
      .rejects.toThrow(expect.objectContaining({ code: 'unauthenticated' }));
  });

  it('prices every line from the product records, reserves the whole cart, and binds it to the Stripe session', async () => {
    const result = await call({
      data: { items: [{ productId: 'beat', quantity: 2, price: 1 }, { productId: 'shirt', quantity: 1, price: 1 }], ...URLS },
      auth: buyer,
    });
    expect(result).toEqual({ checkoutUrl: 'https://checkout.stripe.com/c/cs_test_cart', sessionId: 'cs_test_cart' });

    const session = state.sessionsCreate.mock.calls[0][0];
    expect(session.line_items).toEqual([
      { price_data: { currency: 'usd', unit_amount: 1500, product_data: { name: 'Beat Pack' } }, quantity: 2 },
      { price_data: { currency: 'usd', unit_amount: 2500, product_data: { name: 'Tour Shirt' } }, quantity: 1 },
    ]);
    expect(session.metadata.type).toBe('marketplace_cart');
    expect(session.success_url).toBe(URLS.successUrl);

    expect(fake().get('products/beat')!.inventory).toBe(3);
    expect(fake().get('products/shirt')!.inventory).toBe(1);

    const [cart] = fake().under('marketplace_carts');
    expect(cart.data).toMatchObject({ buyerId: 'buyer-1', totalCents: 5500, currency: 'USD', status: 'reserved', stripeSessionId: 'cs_test_cart' });
    expect(session.metadata.cartId).toBe(cart.id);

    const reservations = fake().under('marketplace_reservations');
    expect(reservations).toHaveLength(2);
    expect(reservations.map(r => r.data)).toEqual(expect.arrayContaining([
      expect.objectContaining({ productId: 'beat', sellerId: 'seller-a', quantity: 2, unitPriceCents: 1500, priceCents: 3000, cartId: cart.id, status: 'reserved', stripeSessionId: 'cs_test_cart' }),
      expect.objectContaining({ productId: 'shirt', sellerId: 'seller-b', quantity: 1, unitPriceCents: 2500, priceCents: 2500, cartId: cart.id, status: 'reserved', stripeSessionId: 'cs_test_cart' }),
    ]));
    expect((cart.data as { reservationIds: string[] }).reservationIds.sort()).toEqual(reservations.map(r => r.id).sort());
  });

  it('reserves nothing when any line is short of stock, and never reaches Stripe', async () => {
    await expect(call({ data: { items: [{ productId: 'beat', quantity: 1 }, { productId: 'shirt', quantity: 3 }], ...URLS }, auth: buyer }))
      .rejects.toThrow(expect.objectContaining({ code: 'failed-precondition', message: 'Only 2 of "Tour Shirt" left.' }));
    expect(fake().get('products/beat')!.inventory).toBe(5);
    expect(fake().under('marketplace_reservations')).toHaveLength(0);
    expect(fake().under('marketplace_carts')).toHaveLength(0);
    expect(state.sessionsCreate).not.toHaveBeenCalled();
  });

  it('refuses a missing, inactive, own, unpriced or other-currency item', async () => {
    fake().seed('products/old', { isActive: false, sellerId: 'seller-a', title: 'Old', price: 100, currency: 'USD' });
    fake().seed('products/mine', { isActive: true, sellerId: 'buyer-1', title: 'Mine', price: 100, currency: 'USD' });
    fake().seed('products/free', { isActive: true, sellerId: 'seller-a', title: 'Free', price: 0, currency: 'USD' });
    fake().seed('products/euro', { isActive: true, sellerId: 'seller-a', title: 'Euro', price: 100, currency: 'EUR' });
    const cases: Array<[string, string]> = [['gone', 'not-found'], ['old', 'failed-precondition'], ['mine', 'failed-precondition'], ['free', 'failed-precondition'], ['euro', 'failed-precondition']];
    for (const [productId, code] of cases) {
      await expect(call({ data: { items: [{ productId: 'beat', quantity: 1 }, { productId, quantity: 1 }], ...URLS }, auth: buyer }))
        .rejects.toThrow(expect.objectContaining({ code }));
    }
    expect(fake().get('products/beat')!.inventory).toBe(5);
    expect(state.sessionsCreate).not.toHaveBeenCalled();
  });

  it('rejects return addresses outside indii', async () => {
    await expect(call({ data: { items: [{ productId: 'beat', quantity: 1 }], successUrl: 'https://evil.example.net/x', cancelUrl: URLS.cancelUrl }, auth: buyer }))
      .rejects.toThrow(expect.objectContaining({ code: 'invalid-argument' }));
  });

  it('gives every line back when Stripe cannot create the session', async () => {
    state.sessionsCreate.mockRejectedValueOnce(new Error('stripe down'));
    await expect(call({ data: { items: [{ productId: 'beat', quantity: 2 }, { productId: 'stems', quantity: 1 }], ...URLS }, auth: buyer }))
      .rejects.toThrow(expect.objectContaining({ code: 'internal' }));

    expect(fake().get('products/beat')!.inventory).toBe(5);
    expect(fake().get('products/stems')!.inventory).toBeUndefined();
    expect(fake().under('marketplace_reservations').every(r => r.data.status === 'released')).toBe(true);
    expect(fake().under('marketplace_carts')[0].data).toMatchObject({ status: 'released', releasedReason: 'checkout_creation_failed' });
  });

  it('closes the Stripe session and gives the stock back when the cart cannot be bound to it', async () => {
    const original = fake().firestore.batch;
    fake().firestore.batch = () => ({ ...original(), commit: async () => { throw new Error('write failed'); } });

    await expect(call({ data: { items: [{ productId: 'beat', quantity: 1 }], ...URLS }, auth: buyer }))
      .rejects.toThrow(expect.objectContaining({ code: 'internal' }));
    expect(state.sessionsExpire).toHaveBeenCalledWith('cs_test_cart');
    expect(fake().get('products/beat')!.inventory).toBe(5);
    expect(fake().under('marketplace_carts')[0].data.status).toBe('released');
  });

  it('keeps the stock reserved if that Stripe session cannot be closed either', async () => {
    const original = fake().firestore.batch;
    fake().firestore.batch = () => ({ ...original(), commit: async () => { throw new Error('write failed'); } });
    state.sessionsExpire.mockRejectedValueOnce(new Error('stripe down'));

    await expect(call({ data: { items: [{ productId: 'beat', quantity: 1 }], ...URLS }, auth: buyer }))
      .rejects.toThrow(expect.objectContaining({ code: 'internal' }));
    expect(fake().get('products/beat')!.inventory).toBe(4);
    expect(fake().under('marketplace_carts')[0].data.status).toBe('reserved');
  });

  it('uses the sentinels the fake database understands', () => {
    // The firebase-admin mock above must return exactly these, or stock counts would not move.
    expect(INCREMENT).toBe('__increment');
    expect(SERVER_TIMESTAMP).toBe('__serverTimestamp');
  });
});
