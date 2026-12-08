// Part 2 of 2 of webhookHandler.ts, split by scripts/codemods/split-module.mjs.
// Import it through webhookHandler, not directly.
import { onRequest } from 'firebase-functions/v2/https';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import type Stripe from 'stripe';
import { stripe } from '../config';
import { stripeSecretKey, stripeWebhookSecret, getStripeWebhookSecret, arcjetKey } from '../../config/secrets';
import { protectAnonymousSignupRequest } from '../../functions/security/arcjet';
import { confirmPrintfulOrder } from '../../pod/printfulApi';
import { printfulApiKey } from '../../config/secrets';
import { shouldAdvanceDisputeSummary, type DisputeLifecycleEventType } from '../disputeLifecycle';
import { refundMarketplaceCart } from '../../marketplace/cartFulfillment';
import { handleCheckoutCompleted, handleInvoicePaid, handleInvoicePaymentFailed, handleMarketplaceCheckoutExpired, handleSubscriptionCreated, handleSubscriptionDeleted, handleSubscriptionUpdated, maskId, resolveChargeCheckoutSession, verifyStripeWebhook } from './part1';

/**
 * ISSUE-1406 (founder decision 2026-08-28): a refunded marketplace sale is
 * clawed back from the seller's spendable credit balance. If the balance was
 * already spent, the un-collectible part is recorded as shortfall debt on the
 * deterministic refund log (same pattern as credit-pack clawbacks) — the
 * platform does not silently absorb refund costs. Reservations, the purchase
 * doc, and revenue analytics are flipped to refunded in the same transaction.
 * Partial refunds are logged without clawback. Disputes remain a
 * finance-review record (handleChargeDisputeLifecycle) — funds are not yet
 * lost while a dispute is pending, and premature clawback would require a
 * re-credit path on `charge.dispute.closed` (deliberately not built yet).
 */
