/**
 * Marketplace cart: what happens after checkout (ISSUE-1769).
 *
 * `createMarketplaceCartCheckout` reserves every cart line and binds the cart
 * to one Stripe session. The Stripe webhook then calls one of these:
 *
 * - `completeMarketplaceCart` (checkout.session.completed): turns every paid
 *   line into a purchase record and a revenue row. Stock was already taken at
 *   reservation time, so it is never touched here.
 * - `releaseMarketplaceCart` (expired, async payment failed, or a checkout
 *   that could not start): gives every still-reserved line's stock back.
 * - `refundMarketplaceCart` (charge.refunded, full refund): claws each line
 *   back from its seller's credit balance, recording any shortfall as debt,
 *   the same rule a single-item refund follows (ISSUE-1406).
 *
 * Each is idempotent: Stripe may deliver an event more than once.
 */

import { getFirestore, FieldValue, type DocumentReference, type DocumentData } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import type Stripe from 'stripe';

interface CartRecord {
  buyerId: string;
  reservationIds: string[];
  totalCents: number;
  currency: string;
  status: 'reserved' | 'completed' | 'released' | 'refunded';
  stripeSessionId?: string;
  refundChargeId?: string;
}

function readCart(data: DocumentData | undefined): CartRecord | null {
  if (!data || !Array.isArray(data.reservationIds) || typeof data.totalCents !== 'number') return null;
  return data as CartRecord;
}

function mask(id: string): string {
  return id.length <= 8 ? id : `${id.slice(0, 4)}…${id.slice(-4)}`;
}

/** Purchase record id for one cart line: one checkout session, many lines. */
export function cartPurchaseId(sessionId: string, reservationId: string): string {
  return `${sessionId}_${reservationId}`;
}

/**
 * Releases every line of a cart that is still reserved. When `sessionId` is
 * given, only the cart bound to that Stripe session is released.
 */
export async function releaseMarketplaceCart(cartId: string, reason: string, sessionId?: string): Promise<void> {
  const db = getFirestore();
  const cartRef = db.collection('marketplace_carts').doc(cartId);

  const released = await db.runTransaction(async (tx) => {
    const cartSnap = await tx.get(cartRef);
    const cart = readCart(cartSnap.data());
    if (!cart) {
      logger.warn(`[releaseMarketplaceCart] Cart ${cartId} not found — nothing to release`);
      return 0;
    }
    if (cart.status !== 'reserved') return 0;
    if (sessionId && cart.stripeSessionId && cart.stripeSessionId !== sessionId) {
      logger.error(`[releaseMarketplaceCart] Cart ${cartId} is bound to ${mask(cart.stripeSessionId)}, not ${mask(sessionId)} — refusing`);
      return 0;
    }

    const reservationRefs = cart.reservationIds.map(id => db.collection('marketplace_reservations').doc(id));
    const reservationSnaps = reservationRefs.length ? await tx.getAll(...reservationRefs) : [];

    let count = 0;
    reservationSnaps.forEach((snap, index) => {
      const reservation = snap.data();
      if (!reservation || reservation.status !== 'reserved') return;
      if (reservation.hasInventoryTracking) {
        const quantity = Number(reservation.quantity) || 1;
        tx.update(db.collection('products').doc(String(reservation.productId)), { inventory: FieldValue.increment(quantity) });
      }
      tx.update(reservationRefs[index], { status: 'released', releasedReason: reason });
      count += 1;
    });
    tx.update(cartRef, { status: 'released', releasedReason: reason, releasedAt: FieldValue.serverTimestamp() });
    return count;
  });

  logger.info(`[releaseMarketplaceCart] Released ${released} line(s) of cart ${cartId} (${reason})`);
}

