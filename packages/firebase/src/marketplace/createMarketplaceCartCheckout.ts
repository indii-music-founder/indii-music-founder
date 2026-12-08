/**
 * Firebase Cloud Function: Create Marketplace Cart Checkout (ISSUE-1769)
 *
 * The cart holds several products, possibly from several sellers.
 * `createMarketplaceCheckout` sells one product per Stripe session, so the
 * cart needs its own server checkout. This one follows the same rules:
 *
 *   1. Every price is loaded from the product record on the server; the
 *      client sends only product ids and quantities.
 *   2. Every line is reserved in ONE transaction before Stripe is contacted:
 *      either the whole cart is reserved or nothing is, so a sold-out line
 *      never leaves the rest of the cart holding stock.
 *   3. The sale is recorded only by the `checkout.session.completed`
 *      webhook (`cartFulfillment.ts`), after Stripe confirms payment; an
 *      expired or failed checkout releases every line.
 *
 * Each line is an ordinary `marketplace_reservations` document carrying the
 * cart id; `marketplace_carts/{cartId}` lists them and holds the total the
 * webhook checks the payment against.
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { logger } from 'firebase-functions';
import { stripe } from '../stripe/config';
import { assertAllowedStripeRedirectUrl } from '../stripe/redirectAllowlist';
import { stripeSecretKey, arcjetKey } from '../config/secrets';
import { protectAuthenticatedApiRequest } from '../functions/security/arcjet';
import { validateAppCheckV2 } from '../middleware/appCheck';
import { releaseMarketplaceCart } from './cartFulfillment';

const RESERVATION_TTL_SECONDS = 30 * 60; // 30 minutes, the same window as a single-item checkout.
export const MAX_CART_LINES = 20;
export const MAX_LINE_QUANTITY = 10;
export const MARKETPLACE_CART_CHECKOUT_TYPE = 'marketplace_cart';

export interface CartCheckoutLine {
  productId: string;
  quantity: number;
}

export interface CreateMarketplaceCartCheckoutParams {
  items: CartCheckoutLine[];
  successUrl: string;
  cancelUrl: string;
}

/** Validates the client's cart shape. Only ids and quantities are read; anything else is ignored. */
export function parseCartLines(raw: unknown): CartCheckoutLine[] {
  if (!Array.isArray(raw) || raw.length === 0) {
    throw new HttpsError('invalid-argument', 'The cart is empty.');
  }
  if (raw.length > MAX_CART_LINES) {
    throw new HttpsError('invalid-argument', `A cart can hold at most ${MAX_CART_LINES} different items.`);
  }
  const seen = new Set<string>();
  return raw.map((entry: unknown) => {
    const productId = (entry as { productId?: unknown })?.productId;
    const quantity = (entry as { quantity?: unknown })?.quantity;
    if (typeof productId !== 'string' || !productId.trim() || productId.includes('/')) {
      throw new HttpsError('invalid-argument', 'Each cart item needs a product id.');
    }
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_LINE_QUANTITY) {
      throw new HttpsError('invalid-argument', `Each cart item needs a whole quantity from 1 to ${MAX_LINE_QUANTITY}.`);
    }
    if (seen.has(productId)) {
      throw new HttpsError('invalid-argument', 'The same product is in the cart twice.');
    }
    seen.add(productId);
    return { productId, quantity };
  });
}

interface ReservedLine {
  reservationId: string;
  title: string;
  unitPriceCents: number;
  quantity: number;
}