async function handleMarketplaceRefund(
  session: Stripe.Checkout.Session,
  charge: Stripe.Charge,
): Promise<void> {
  const reservationId = session.metadata?.reservationId;
  if (!reservationId) {
    logger.error('[handleMarketplaceRefund] Marketplace refund session is missing reservationId', { sessionId: session.id });
    return;
  }

  if ((charge.amount_refunded ?? 0) < charge.amount) {
    logger.info(`[handleMarketplaceRefund] Partial refund on session ${session.id} — seller balance not clawed back`);
    return;
  }

  const db = getFirestore();
  const reservationRef = db.collection('marketplace_reservations').doc(reservationId);
  const resSnap = await reservationRef.get();
  if (!resSnap.exists) {
    logger.error(`[handleMarketplaceRefund] Reservation ${reservationId} not found — cannot claw back`);
    return;
  }
  const reservation = resSnap.data()!;

  // Binding guard, mirroring fulfillment: the reservation must belong to THIS
  // session and the refunded amount must equal the server-reserved price.
  if (reservation.stripeSessionId !== session.id) {
    logger.error(
      `[handleMarketplaceRefund] Reservation ${reservationId} is bound to session ${maskId(String(reservation.stripeSessionId ?? ''))}, not ${maskId(session.id)} — refusing`,
    );
    return;
  }
  if (Number(reservation.priceCents) !== Number(charge.amount)) {
    logger.error(
      `[handleMarketplaceRefund] Refund ${String(charge.amount)} != reserved ${String(reservation.priceCents)} for reservation ${reservationId} — refusing`,
    );
    return;
  }
  if (reservation.status !== 'completed') {
    logger.info(`[handleMarketplaceRefund] Reservation ${reservationId} is ${String(reservation.status)} — no clawback`);
    return;
  }

  const sellerId = String(reservation.sellerId);
  const amount = Number(reservation.priceCents);
  const creditsRef = db.collection('user_credits').doc(sellerId);
  // Deterministic per-charge refund log → idempotent across Stripe retries.
  const refundLogRef = creditsRef.collection('transactions').doc(`refund_${charge.id}`);

  await db.runTransaction(async (t) => {
    const logSnap = await t.get(refundLogRef);
    if (logSnap.exists) {
      logger.info(`[handleMarketplaceRefund] Charge ${charge.id} already clawed back — skipping duplicate delivery`);
      return;
    }
    const doc = await t.get(creditsRef);
    const current = doc.exists ? (doc.data()?.balance || 0) : 0;
    const applied = Math.max(0, Math.min(current, amount));
    if (applied > 0) {
      t.update(creditsRef, { balance: current - applied, updatedAt: Date.now() });
    }
    t.set(refundLogRef, {
      amount: -amount,
      applied,
      shortfall: amount - applied,
      type: 'marketplace_refund',
      chargeId: charge.id,
      sessionId: session.id,
      reservationId,
      timestamp: Date.now(),
    });
    t.update(reservationRef, {
      status: 'refunded',
      refundChargeId: charge.id,
      refundedAt: FieldValue.serverTimestamp(),
    });
    t.set(db.collection('purchases').doc(session.id), {
      status: 'refunded',
      refundChargeId: charge.id,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    // Negative revenue row so marketplace analytics net the refund out.
    t.set(db.collection('revenue').doc(), {
      userId: sellerId,
      productId: reservation.productId,
      productName: reservation.productTitle,
      amount: -amount,
      currency: reservation.currency,
      source: reservation.source === 'social' ? 'social_drop' : reservation.source,
      sourceId: reservation.sourceId || undefined,
      customerId: reservation.buyerId,
      status: 'refunded',
      refundChargeId: charge.id,
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  logger.info(
    `[handleMarketplaceRefund] Clawed back ${amount} cents of seller earnings from ${maskId(sellerId)} (charge ${charge.id})`,
  );
}

/**
 * ISSUE-1406 (founder decision 2026-08-28): a refunded sync license reverses
 * the payout transfer from the seller's connected account (the seller eats
 * the refund, including a possible negative connected-account balance), then
 * deactivates the license, the agreement, and writes a negative ledger row —
 * all idempotent per charge. If the reversal cannot execute (e.g. the
 * connected account cannot cover it), nothing is marked refunded; the license
 * flips to `refund_pending_reversal` and a finance-review doc records the
 * failure instead of retrying forever.
 */
async function handleLicensingRefund(
  session: Stripe.Checkout.Session,
  charge: Stripe.Charge,
): Promise<void> {
  if ((charge.amount_refunded ?? 0) < charge.amount) {
    logger.info(`[handleLicensingRefund] Partial refund on session ${session.id} — transfer not reversed`);
    return;
  }

  const db = getFirestore();
  const licenseRef = db.collection('licenses').doc(session.id);
  const licSnap = await licenseRef.get();
  if (!licSnap.exists) {
    logger.error(`[handleLicensingRefund] License ${session.id} not found — cannot reverse payout`);
    return;
  }
  const license = licSnap.data()!;

  if (license.status !== 'active') {
    logger.info(`[handleLicensingRefund] License ${session.id} is ${String(license.status)} — no reversal`);
    return;
  }
  const transferId = license.stripeTransferId;
  const licensorUserId = license.userId;
  const agreementId = license.agreementId;
  if (typeof licensorUserId !== 'string' || !licensorUserId
    || typeof transferId !== 'string' || !/^tr_[a-zA-Z0-9]+$/.test(transferId)) {
    logger.error(`[handleLicensingRefund] License ${session.id} lacks a usable transfer/user binding — finance review required`);
    return;
  }

  let reversalId: string;
  try {
    const reversal = await stripe.transfers.createReversal(transferId, undefined, {
      idempotencyKey: `reversal_${charge.id}`,
    });
    reversalId = reversal.id;
    logger.info(`[handleLicensingRefund] Reversed transfer ${transferId} → ${reversalId} (charge ${charge.id})`);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[handleLicensingRefund] Transfer reversal failed for charge ${charge.id}: ${message}`);
    await licenseRef.set({
      status: 'refund_pending_reversal',
      refundChargeId: charge.id,
      refundReversalError: message,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    // Deterministic ID → duplicate deliveries overwrite instead of piling up.
    await db.collection('finance_reversal_failures').doc(charge.id).set({
      kind: 'licensing_transfer_reversal',
      licenseId: session.id,
      licensorUserId,
      transferId,
      amount: license.amount ?? null,
      currency: 'usd',
      error: message,
      recordedAt: FieldValue.serverTimestamp(),
    });
    return;
  }

  const batch = db.batch();
  batch.set(licenseRef, {
    status: 'refunded',
    refundChargeId: charge.id,
    stripeReversalId: reversalId,
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });
  if (typeof agreementId === 'string' && agreementId) {
    batch.set(db.collection('license_agreements').doc(agreementId), {
      status: 'refunded',
      refundChargeId: charge.id,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  }
  batch.set(db.collection(`users/${licensorUserId}/ledger`).doc(`sync_license_refund_${charge.id}`), {
    type: 'sync_license_refund',
    amount: -(Number(license.amount) || 0),
    currency: 'usd',
    status: 'reversed',
    stripeSessionId: session.id,
    stripeTransferId: transferId,
    stripeReversalId: reversalId,
    createdAt: FieldValue.serverTimestamp(),
  });
  await batch.commit();
}

/**
 * Handle charge.refunded — route by what was bought:
 * - credit pack (`micro_transaction`): reverse fully-refunded grants
 *   idempotently, shortfall recorded when the balance was already spent.
 * - marketplace sale: claw the sale amount back from the seller's credit
 *   balance (ISSUE-1406 founder decision).
 * - sync license: reverse the payout transfer from the connected account and
 *   deactivate the license/agreement (ISSUE-1406 founder decision).
 * Partial refunds are logged but do not claw back (pro-rated clawback is
 * tracked in OPEN_ISSUES_V3). Subscriptions need no clawback path.
 */
async function handleChargeRefunded(event: Stripe.Event): Promise<void> {
  const charge = event.data.object as Stripe.Charge;
  const session = await resolveChargeCheckoutSession(charge);

  if (!session) {
    logger.info(`[handleChargeRefunded] Charge ${charge.id} has no checkout session — no refund action`);
    return;
  }

  switch (session.metadata?.type) {
    case 'micro_transaction':
      await handleCreditPackRefund(session, charge);
      return;
    case 'marketplace_purchase':
      await handleMarketplaceRefund(session, charge);
      return;
    case 'marketplace_cart':
      await refundMarketplaceCart(session, charge);
      return;
    case 'licensing_purchase':
      await handleLicensingRefund(session, charge);
      return;
    default:
      logger.info(`[handleChargeRefunded] Charge ${charge.id} is not a refundable purchase type — no action`);
  }
}

async function handleCreditPackRefund(
  session: Stripe.Checkout.Session,
  charge: Stripe.Charge,
): Promise<void> {
  const userId = session.metadata?.userId;
  const credits = parseInt(session.metadata?.credits || '0', 10);
  if (!userId || !Number.isFinite(credits) || credits <= 0) {
    logger.error(`[handleChargeRefunded] Credit-pack session ${session.id} has invalid metadata — cannot reverse`);
    return;
  }

  const fullyRefunded = (charge.amount_refunded ?? 0) >= charge.amount;
  if (!fullyRefunded) {
    logger.info(`[handleChargeRefunded] Partial refund on session ${session.id} — credits not clawed back`);
    return;
  }

  const db = getFirestore();
  const creditsRef = db.collection('user_credits').doc(userId);
  const walletRef = db.collection('users').doc(userId).collection('wallet').doc('current');
  const creditTxRef = db.collection('users').doc(userId).collection('credit_transactions').doc(`refund_${charge.id}`);
  // Deterministic per-charge refund log → idempotent across Stripe retries.
  const refundLogRef = creditsRef.collection('transactions').doc(`refund_${charge.id}`);

  await db.runTransaction(async (t) => {
    const logSnap = await t.get(refundLogRef);
    if (logSnap.exists) {
      logger.info(`[handleChargeRefunded] Charge ${charge.id} already reversed — skipping duplicate delivery`);
      return;
    }
    const doc = await t.get(creditsRef);
    const walletSnap = await t.get(walletRef);

    const current = doc.exists ? (doc.data()?.balance || 0) : 0;
    const applied = Math.max(0, Math.min(current, credits));
    if (applied > 0) {
      t.update(creditsRef, { balance: current - applied, updatedAt: Date.now() });
    }

    let walletBalanceAfter = 0;
    if (walletSnap?.exists) {
      const currentWalletBal = walletSnap.data()?.balanceCredits;
      const validWalletBal = typeof currentWalletBal === 'number' ? currentWalletBal : 0;
      walletBalanceAfter = Math.max(0, validWalletBal - credits);
      t.update(walletRef, {
        balanceCredits: walletBalanceAfter,
        updatedAt: Date.now(),
      });
    }

    t.set(refundLogRef, {
      amount: -credits,
      applied,
      shortfall: credits - applied,
      type: 'refund',
      chargeId: charge.id,
      sessionId: session!.id,
      timestamp: Date.now()
    });

    t.set(creditTxRef, {
      id: `refund_${charge.id}`,
      userId,
      type: 'REFUND',
      amountCredits: -credits,
      balanceAfter: walletBalanceAfter,
      reason: 'Credit Pack Refund',
      referenceId: session.id,
      createdAt: Date.now(),
    });
  });

  logger.info(`[handleChargeRefunded] Reversed up to ${credits} credits for user ${maskId(userId)} (charge ${charge.id})`);
}

/** Record the complete dispute status trail for finance without moving money. */
async function handleChargeDisputeLifecycle(event: Stripe.Event): Promise<void> {
  const dispute = event.data.object as Stripe.Dispute;
  const db = getFirestore();
  const disputeRef = db.collection('payment_disputes').doc(dispute.id);
  const eventRef = disputeRef.collection('events').doc(event.id);
  await db.runTransaction(async tx => {
    const previous = await tx.get(disputeRef);
    const type = event.type as DisputeLifecycleEventType;
    tx.set(eventRef, {
      type,
      status: dispute.status,
      amount: dispute.amount,
      currency: dispute.currency,
      occurredAt: event.created,
      recordedAt: FieldValue.serverTimestamp(),
    });
    if (!shouldAdvanceDisputeSummary(previous.data(), { created: event.created, type, status: dispute.status })) return;
    tx.set(disputeRef, {
      chargeId: dispute.charge,
      amount: dispute.amount,
      currency: dispute.currency,
      reason: dispute.reason,
      status: dispute.status,
      lastEventCreated: event.created,
      lastEventType: type,
      updatedAt: FieldValue.serverTimestamp(),
      ...(!previous.exists ? { firstObservedAt: FieldValue.serverTimestamp() } : {}),
    }, { merge: true });
  });
  logger.warn(`[handleChargeDisputeLifecycle] Dispute ${dispute.id} recorded for finance review (${event.type})`);
}

/**
 * Handle checkout.session.completed for a POD (Printful) order — the paid
 * gate required by ISSUE-1407 (founder decision 2026-08-28: Stripe Checkout
 * per order). The session was created by pod_createOrderCheckout bound to a
 * specific draft order; this handler re-verifies the binding AND the live
 * Stripe amount before confirming the Printful order, so a forged or
 * underpaid session can never charge indii's Printful account. A confirm
 * failure parks the order doc in `payment_received_confirm_failed` and
 * throws — Stripe retries until the confirm lands, and the money is never
 * lost either way.
 */
export async function handlePodOrderPaid(session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') {
    logger.info(`[handlePodOrderPaid] Session ${session.id} not paid yet (${session.payment_status})`);
    return;
  }

  const userId = session.metadata?.userId;
  const orderId = session.metadata?.printfulOrderId;
  if (!userId || !orderId) {
    logger.error('[handlePodOrderPaid] pod_order session is missing user/order metadata', { sessionId: session.id });
    return;
  }

  const db = getFirestore();
  const orderRef = db.collection('users').doc(userId).collection('pod_orders').doc(String(orderId));
  const snap = await orderRef.get();
  if (!snap.exists) {
    logger.error(`[handlePodOrderPaid] No ownership doc for order ${orderId} — refusing to confirm`);
    return;
  }
  const orderDoc = snap.data()!;

  // The order doc must be bound to THIS checkout session.
  if (orderDoc.checkoutSessionId !== session.id) {
    logger.error(
      `[handlePodOrderPaid] Order ${orderId} is bound to session ${maskId(String(orderDoc.checkoutSessionId ?? ''))}, not ${maskId(session.id)} — refusing`,
    );
    return;
  }
  if (orderDoc.status === 'confirmed') {
    logger.info(`[handlePodOrderPaid] Order ${orderId} already confirmed — skipping duplicate delivery`);
    return;
  }
  if (orderDoc.status !== 'awaiting_payment' && orderDoc.status !== 'payment_received_confirm_failed') {
    logger.error(`[handlePodOrderPaid] Order ${orderId} is ${String(orderDoc.status)} — refusing to confirm`);
    return;
  }

  // Defense in depth (mirrors the credit-pack guard): re-read the session
  // from Stripe and require the paid amount to equal the server-recorded
  // price before any Printful mutation.
  const liveSession = await stripe.checkout.sessions.retrieve(session.id);
  if (liveSession.payment_status !== 'paid') {
    logger.info(`[handlePodOrderPaid] Live session ${session.id} not paid yet — waiting for async payment`);
    return;
  }
  if (Number(liveSession.amount_total) !== Number(orderDoc.customerCents)) {
    logger.error(
      `[handlePodOrderPaid] Paid ${String(liveSession.amount_total)} != bound ${String(orderDoc.customerCents)} for order ${orderId} — refusing to confirm`,
    );
    return;
  }

  try {
    await confirmPrintfulOrder(orderId);
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(`[handlePodOrderPaid] Printful confirm failed for order ${orderId}: ${message} — throwing for retry`);
    await orderRef.set({
      status: 'payment_received_confirm_failed',
      confirmError: message,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    throw error;
  }

  await orderRef.set({
    status: 'confirmed',
    stripeSessionId: session.id,
    stripePaymentIntentId: typeof session.payment_intent === 'string' ? session.payment_intent : null,
    paidCents: Number(orderDoc.customerCents),
    confirmedAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  logger.info(`[handlePodOrderPaid] Confirmed Printful order ${orderId} for ${maskId(userId)} (session ${session.id})`);
}

/**
 * Main webhook handler
 */
export const stripeWebhook = onRequest({
  secrets: [stripeSecretKey, stripeWebhookSecret, printfulApiKey, arcjetKey],
  timeoutSeconds: 30,
}, async (req, res) => {
  const signature = req.headers['stripe-signature'] as string;
  const protection = await protectAnonymousSignupRequest(
    req as never,
    `stripe-webhook:${signature?.slice(0, 16) || 'anonymous'}`,
    'allow-low-risk-read'
  );
  if (!protection.allowed) {
    if (protection.retryAfterSeconds && typeof res.set === 'function') {
      res.set('Retry-After', String(protection.retryAfterSeconds));
    }
    res.status(protection.status).json({ error: protection.message });
    return;
  }

  const webhookSecret = getStripeWebhookSecret();

  if (!webhookSecret) {
    logger.error('[stripeWebhook] Webhook secret not configured');
    res.status(500).json({ error: 'Webhook secret not configured' });
    return;
  }

  let event: Stripe.Event;

  try {
    event = verifyStripeWebhook(req.rawBody.toString(), signature, webhookSecret);
  } catch (error) {
    logger.error('[stripeWebhook] Signature verification failed:', error);
    res.status(400).json({ error: 'Invalid signature' });
    return;
  }

  // ── Idempotency guard: atomic check-and-set via transaction ──────────
  // Stripe retries webhooks on timeout/5xx. Without an atomic guard, two
  // concurrent deliveries of the same event can both read "not processed"
  // and both proceed, causing double subscription changes or duplicate
  // invoice credits. Using runTransaction() makes the check-and-write
  // atomic, closing that race window.
  const db = getFirestore();
  const deliveryRef = db.collection('stripe_webhook_deliveries').doc(event.id);
  try {
    const alreadyProcessed = await db.runTransaction(async (tx) => {
      const snap = await tx.get(deliveryRef);
      if (snap.exists) {
        // ISSUE-883: a 'failed' delivery is retryable — Stripe's retry must
        // reprocess it, not be swallowed as a duplicate. A stale 'processing'
        // claim (>5 min old) is also retakeable: a crashed worker never flips
        // its doc to failed, and Stripe only retries after we 500/timeout.
        const status = snap.get('status');
        const receivedAt = snap.get('receivedAt');
        const receivedMs = typeof receivedAt?.toMillis === 'function' ? receivedAt.toMillis() : 0;
        const staleProcessing = status === 'processing' && (Date.now() - receivedMs) > 5 * 60 * 1000;
        if (status !== 'failed' && !staleProcessing) {
          return true; // Processed, or another worker is actively on it
        }
        tx.update(deliveryRef, {
          status: 'processing',
          receivedAt: FieldValue.serverTimestamp(),
          retriedAt: FieldValue.serverTimestamp(),
          retryCount: FieldValue.increment(1),
        });
        return false;
      }
      // Atomically mark as in-flight so concurrent retries are blocked
      tx.set(deliveryRef, {
        eventId: event.id,
        type: event.type,
        receivedAt: FieldValue.serverTimestamp(),
        status: 'processing',
      });
      return false;
    });

    if (alreadyProcessed) {
      logger.info(`[stripeWebhook] Duplicate delivery skipped: ${event.id}`);
      res.json({ received: true, duplicate: true });
      return;
    }
  } catch (idempotencyErr) {
    // Fail closed. Stripe will retry a 5xx delivery; proceeding without the
    // atomic claim can duplicate non-idempotent financial side effects.
    logger.error('[stripeWebhook] Idempotency check failed:', idempotencyErr);
    res.status(500).json({ error: 'Webhook idempotency check failed' });
    return;
  }

  try {
    switch (event.type) {
      case 'checkout.session.completed':
      case 'checkout.session.async_payment_succeeded':
        await handleCheckoutCompleted(event);
        break;
      case 'checkout.session.expired':
      case 'checkout.session.async_payment_failed':
        await handleMarketplaceCheckoutExpired(event.data.object as Stripe.Checkout.Session);
        break;
      case 'customer.subscription.created':
        await handleSubscriptionCreated(event);
        break;
      case 'customer.subscription.updated':
        await handleSubscriptionUpdated(event);
        break;
      case 'customer.subscription.deleted':
        await handleSubscriptionDeleted(event);
        break;
      case 'invoice.paid':
        await handleInvoicePaid(event);
        break;
      case 'invoice.payment_failed':
        await handleInvoicePaymentFailed(event);
        break;
      case 'charge.refunded':
        await handleChargeRefunded(event);
        break;
      case 'charge.dispute.created':
      case 'charge.dispute.updated':
      case 'charge.dispute.closed':
      case 'charge.dispute.funds_withdrawn':
      case 'charge.dispute.funds_reinstated':
        await handleChargeDisputeLifecycle(event);
        break;
      default:
        logger.warn({
          message: `[stripeWebhook] Unhandled event type: ${event.type}`,
          eventId: event.id,
          eventType: event.type
        });
        res.json({ received: true, status: 'unhandled_event', type: event.type });
        return;
    }

    // Mark delivery complete
    try {
      await deliveryRef.update({ status: 'processed', processedAt: FieldValue.serverTimestamp() });
    } catch (err: unknown) {
      logger.warn('[stripeWebhook] Status update failed (processed):', err);
    }

    res.json({ received: true });
  } catch (error) {
    logger.error('[stripeWebhook] Handler error:', error);
    // Mark failed so the next retry is not skipped
    try {
      await deliveryRef.update({ status: 'failed', error: String(error) });
    } catch (err: unknown) {
      logger.warn('[stripeWebhook] Status update failed (failed):', err);
    }
    res.status(500).json({ error: 'Webhook handler failed' });
  }
});
