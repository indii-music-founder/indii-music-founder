// Part 1 of 2 of webhookHandler.ts, split by scripts/codemods/split-module.mjs.
// Import it through webhookHandler, not directly.
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { logger } from 'firebase-functions';
import type Stripe from 'stripe';
import { stripe, mapStripeStatus, mapStripeTierToSubscriptionTier } from '../config';
import { SubscriptionTier, type Subscription as LocalSubscription } from '../../shared/subscription/types';
import { enqueueConversionEvent } from '../../marketing/conversionEventOutbox';
import { buildConversionEventId } from '@indii/shared';
import { PAYOUT_FUNDING_CHECKOUT_TYPE, recordPayoutBatchFunding } from '../../functions/finance/payouts/payoutFunding';
import { handlePodOrderPaid } from './part2';
import { completeMarketplaceCart, releaseMarketplaceCart } from '../../marketplace/cartFulfillment';

export function maskId(id: string): string {
  if (!id) return '';
  return id.length > 4 ? `${id.slice(0, 4)}***` : '***';
}

/**
 * Verify Stripe webhook signature
 */
export function verifyStripeWebhook(
  payload: string,
  signature: string,
  secret: string
): Stripe.Event {
  return stripe.webhooks.constructEvent(payload, signature, secret);
}


/**
 * Handle checkout.session.completed event
 */