export const createMarketplaceCartCheckout = onCall({
  secrets: [stripeSecretKey, arcjetKey],
  timeoutSeconds: 30,
  memory: '512MiB',
  enforceAppCheck: false,
}, async (request) => {
  const buyerId = request.auth?.uid;
  if (!buyerId) {
    throw new HttpsError('unauthenticated', 'User must be signed in.');
  }

  if (request.auth?.token?.email_verified === false || request.auth?.token?.firebase?.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', 'A verified signed-in user is required.');
  }

  validateAppCheckV2(request);

  if (request.rawRequest) {
    const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
      userId: buyerId,
      policy: request.auth?.token?.admin ? 'admin' : 'paid',
      operationId: `create-marketplace-cart-checkout:${randomUUID()}`,
    });
    if (!protection.allowed) {
      throw new HttpsError(
        protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
        protection.message,
      );
    }
  }

  const { items, successUrl, cancelUrl } = (request.data ?? {}) as Partial<CreateMarketplaceCartCheckoutParams>;
  const lines = parseCartLines(items);
  const validatedSuccessUrl = assertAllowedStripeRedirectUrl(successUrl, 'successUrl');
  const validatedCancelUrl = assertAllowedStripeRedirectUrl(cancelUrl, 'cancelUrl');

  const db = getFirestore();
  const cartRef = db.collection('marketplace_carts').doc();
  const productRefs = lines.map(line => db.collection('products').doc(line.productId));
  const reservationRefs = lines.map(() => db.collection('marketplace_reservations').doc());
  const expiresAt = Date.now() + RESERVATION_TTL_SECONDS * 1000;

  // Reserve every line, or none: one transaction reads every product before writing anything.
  const cart = await db.runTransaction(async (tx) => {
    const snaps = await tx.getAll(...productRefs);
    let currency: string | null = null;
    const reserved: ReservedLine[] = [];

    snaps.forEach((snap, index) => {
      const line = lines[index];
      if (!snap.exists) {
        throw new HttpsError('not-found', 'An item in your cart no longer exists. Remove it and try again.');
      }
      const product = snap.data()!;
      const title = typeof product.title === 'string' && product.title.trim() ? product.title : 'Marketplace item';
      if (product.isActive !== true) {
        throw new HttpsError('failed-precondition', `"${title}" is no longer available.`);
      }
      if (product.sellerId === buyerId) {
        throw new HttpsError('failed-precondition', `"${title}" is your own listing.`);
      }
      const unitPriceCents = product.price;
      if (typeof unitPriceCents !== 'number' || !Number.isInteger(unitPriceCents) || unitPriceCents <= 0) {
        throw new HttpsError('failed-precondition', `"${title}" has no valid price.`);
      }
      const lineCurrency = (typeof product.currency === 'string' && product.currency) ? product.currency.toUpperCase() : 'USD';
      if (currency !== null && lineCurrency !== currency) {
        throw new HttpsError('failed-precondition', 'Items priced in different currencies must be bought separately.');
      }
      currency = lineCurrency;

      const hasInventoryTracking = typeof product.inventory === 'number';
      if (hasInventoryTracking && product.inventory < line.quantity) {
        throw new HttpsError(
          'failed-precondition',
          product.inventory <= 0 ? `"${title}" is sold out.` : `Only ${product.inventory} of "${title}" left.`,
        );
      }
      reserved.push({ reservationId: reservationRefs[index].id, title, unitPriceCents, quantity: line.quantity });

      // Writes are queued here but Firestore applies them only if every read above succeeded.
      if (hasInventoryTracking) {
        tx.update(productRefs[index], { inventory: FieldValue.increment(-line.quantity) });
      }
      tx.set(reservationRefs[index], {
        productId: line.productId,
        buyerId,
        sellerId: product.sellerId,
        productTitle: title,
        unitPriceCents,
        quantity: line.quantity,
        priceCents: unitPriceCents * line.quantity,
        currency: lineCurrency,
        hasInventoryTracking,
        source: 'cart',
        sourceId: null,
        cartId: cartRef.id,
        status: 'reserved',
        expiresAt,
        createdAt: FieldValue.serverTimestamp(),
      });
    });

    const totalCents = reserved.reduce((sum, line) => sum + line.unitPriceCents * line.quantity, 0);
    tx.set(cartRef, {
      buyerId,
      reservationIds: reserved.map(line => line.reservationId),
      totalCents,
      currency,
      status: 'reserved',
      expiresAt,
      createdAt: FieldValue.serverTimestamp(),
    });
    return { lines: reserved, totalCents, currency: currency ?? 'USD' };
  });

  let session: Awaited<ReturnType<typeof stripe.checkout.sessions.create>>;
  try {
    session = await stripe.checkout.sessions.create({
      mode: 'payment',
      payment_method_types: ['card'],
      customer_email: request.auth?.token?.email || undefined,
      line_items: cart.lines.map(line => ({
        price_data: {
          currency: cart.currency.toLowerCase(),
          unit_amount: line.unitPriceCents,
          product_data: { name: line.title },
        },
        quantity: line.quantity,
      })),
      success_url: validatedSuccessUrl,
      cancel_url: validatedCancelUrl,
      expires_at: Math.floor(expiresAt / 1000),
      metadata: {
        type: MARKETPLACE_CART_CHECKOUT_TYPE,
        cartId: cartRef.id,
        buyerId,
      },
      client_reference_id: buyerId,
    });
  } catch (error: unknown) {
    logger.error('[createMarketplaceCartCheckout] Stripe session creation failed — releasing the cart:', error);
    // No checkout exists for these reservations, so give the stock back now.
    await releaseMarketplaceCart(cartRef.id, 'checkout_creation_failed');
    throw new HttpsError('internal', 'Checkout could not be started. Nothing was charged; please try again.');
  }

  try {
    // The webhook completes the cart only for the session bound here.
    const batch = db.batch();
    batch.update(cartRef, { stripeSessionId: session.id });
    for (const ref of reservationRefs) batch.update(ref, { stripeSessionId: session.id });
    await batch.commit();
  } catch (error: unknown) {
    logger.error('[createMarketplaceCartCheckout] Could not bind the cart to its Stripe session — closing the session:', error);
    try {
      // A session the webhook would refuse to complete must not be payable.
      await stripe.checkout.sessions.expire(session.id);
    } catch (expireError: unknown) {
      // Stripe still has an open session. Keep the stock reserved: the
      // session's own expiry releases it, and a payment on it is refused and
      // logged by the webhook for a manual refund.
      logger.error(`[createMarketplaceCartCheckout] Stripe session ${session.id} for cart ${cartRef.id} could not be expired:`, expireError);
      throw new HttpsError('internal', 'Checkout could not be started. Please try again.');
    }
    await releaseMarketplaceCart(cartRef.id, 'checkout_binding_failed');
    throw new HttpsError('internal', 'Checkout could not be started. Nothing was charged; please try again.');
  }

  return { checkoutUrl: session.url || '', sessionId: session.id };
});