/** Records a paid cart: one purchase and one revenue row per line. */
export async function completeMarketplaceCart(session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') {
    logger.info(`[completeMarketplaceCart] Session ${session.id} not paid yet (${session.payment_status})`);
    return;
  }
  const cartId = session.metadata?.cartId;
  if (!cartId) {
    logger.error('[completeMarketplaceCart] Missing cartId metadata', { sessionId: session.id });
    return;
  }

  const db = getFirestore();
  const cartRef = db.collection('marketplace_carts').doc(cartId);

  const lines = await db.runTransaction(async (tx) => {
    const cartSnap = await tx.get(cartRef);
    const cart = readCart(cartSnap.data());
    if (!cart) {
      logger.error(`[completeMarketplaceCart] Cart ${cartId} not found`);
      return 0;
    }
    if (cart.status === 'completed' || cart.status === 'refunded') {
      logger.info(`[completeMarketplaceCart] Cart ${cartId} already ${cart.status} — skipping`);
      return 0;
    }
    // SECURITY: the cart must be bound to THIS session and the amount paid
    // must equal the server-priced total; otherwise nothing is recorded.
    if (cart.stripeSessionId !== session.id) {
      logger.error(`[completeMarketplaceCart] Cart ${cartId} is bound to ${mask(String(cart.stripeSessionId ?? ''))}, not ${mask(session.id)} — refusing; refund manually if paid`);
      return 0;
    }
    if (Number(session.amount_total) !== Number(cart.totalCents)
      || String(session.currency ?? '').toUpperCase() !== String(cart.currency).toUpperCase()) {
      logger.error(`[completeMarketplaceCart] Paid ${String(session.amount_total)} ${String(session.currency)} != cart ${cart.totalCents} ${cart.currency} for ${cartId} — refusing`);
      return 0;
    }
    if (cart.status !== 'reserved') {
      // Released carts gave their stock back; recording the sale now could oversell.
      logger.error(`[completeMarketplaceCart] Cart ${cartId} is ${cart.status} but session ${mask(session.id)} was paid — refusing; refund manually`);
      return 0;
    }

    const reservationRefs = cart.reservationIds.map(id => db.collection('marketplace_reservations').doc(id));
    const reservationSnaps = await tx.getAll(...reservationRefs);
    const missing = reservationSnaps.filter(snap => snap.data()?.status !== 'reserved');
    if (missing.length > 0) {
      logger.error(`[completeMarketplaceCart] Cart ${cartId} has ${missing.length} line(s) no longer reserved — refusing; refund manually`);
      return 0;
    }

    reservationSnaps.forEach((snap, index) => {
      const reservation = snap.data()!;
      tx.set(db.collection('purchases').doc(cartPurchaseId(session.id, snap.id)), {
        buyerId: reservation.buyerId,
        sellerId: reservation.sellerId,
        productId: reservation.productId,
        quantity: reservation.quantity,
        amount: reservation.priceCents,
        currency: reservation.currency,
        status: 'completed',
        transactionId: session.id,
        cartId,
        reservationId: snap.id,
        createdAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      tx.set(db.collection('revenue').doc(), {
        userId: reservation.sellerId,
        productId: reservation.productId,
        productName: reservation.productTitle,
        amount: reservation.priceCents,
        currency: reservation.currency,
        source: 'cart',
        sourceId: cartId,
        customerId: reservation.buyerId,
        status: 'completed',
        createdAt: FieldValue.serverTimestamp(),
      });
      tx.update(reservationRefs[index], { status: 'completed', completedAt: FieldValue.serverTimestamp() });
    });
    tx.update(cartRef, { status: 'completed', completedAt: FieldValue.serverTimestamp() });
    return reservationSnaps.length;
  });

  if (lines > 0) {
    logger.info(`[completeMarketplaceCart] Recorded ${lines} sale line(s) for cart ${cartId}, session ${session.id}`);
  }
}

/** Claws a fully refunded cart back from each line's seller. */
export async function refundMarketplaceCart(session: Stripe.Checkout.Session, charge: Stripe.Charge): Promise<void> {
  const cartId = session.metadata?.cartId;
  if (!cartId) {
    logger.error('[refundMarketplaceCart] Refunded cart session is missing cartId', { sessionId: session.id });
    return;
  }
  if ((charge.amount_refunded ?? 0) < charge.amount) {
    logger.info(`[refundMarketplaceCart] Partial refund on session ${session.id} — seller balances not clawed back`);
    return;
  }

  const db = getFirestore();
  const cartRef = db.collection('marketplace_carts').doc(cartId);

  await db.runTransaction(async (tx) => {
    const cartSnap = await tx.get(cartRef);
    const cart = readCart(cartSnap.data());
    if (!cart) {
      logger.error(`[refundMarketplaceCart] Cart ${cartId} not found — cannot claw back`);
      return;
    }
    if (cart.stripeSessionId !== session.id) {
      logger.error(`[refundMarketplaceCart] Cart ${cartId} is bound to ${mask(String(cart.stripeSessionId ?? ''))}, not ${mask(session.id)} — refusing`);
      return;
    }
    if (Number(cart.totalCents) !== Number(charge.amount)) {
      logger.error(`[refundMarketplaceCart] Refund ${String(charge.amount)} != cart ${cart.totalCents} for ${cartId} — refusing`);
      return;
    }
    if (cart.status === 'refunded') {
      logger.info(`[refundMarketplaceCart] Cart ${cartId} already refunded — skipping duplicate delivery`);
      return;
    }
    if (cart.status !== 'completed') {
      logger.info(`[refundMarketplaceCart] Cart ${cartId} is ${cart.status} — no clawback`);
      return;
    }

    // Every read happens before any write.
    const reservationRefs = cart.reservationIds.map(id => db.collection('marketplace_reservations').doc(id));
    const reservationSnaps = await tx.getAll(...reservationRefs);
    const lines = reservationSnaps
      .map((snap, index) => ({ id: snap.id, ref: reservationRefs[index], data: snap.data() }))
      .filter(line => line.data?.status === 'completed');
    const sellerIds = [...new Set(lines.map(line => String(line.data!.sellerId)))];
    const creditRefs = new Map<string, DocumentReference>(sellerIds.map(id => [id, db.collection('user_credits').doc(id)]));
    const creditSnaps = sellerIds.length ? await tx.getAll(...creditRefs.values()) : [];
    const balances = new Map<string, number>();
    creditSnaps.forEach((snap, index) => {
      balances.set(sellerIds[index], snap.exists ? Number(snap.data()?.balance) || 0 : 0);
    });

    for (const line of lines) {
      const reservation = line.data!;
      const sellerId = String(reservation.sellerId);
      const amount = Number(reservation.priceCents);
      const current = balances.get(sellerId) ?? 0;
      const applied = Math.max(0, Math.min(current, amount));
      balances.set(sellerId, current - applied);

      tx.set(creditRefs.get(sellerId)!.collection('transactions').doc(`refund_${charge.id}_${line.id}`), {
        amount: -amount,
        applied,
        shortfall: amount - applied,
        type: 'marketplace_refund',
        chargeId: charge.id,
        sessionId: session.id,
        cartId,
        reservationId: line.id,
        timestamp: Date.now(),
      });
      tx.update(line.ref, { status: 'refunded', refundChargeId: charge.id, refundedAt: FieldValue.serverTimestamp() });
      tx.set(db.collection('purchases').doc(cartPurchaseId(session.id, line.id)), {
        status: 'refunded',
        refundChargeId: charge.id,
        updatedAt: FieldValue.serverTimestamp(),
      }, { merge: true });
      // Negative revenue row so marketplace analytics net the refund out.
      tx.set(db.collection('revenue').doc(), {
        userId: sellerId,
        productId: reservation.productId,
        productName: reservation.productTitle,
        amount: -amount,
        currency: reservation.currency,
        source: 'cart',
        sourceId: cartId,
        customerId: reservation.buyerId,
        status: 'refunded',
        refundChargeId: charge.id,
        createdAt: FieldValue.serverTimestamp(),
      });
    }

    for (const [sellerId, ref] of creditRefs) {
      const before = creditSnaps[sellerIds.indexOf(sellerId)];
      const startBalance = before.exists ? Number(before.data()?.balance) || 0 : 0;
      const endBalance = balances.get(sellerId) ?? startBalance;
      if (endBalance !== startBalance) tx.update(ref, { balance: endBalance, updatedAt: Date.now() });
    }
    tx.update(cartRef, { status: 'refunded', refundChargeId: charge.id, refundedAt: FieldValue.serverTimestamp() });
  });

  logger.info(`[refundMarketplaceCart] Processed full refund of cart ${cartId} (charge ${charge.id})`);
}
