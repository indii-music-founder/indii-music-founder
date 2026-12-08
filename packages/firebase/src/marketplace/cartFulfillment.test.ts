/**
 * ISSUE-1769: what the Stripe webhook does with a cart checkout — record each
 * paid line, release an expired cart's stock, and claw a refunded cart back
 * from every seller. Each step must be safe to repeat.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { createMarketplaceFakeFirestore } from './__tests__/marketplaceFakeFirestore';

const state = vi.hoisted(() => ({
  fake: null as ReturnType<typeof import('./__tests__/marketplaceFakeFirestore').createMarketplaceFakeFirestore> | null,
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => state.fake!.firestore,
  FieldValue: {
    serverTimestamp: () => '__serverTimestamp',
    increment: (n: number) => ({ __increment: n }),
  },
}));
vi.mock('firebase-functions', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { cartPurchaseId, completeMarketplaceCart, refundMarketplaceCart, releaseMarketplaceCart } from './cartFulfillment';

const SESSION = 'cs_test_cart';

function fake() {
  return state.fake!;
}

function seedCart(status = 'reserved') {
  fake().seed('products/beat', { inventory: 3 });
  fake().seed('products/shirt', { inventory: 1 });
  const line = (productId: string, sellerId: string, quantity: number, unit: number, tracked: boolean) => ({
    productId, buyerId: 'buyer-1', sellerId, productTitle: productId, unitPriceCents: unit, quantity, priceCents: unit * quantity,
    currency: 'USD', hasInventoryTracking: tracked, source: 'cart', cartId: 'cart-1', status, stripeSessionId: SESSION,
  });
  fake().seed('marketplace_reservations/r1', line('beat', 'seller-a', 2, 1500, true));
  fake().seed('marketplace_reservations/r2', line('shirt', 'seller-b', 1, 2500, true));
  fake().seed('marketplace_reservations/r3', line('stems', 'seller-a', 1, 900, false));
  fake().seed('marketplace_carts/cart-1', {
    buyerId: 'buyer-1', reservationIds: ['r1', 'r2', 'r3'], totalCents: 6400, currency: 'USD', status, stripeSessionId: SESSION,
  });
}

function session(overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  return {
    id: SESSION,
    payment_status: 'paid',
    amount_total: 6400,
    currency: 'usd',
    metadata: { type: 'marketplace_cart', cartId: 'cart-1', buyerId: 'buyer-1' },
    ...overrides,
  } as Stripe.Checkout.Session;
}

function charge(overrides: Partial<Stripe.Charge> = {}): Stripe.Charge {
  return { id: 'ch_1', amount: 6400, amount_refunded: 6400, ...overrides } as Stripe.Charge;
}

beforeEach(() => {
  state.fake = createMarketplaceFakeFirestore();
});

describe('completeMarketplaceCart', () => {
  it('records one purchase and one revenue row per paid line, without touching stock', async () => {
    seedCart();
    await completeMarketplaceCart(session());

    const purchases = fake().under('purchases');
    expect(purchases.map(p => p.id).sort()).toEqual(['r1', 'r2', 'r3'].map(r => cartPurchaseId(SESSION, r)).sort());
    expect(fake().get(`purchases/${cartPurchaseId(SESSION, 'r1')}`)).toMatchObject({
      buyerId: 'buyer-1', sellerId: 'seller-a', productId: 'beat', quantity: 2, amount: 3000, status: 'completed', transactionId: SESSION, cartId: 'cart-1',
    });
    const revenue = fake().under('revenue').map(r => r.data);
    expect(revenue).toHaveLength(3);
    expect(revenue.reduce((sum, row) => sum + Number(row.amount), 0)).toBe(6400);
    expect(fake().under('marketplace_reservations').every(r => r.data.status === 'completed')).toBe(true);
    expect(fake().get('marketplace_carts/cart-1')!.status).toBe('completed');
    expect(fake().get('products/beat')!.inventory).toBe(3);
  });

  it('records nothing twice when Stripe delivers the event again', async () => {
    seedCart();
    await completeMarketplaceCart(session());
    await completeMarketplaceCart(session());
    expect(fake().under('revenue')).toHaveLength(3);
  });

  it('records nothing for an unpaid, unbound, underpaid or wrong-currency session', async () => {
    seedCart();
    await completeMarketplaceCart(session({ payment_status: 'unpaid' }));
    await completeMarketplaceCart(session({ id: 'cs_test_other' }));
    await completeMarketplaceCart(session({ amount_total: 100 }));
    await completeMarketplaceCart(session({ currency: 'eur' }));
    await completeMarketplaceCart(session({ metadata: { type: 'marketplace_cart' } }));
    expect(fake().under('purchases')).toHaveLength(0);
    expect(fake().get('marketplace_carts/cart-1')!.status).toBe('reserved');
  });

  it('records nothing for a cart whose stock was already released', async () => {
    seedCart('released');
    await completeMarketplaceCart(session());
    expect(fake().under('purchases')).toHaveLength(0);
  });
});

describe('releaseMarketplaceCart', () => {
  it('gives back the stock of every reserved line, by quantity, once', async () => {
    seedCart();
    await releaseMarketplaceCart('cart-1', 'checkout_expired', SESSION);
    await releaseMarketplaceCart('cart-1', 'checkout_expired', SESSION);

    expect(fake().get('products/beat')!.inventory).toBe(5);
    expect(fake().get('products/shirt')!.inventory).toBe(2);
    expect(fake().get('products/stems')).toBeUndefined();
    expect(fake().under('marketplace_reservations').every(r => r.data.status === 'released')).toBe(true);
    expect(fake().get('marketplace_carts/cart-1')).toMatchObject({ status: 'released', releasedReason: 'checkout_expired' });
  });

  it('leaves a paid cart, or a cart bound to another session, alone', async () => {
    seedCart('completed');
    await releaseMarketplaceCart('cart-1', 'checkout_expired', SESSION);
    expect(fake().get('products/beat')!.inventory).toBe(3);

    state.fake = createMarketplaceFakeFirestore();
    seedCart();
    await releaseMarketplaceCart('cart-1', 'checkout_expired', 'cs_test_other');
    expect(fake().get('products/beat')!.inventory).toBe(3);
    expect(fake().get('marketplace_carts/cart-1')!.status).toBe('reserved');
  });
});

describe('refundMarketplaceCart', () => {
  beforeEach(async () => {
    seedCart();
    await completeMarketplaceCart(session());
  });

  it("claws each line back from its seller, recording what a seller's balance could not cover", async () => {
    fake().seed('user_credits/seller-a', { balance: 3500 });
    fake().seed('user_credits/seller-b', { balance: 10000 });

    await refundMarketplaceCart(session(), charge());

    // seller-a owes 3000 + 900 = 3900 but holds 3500.
    expect(fake().get('user_credits/seller-a')!.balance).toBe(0);
    expect(fake().get('user_credits/seller-b')!.balance).toBe(7500);
    const logsA = fake().under('user_credits/seller-a/transactions').map(l => l.data);
    expect(logsA.reduce((sum, l) => sum + Number(l.applied), 0)).toBe(3500);
    expect(logsA.reduce((sum, l) => sum + Number(l.shortfall), 0)).toBe(400);
    expect(fake().get(`purchases/${cartPurchaseId(SESSION, 'r2')}`)!.status).toBe('refunded');
    expect(fake().under('revenue').reduce((sum, row) => sum + Number(row.data.amount), 0)).toBe(0);
    expect(fake().get('marketplace_carts/cart-1')!.status).toBe('refunded');
  });

  it('claws back once when the refund event is delivered again', async () => {
    fake().seed('user_credits/seller-b', { balance: 10000 });
    await refundMarketplaceCart(session(), charge());
    await refundMarketplaceCart(session(), charge());
    expect(fake().get('user_credits/seller-b')!.balance).toBe(7500);
  });

  it('claws nothing back for a partial refund or a refund that does not match the cart', async () => {
    fake().seed('user_credits/seller-b', { balance: 10000 });
    await refundMarketplaceCart(session(), charge({ amount_refunded: 1000 }));
    await refundMarketplaceCart(session(), charge({ amount: 999, amount_refunded: 999 }));
    await refundMarketplaceCart(session({ id: 'cs_test_other' }), charge());
    expect(fake().get('user_credits/seller-b')!.balance).toBe(10000);
    expect(fake().get('marketplace_carts/cart-1')!.status).toBe('completed');
  });
});