async function handleMicroTransactionCheckoutCompleted(session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') {
    logger.info(`[handleMicroTransaction] Session ${session.id} not paid yet (${session.payment_status})`);
    return;
  }

  const userId = session.metadata?.userId;
  const credits = parseInt(session.metadata?.credits || '0', 10);

  if (!userId || isNaN(credits) || credits <= 0) {
    logger.error('[handleMicroTransaction] Invalid metadata for micro-transaction');
    return;
  }

  // SECURITY (defense in depth): metadata alone is never authority for
  // minting credits. A genuine credit-pack session was created by
  // createMicroTransaction with exactly one line item priced at the
  // configured STRIPE_PRICE_CREDIT_PACK and quantity == credits. Re-read the
  // session from Stripe and require that shape before touching user_credits,
  // so a forged or mis-routed session can never mint arbitrary credits.
  const expectedPriceId = process.env.STRIPE_PRICE_CREDIT_PACK;
  if (!expectedPriceId) {
    logger.error('[handleMicroTransaction] STRIPE_PRICE_CREDIT_PACK is not configured — refusing to credit');
    return;
  }
  let lineItems: Stripe.LineItem[] = [];
  try {
    const liveSession = await stripe.checkout.sessions.retrieve(session.id, {
      expand: ['line_items'],
    });
    lineItems = liveSession.line_items?.data ?? [];
  } catch (error: unknown) {
    logger.error(`[handleMicroTransaction] Failed to re-retrieve session ${session.id} from Stripe — rethrowing for retry`, {
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
  const singleLineItem = lineItems.length === 1 ? lineItems[0] : undefined;
  if (!singleLineItem || singleLineItem.price?.id !== expectedPriceId || singleLineItem.quantity !== credits) {
    logger.error(
      `[handleMicroTransaction] Session ${session.id} does not match the configured credit pack (items=${lineItems.length}, price=${singleLineItem?.price?.id ?? 'none'}, qty=${singleLineItem?.quantity ?? 'n/a'}, credits=${credits}) — refusing to credit`,
    );
    return;
  }

  const db = getFirestore();
  const creditsRef = db.collection('user_credits').doc(userId);
  // Deterministic per-session log. Checking it FIRST inside the transaction
  // makes the whole credit operation idempotent: a stale-processing retake
  // (>5 min) re-executes this handler, and without this guard the second
  // transaction would credit the balance again for the same purchase.
  const logRef = db.collection('user_credits').doc(userId).collection('transactions').doc(session.id);
  const walletRef = db.collection('users').doc(userId).collection('wallet').doc('current');
  const creditTxRef = db.collection('users').doc(userId).collection('credit_transactions').doc(session.id);

  await db.runTransaction(async (t) => {
    const logSnap = await t.get(logRef);
    if (logSnap.exists) {
      logger.info(`[handleMicroTransaction] Session ${session.id} already credited — skipping duplicate delivery.`);
      return;
    }
    const now = Date.now();
    const doc = await t.get(creditsRef);
    const walletSnap = await t.get(walletRef);

    if (!doc.exists) {
      t.set(creditsRef, { balance: credits, updatedAt: now });
    } else {
      const currentBalance = doc.data()?.balance || 0;
      t.update(creditsRef, { balance: currentBalance + credits, updatedAt: now });
    }

    t.set(logRef, {
      amount: credits,
      type: 'purchase',
      sessionId: session.id,
      timestamp: now
    });

    // Phase 20 canonical wallet update
    let balanceAfter = credits;
    if (walletSnap && !walletSnap.exists) {
      t.set(walletRef, {
        userId,
        balanceCredits: credits,
        autoTopUp: false,
        autoTopUpThreshold: 100,
        currency: 'USD',
        createdAt: now,
        updatedAt: now,
      });
    } else if (walletSnap?.exists) {
      const currentBal = walletSnap.data()?.balanceCredits;
      const validBal = typeof currentBal === 'number' ? currentBal : 0;
      balanceAfter = validBal + credits;
      t.update(walletRef, {
        balanceCredits: balanceAfter,
        updatedAt: now,
      });
    }

    t.set(creditTxRef, {
      id: session.id,
      userId,
      type: 'PURCHASE',
      amountCredits: credits,
      balanceAfter,
      reason: 'Credit Pack Purchase',
      referenceId: session.id,
      createdAt: now,
    });
  });

  logger.info(`[handleMicroTransaction] Added ${credits} credits to user ${maskId(userId)}`);
}

async function handleLicensingCheckoutCompleted(session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') {
    logger.info(`[handleLicensingCheckoutCompleted] Session ${session.id} not paid yet (${session.payment_status})`);
    return;
  }

  const userId = session.metadata?.userId;
  const agreementId = session.metadata?.agreementId;
  const expectedTermsHash = session.metadata?.termsHash;
  if (!userId || !agreementId || !expectedTermsHash) {
    throw new Error('Licensing checkout is missing a versioned agreement reference.');
  }

  const db = getFirestore();
  const agreementRef = db.collection('license_agreements').doc(agreementId);
  const agreementSnapshot = await agreementRef.get();
  if (!agreementSnapshot.exists) throw new Error(`License agreement ${agreementId} was not found.`);

  const agreement = agreementSnapshot.data() ?? {};
  const licensee = agreement.licensee as { name?: unknown; email?: unknown } | undefined;
  const term = agreement.term as { startsAt?: unknown; endsAt?: unknown } | undefined;
  const rightsCovered = agreement.rightsCovered;
  const feeCents = agreement.feeCents;
  const connectedAccountId = agreement.connectedAccountId;
  const trackTitle = agreement.trackTitle;
  const artist = agreement.artist;

  const agreementIsComplete = agreement.status === 'accepted'
    && agreement.licensorUserId === userId
    && typeof agreement.agreementVersion === 'string' && agreement.agreementVersion.length > 0
    && typeof agreement.termsHash === 'string' && agreement.termsHash === expectedTermsHash
    && typeof agreement.acceptedAt !== 'undefined' && agreement.acceptedAt !== null
    && typeof licensee?.name === 'string' && licensee.name.trim().length > 0
    && typeof licensee?.email === 'string' && licensee.email.trim().length > 0
    && typeof agreement.usage === 'string' && agreement.usage.trim().length > 0
    && typeof agreement.territory === 'string' && agreement.territory.trim().length > 0
    && typeof term?.startsAt !== 'undefined' && term.startsAt !== null
    && Object.prototype.hasOwnProperty.call(term ?? {}, 'endsAt')
    && (agreement.exclusivity === 'exclusive' || agreement.exclusivity === 'non-exclusive')
    && Array.isArray(rightsCovered) && rightsCovered.length > 0
    && rightsCovered.every((right) => typeof right === 'string' && right.trim().length > 0)
    && typeof agreement.masterRights === 'boolean'
    && typeof agreement.compositionRights === 'boolean'
    && Number.isInteger(feeCents) && feeCents > 0
    && typeof connectedAccountId === 'string' && /^acct_[a-zA-Z0-9]+$/.test(connectedAccountId)
    && typeof trackTitle === 'string' && trackTitle.trim().length > 0
    && typeof artist === 'string' && artist.trim().length > 0;

  if (!agreementIsComplete) {
    throw new Error(`License agreement ${agreementId} is incomplete or was not accepted.`);
  }
  if (session.consent?.terms_of_service !== 'accepted') {
    throw new Error(`License agreement ${agreementId} lacks Stripe terms acceptance.`);
  }
  if (session.customer_details?.email
    && session.customer_details.email.toLowerCase() !== String(licensee.email).toLowerCase()) {
    throw new Error(`License agreement ${agreementId} licensee does not match the Stripe customer.`);
  }
  if (typeof session.amount_subtotal !== 'number' || session.amount_subtotal < feeCents) {
    throw new Error(`License checkout ${session.id} was underpaid for agreement ${agreementId}.`);
  }

  const artistAmount = feeCents as number;

  // Execute Stripe transfer to connected account
  let transfer: Stripe.Transfer;
  try {
    transfer = await stripe.transfers.create({
      amount: artistAmount,
      currency: 'usd',
      destination: connectedAccountId,
      description: `indii Sync License payout - Session: ${session.id}`,
    }, {
      idempotencyKey: `transfer_${session.id}`,
    });
    logger.info(`[handleLicensingCheckoutCompleted] Transferred ${artistAmount} cents to connected account ${connectedAccountId}, transferId: ${transfer.id}`);
  } catch (err: any) {
    logger.error(`[handleLicensingCheckoutCompleted] Stripe transfer failed for session ${session.id}:`, err);
    throw err; // Throw to trigger webhook retry
  }

  // Record fulfillment with deterministic document IDs. Stripe retries return
  // the same transfer for the idempotency key above; deterministic Firestore
  // IDs make the rest of fulfillment idempotent as well. A batch prevents a
  // license without its matching financial ledger entry (or vice versa).
  const licenseRef = db.collection('licenses').doc(session.id);
  const ledgerRef = db.collection(`users/${userId}/ledger`).doc(`sync_license_${session.id}`);
  const batch = db.batch();

  batch.set(licenseRef, {
    userId,
    title: trackTitle,
    artist,
    licenseType: 'sync',
    status: 'active',
    amount: artistAmount,
    agreementId,
    agreementVersion: agreement.agreementVersion,
    termsHash: agreement.termsHash,
    licensee,
    usage: agreement.usage,
    territory: agreement.territory,
    term,
    exclusivity: agreement.exclusivity,
    rightsCovered,
    masterRights: agreement.masterRights,
    compositionRights: agreement.compositionRights,
    acceptedAt: agreement.acceptedAt,
    stripeSessionId: session.id,
    stripeTransferId: transfer.id,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  batch.set(ledgerRef, {
    type: 'sync_license_sale',
    amount: artistAmount,
    currency: 'usd',
    status: 'paid',
    stripeSessionId: session.id,
    stripeTransferId: transfer.id,
    createdAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  batch.set(agreementRef, {
    status: 'active',
    stripeSessionId: session.id,
    stripeTransferId: transfer.id,
    fulfilledAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  }, { merge: true });

  await batch.commit();
}

/**
 * Founder seat purchase completed (ISSUE-866).
 *
 * Founder activation itself stays a deliberate step (seat numbering, public
 * display name, agreement hash, public founder record — see activateFounderPass), but
 * the PAYMENT must never be silently dropped. This handler verifies the paid
 * amount, records an idempotent fulfillment task, and flags the user profile
 * so the UI can show "payment received — activation pending".
 */
async function handleFounderSeatCheckoutCompleted(session: Stripe.Checkout.Session): Promise<void> {
  const { fulfillFoundingOwnerCheckout } = await import('../../subscription/foundingOwnerCheckout');
  const result = await fulfillFoundingOwnerCheckout(session);
  logger.info(
    `[handleFounderSeatCheckoutCompleted] Founding Owner checkout ${result.alreadyFulfilled ? 'already fulfilled' : 'fulfilled'} for ${maskId(result.uid || 'unknown')}`,
  );
}

/**
 * Marketplace purchase completed (ISSUE-977 / ISSUE-978).
 *
 * The reservation (see createMarketplaceCheckout.ts) already decremented
 * inventory atomically before Stripe was ever contacted. This handler's job
 * is purely to turn a *paid* reservation into a durable, idempotent sale —
 * it must never touch inventory again (that already happened at reservation
 * time, which is what prevents oversell).
 */
async function handleMarketplacePurchaseCompleted(session: Stripe.Checkout.Session): Promise<void> {
  if (session.payment_status !== 'paid') {
    logger.info(`[handleMarketplacePurchaseCompleted] Session ${session.id} not paid yet (${session.payment_status})`);
    return;
  }

  const reservationId = session.metadata?.reservationId;
  if (!reservationId) {
    logger.error('[handleMarketplacePurchaseCompleted] Missing reservationId metadata', { sessionId: session.id });
    return;
  }

  const db = getFirestore();
  const reservationRef = db.collection('marketplace_reservations').doc(reservationId);

  await db.runTransaction(async (tx) => {
    const resSnap = await tx.get(reservationRef);
    if (!resSnap.exists) {
      logger.error(`[handleMarketplacePurchaseCompleted] Reservation ${reservationId} not found`);
      return;
    }
    const reservation = resSnap.data()!;

    // Idempotent: duplicate webhook delivery for an already-completed reservation is a no-op.
    if (reservation.status === 'completed') {
      logger.info(`[handleMarketplacePurchaseCompleted] Reservation ${reservationId} already completed — skipping`);
      return;
    }

    // SECURITY (defense in depth): the reservation must be bound to THIS
    // Stripe session, and the paid amount must equal the server-reserved
    // price. A forged checkout carrying someone else's reservationId (or an
    // underpaid session) must never complete that reservation.
    if (reservation.stripeSessionId !== session.id) {
      logger.error(
        `[handleMarketplacePurchaseCompleted] Reservation ${reservationId} is bound to Stripe session ${maskId(String(reservation.stripeSessionId ?? ''))}, not ${maskId(session.id)} — refusing`,
      );
      return;
    }
    if (Number(session.amount_total) !== Number(reservation.priceCents)) {
      logger.error(
        `[handleMarketplacePurchaseCompleted] Paid amount ${String(session.amount_total)} != reserved ${String(reservation.priceCents)} for reservation ${reservationId} — refusing`,
      );
      return;
    }

    const purchaseRef = db.collection('purchases').doc(session.id); // Stripe session id = natural idempotency key
    tx.set(purchaseRef, {
      buyerId: reservation.buyerId,
      sellerId: reservation.sellerId,
      productId: reservation.productId,
      amount: reservation.priceCents,
      currency: reservation.currency,
      status: 'completed',
      transactionId: session.id,
      createdAt: FieldValue.serverTimestamp(),
    }, { merge: true });

    tx.set(db.collection('revenue').doc(), {
      userId: reservation.sellerId,
      productId: reservation.productId,
      productName: reservation.productTitle,
      amount: reservation.priceCents,
      currency: reservation.currency,
      source: reservation.source === 'social' ? 'social_drop' : reservation.source,
      sourceId: reservation.sourceId || undefined,
      customerId: reservation.buyerId,
      status: 'completed',
      createdAt: FieldValue.serverTimestamp(),
    });

    tx.update(reservationRef, { status: 'completed', completedAt: FieldValue.serverTimestamp() });
  });

  logger.info(`[handleMarketplacePurchaseCompleted] Finalized sale for reservation ${reservationId}, session ${session.id}`);
}

/**
 * Marketplace checkout expired/cancelled without payment — release the
 * inventory reservation made at checkout-creation time (ISSUE-978).
 */
export async function handleMarketplaceCheckoutExpired(session: Stripe.Checkout.Session): Promise<void> {
  // A cart checkout holds several reservations; release them all (ISSUE-1769).
  if (session.metadata?.type === 'marketplace_cart') {
    const cartId = session.metadata.cartId;
    if (cartId) await releaseMarketplaceCart(cartId, 'checkout_expired', session.id);
    return;
  }

  const reservationId = session.metadata?.reservationId;
  if (!reservationId || session.metadata?.type !== 'marketplace_purchase') return;

  const db = getFirestore();
  const reservationRef = db.collection('marketplace_reservations').doc(reservationId);
  const productRef = db.collection('products').doc(session.metadata!.productId as string);

  await db.runTransaction(async (tx) => {
    const resSnap = await tx.get(reservationRef);
    if (!resSnap.exists) return;
    const reservation = resSnap.data()!;

    // Only release reservations still pending — a completed or already-released one is untouched.
    if (reservation.status !== 'reserved') return;

    if (reservation.hasInventoryTracking) {
      tx.update(productRef, { inventory: FieldValue.increment(1) });
    }
    tx.update(reservationRef, { status: 'released', releasedReason: 'checkout_expired' });
  });

  logger.info(`[handleMarketplaceCheckoutExpired] Released reservation ${reservationId} for expired session ${session.id}`);
}

/**
 * Emit a sale conversion event for a Stripe checkout session.
 * Exported for testing.
 */
export async function emitSaleConversion(session: Stripe.Checkout.Session): Promise<void> {
  const userId = session.metadata?.userId;
  if (!userId) return; // Artist unknown, cannot attribute

  const amountCents = session.amount_total ?? 0;
  if (amountCents <= 0) return; // No revenue to record

  const eventId = buildConversionEventId({
    platform: 'stripe',
    eventType: 'sale',
    sourceId: session.id,
  });

  const occurredAt = new Date().toISOString();
  const metadata: Record<string, string> = {
    stripeSessionId: session.id,
  };
  if (session.metadata?.fbclid) {
    metadata.fbclid = session.metadata.fbclid;
  }

  const conversionEvent = {
    schemaVersion: 'conversion-event.v1' as const,
    eventId,
    artistId: userId,
    platform: 'stripe' as const,
    eventType: 'sale' as const,
    occurredAt,
    revenueMinor: amountCents,
    costMinor: 0,
    currency: session.currency?.toUpperCase() || 'USD',
    campaignId: session.metadata?.campaignId || '',
    adCreativeId: '',
    smartLinkSlug: '',
    utmSource: '',
    utmMedium: '',
    utmCampaign: '',
    metadata,
  };

  await enqueueConversionEvent(conversionEvent);
  logger.info('[emitSaleConversion] Queued Stripe sale conversion', {
    userId: maskId(userId),
    sessionId: session.id,
    revenueMinor: amountCents,
  });
}

// A Map, so a metadata type such as "constructor" never reaches Object.prototype.
const PURCHASE_HANDLERS = new Map<string, (session: Stripe.Checkout.Session) => Promise<void>>([
  ['micro_transaction', session => handleMicroTransactionCheckoutCompleted(session)],
  ['marketplace_purchase', session => handleMarketplacePurchaseCompleted(session)],
  ['marketplace_cart', session => completeMarketplaceCart(session)],
  ['licensing_purchase', session => handleLicensingCheckoutCompleted(session)],
  ['founder_seat', session => handleFounderSeatCheckoutCompleted(session)],
  ['pod_order', session => handlePodOrderPaid(session)],
]);

export async function handleCheckoutCompleted(event: Stripe.Event): Promise<void> {
  const session = event.data.object as Stripe.Checkout.Session;

  // A payout batch's funding is the artist paying their collaborators, not a
  // sale: record it and emit no sale conversion.
  if (session.metadata?.type === PAYOUT_FUNDING_CHECKOUT_TYPE) {
    const outcome = await recordPayoutBatchFunding(session.id);
    logger.info('[handleCheckoutCompleted] Payout batch funding', { sessionId: session.id, outcome });
    return;
  }

  // One-time purchases each have their own handler (founder seats: ISSUE-866;
  // POD orders: the ISSUE-1407 paid gate), then emit a sale conversion.
  const purchaseType = session.metadata?.type;
  const purchaseHandler = purchaseType ? PURCHASE_HANDLERS.get(purchaseType) : undefined;
  if (purchaseHandler) {
    await purchaseHandler(session);
    try {
      await emitSaleConversion(session);
    } catch (err) {
      logger.warn(`[handleCheckoutCompleted] Sale conversion emission failed for ${purchaseType}`, { error: err });
    }
    return;
  }

  // Emit sale conversion for all paid checkouts (attributable to an artist).
  try {
    await emitSaleConversion(session);
  } catch (err) {
    logger.warn('[handleCheckoutCompleted] Sale conversion emission failed', { error: err });
    // Non-fatal: subscription logic continues even if conversion emit fails
  }


  if (!session.customer || !session.metadata?.userId || !session.metadata?.tier) {
    logger.error('[handleCheckoutCompleted] Missing required metadata');
    return;
  }

  const userId = session.metadata.userId;
  const tier = session.metadata.tier as SubscriptionTier;
  const stripeCustomerId = session.customer as string;

  // Get subscription details from session
  const subscription = await stripe.subscriptions.retrieve(
    session.subscription as string
  );

  const db = getFirestore();
  const now = Date.now();

  // Update or create subscription
  const subscriptionData: Partial<LocalSubscription> = {
    tier,
    status: mapStripeStatus((subscription as unknown as { status: Stripe.Subscription.Status }).status),
    currentPeriodStart: (subscription as unknown as { current_period_start: number }).current_period_start * 1000,
    currentPeriodEnd: (subscription as unknown as { current_period_end: number }).current_period_end * 1000,
    cancelAtPeriodEnd: (subscription as unknown as { cancel_at_period_end: boolean }).cancel_at_period_end,
    stripeCustomerId,
    stripeSubscriptionId: subscription.id,
    updatedAt: now
  };

  await db.collection('subscriptions').doc(userId).set(subscriptionData, { merge: true });

  logger.info(`[handleCheckoutCompleted] Updated subscription for user ${maskId(userId)}`);
}

/**
 * Helper to update subscription by Stripe customer ID using a transaction.
 * Throws an error if the customer is not found so Stripe can retry later.
 */
async function updateSubscriptionByCustomer(
  stripeCustomerId: string,
  callerName: string,
  updateData: Partial<LocalSubscription>
): Promise<void> {
  const db = getFirestore();

  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(
      db.collection('subscriptions').where('stripeCustomerId', '==', stripeCustomerId).limit(1)
    );

    if (snapshot.empty) {
      throw new Error(`[${callerName}] No user found for customer ${stripeCustomerId}. Retrying expected.`);
    }

    const docRef = snapshot.docs[0].ref;
    tx.update(docRef, { ...updateData, updatedAt: Date.now() });
    logger.info(`[${callerName}] Updated subscription for user ${maskId(snapshot.docs[0].id)}`);
  });
}

/**
 * Handle customer.subscription.created event
 */
export async function handleSubscriptionCreated(event: Stripe.Event): Promise<void> {
  const subscription = event.data.object as Stripe.Subscription;
  const priceItem = subscription.items.data[0];
  let tier = mapStripeTierToSubscriptionTier(
    priceItem?.price.product as string,
    priceItem?.price.recurring?.interval ?? null
  );

  if (!tier && subscription.metadata?.tier) {
    const metaTier = subscription.metadata.tier.toLowerCase();
    if (Object.values(SubscriptionTier).includes(metaTier as SubscriptionTier)) {
      tier = metaTier as SubscriptionTier;
    }
  }

  if (!tier) {
    logger.error('[handleSubscriptionCreated] Unknown tier');
    return;
  }

  await updateSubscriptionByCustomer(subscription.customer as string, 'handleSubscriptionCreated', {
    tier,
    status: mapStripeStatus((subscription as unknown as { status: Stripe.Subscription.Status }).status),
    currentPeriodStart: (subscription as unknown as { current_period_start: number }).current_period_start * 1000,
    currentPeriodEnd: (subscription as unknown as { current_period_end: number }).current_period_end * 1000,
    cancelAtPeriodEnd: (subscription as unknown as { cancel_at_period_end: boolean }).cancel_at_period_end,
    stripeSubscriptionId: subscription.id
  });
}

/**
 * Handle customer.subscription.updated event
 */
export async function handleSubscriptionUpdated(event: Stripe.Event): Promise<void> {
  const subscription = event.data.object as Stripe.Subscription;
  const priceItem = subscription.items.data[0];
  let tier = mapStripeTierToSubscriptionTier(
    priceItem?.price.product as string,
    priceItem?.price.recurring?.interval ?? null
  );

  if (!tier && subscription.metadata?.tier) {
    const metaTier = subscription.metadata.tier.toLowerCase();
    if (Object.values(SubscriptionTier).includes(metaTier as SubscriptionTier)) {
      tier = metaTier as SubscriptionTier;
    }
  }

  if (!tier) {
    logger.error('[handleSubscriptionUpdated] Unknown tier');
    return;
  }

  await updateSubscriptionByCustomer(subscription.customer as string, 'handleSubscriptionUpdated', {
    tier,
    status: mapStripeStatus((subscription as unknown as { status: Stripe.Subscription.Status }).status),
    currentPeriodStart: (subscription as unknown as { current_period_start: number }).current_period_start * 1000,
    currentPeriodEnd: (subscription as unknown as { current_period_end: number }).current_period_end * 1000,
    cancelAtPeriodEnd: (subscription as unknown as { cancel_at_period_end: boolean }).cancel_at_period_end
  });
}

/**
 * Handle customer.subscription.deleted event
 */
export async function handleSubscriptionDeleted(event: Stripe.Event): Promise<void> {
  const subscription = event.data.object as Stripe.Subscription;

  await updateSubscriptionByCustomer(subscription.customer as string, 'handleSubscriptionDeleted', {
    tier: SubscriptionTier.FREE,
    status: 'active',
    currentPeriodStart: Date.now(),
    currentPeriodEnd: Date.now() + 30 * 24 * 60 * 60 * 1000,
    cancelAtPeriodEnd: false,
    stripeSubscriptionId: FieldValue.delete() as unknown as string
  });
}

/**
 * Handle invoice.paid event — updates subscription status and writes a
 * ledger entry so the Finance dashboard reflects accurate billing history.
 * Item 208: Revenue Share Ledger real-time sync.
 */
export async function handleInvoicePaid(event: Stripe.Event): Promise<void> {
  const invoice = event.data.object as Stripe.Invoice;
  if (!invoice.customer) return;

  // ISSUE-1410: the LIVE subscription object is the status authority. Events
  // are not ordered by Stripe, so a late-arriving invoice.paid after a
  // cancellation must never resurrect the subscription to 'active' — derive
  // the status (and period bounds) from the live object instead of trusting
  // the event's implied state. One-time invoices (no subscription field)
  // never touch subscription status at all; they still get a ledger entry.
  const invoiceSubscriptionId = (invoice as unknown as { subscription?: string }).subscription;

  if (invoiceSubscriptionId) {
    const subscription = await stripe.subscriptions.retrieve(invoiceSubscriptionId);
    const updateData: Partial<LocalSubscription> = {
      status: mapStripeStatus((subscription as unknown as { status: Stripe.Subscription.Status }).status),
      currentPeriodStart: (subscription as unknown as { current_period_start: number }).current_period_start * 1000,
      currentPeriodEnd: (subscription as unknown as { current_period_end: number }).current_period_end * 1000,
      cancelAtPeriodEnd: (subscription as unknown as { cancel_at_period_end: boolean }).cancel_at_period_end,
    };
    await updateSubscriptionByCustomer(invoice.customer as string, 'handleInvoicePaid', updateData);
  }

  // Write ledger entry for Finance dashboard
  const db = getFirestore();
  const subSnapshot = await db.collection('subscriptions')
    .where('stripeCustomerId', '==', invoice.customer as string)
    .limit(1)
    .get();

  if (!subSnapshot.empty) {
    const userId = subSnapshot.docs[0].id;
    // Deterministic document ID keyed by the invoice: the webhook idempotency
    // guard allows a retake after a crashed worker (>5 min stale processing),
    // and a second write with a random ID would duplicate the ledger row and
    // double-count the payment in Finance. set() (not add()) makes a duplicate
    // delivery overwrite the same row with identical content.
    await db.collection(`users/${userId}/ledger`).doc(`subscription_payment_${invoice.id}`).set({
      type: 'subscription_payment',
      invoiceId: invoice.id,
      invoiceNumber: invoice.number || invoice.id,
      amount: invoice.total,
      currency: invoice.currency || 'usd',
      status: 'paid',
      periodStart: (invoice as unknown as { period_start?: number }).period_start ? (invoice as unknown as { period_start: number }).period_start * 1000 : null,
      periodEnd: (invoice as unknown as { period_end?: number }).period_end ? (invoice as unknown as { period_end: number }).period_end * 1000 : null,
      pdfUrl: invoice.invoice_pdf || null,
      createdAt: FieldValue.serverTimestamp(),
    });
    logger.info(`[handleInvoicePaid] Ledger entry written for user ${maskId(userId)}`);
  }
}

/**
 * Handle invoice.payment_failed event — marks subscription as past_due and
 * writes a dunning notification record so the UI can prompt re-authentication.
 * Item 204: Failed Payment Dunning Flow.
 */
export async function handleInvoicePaymentFailed(event: Stripe.Event): Promise<void> {
  const invoice = event.data.object as Stripe.Invoice;
  if (!invoice.customer) return;

  await updateSubscriptionByCustomer(invoice.customer as string, 'handleInvoicePaymentFailed', {
    status: 'past_due'
  });

  // Write a dunning notification so the client can surface a re-auth prompt.
  // When an email provider (e.g. SendGrid) is configured, process this queue
  // via a separate Cloud Function subscribed to Firestore triggers on
  // `dunning_notifications`.
  const db = getFirestore();
  const subSnapshot = await db.collection('subscriptions')
    .where('stripeCustomerId', '==', invoice.customer as string)
    .limit(1)
    .get();

  if (!subSnapshot.empty) {
    const userId = subSnapshot.docs[0].id;
    // Deterministic ID keyed by the invoice — duplicate delivery (including a
    // stale-processing retake) must not queue the same dunning prompt twice.
    await db.collection('dunning_notifications').doc(`dunning_${invoice.id}`).set({
      userId,
      stripeCustomerId: invoice.customer as string,
      invoiceId: invoice.id,
      amount: invoice.total,
      currency: invoice.currency || 'usd',
      attemptCount: (invoice as unknown as { attempt_count?: number }).attempt_count || 1,
      nextPaymentAttempt: (invoice as unknown as { next_payment_attempt?: number }).next_payment_attempt
        ? (invoice as unknown as { next_payment_attempt: number }).next_payment_attempt * 1000
        : null,
      customerEmail: invoice.customer_email || null,
      status: 'pending',
      createdAt: FieldValue.serverTimestamp(),
    });
    logger.info(`[handleInvoicePaymentFailed] Dunning notification queued for user ${maskId(userId)}`);
  }
}

/**
 * Look up the checkout session that produced a refunded charge. Throws so
 * Stripe retries when the lookup itself fails (fail closed, like every other
 * financial read in this file).
 */
export async function resolveChargeCheckoutSession(
  charge: Stripe.Charge,
): Promise<Stripe.Checkout.Session | undefined> {
  const paymentIntent = typeof charge.payment_intent === 'string' ? charge.payment_intent : null;
  if (!paymentIntent) return undefined;

  try {
    const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntent, limit: 1 });
    return sessions.data[0];
  } catch (error: unknown) {
    logger.error('[resolveChargeCheckoutSession] Failed to look up checkout session — throwing for retry', {
      chargeId: charge.id,
      error: error instanceof Error ? error.message : String(error),
    });
    throw error;
  }
}
