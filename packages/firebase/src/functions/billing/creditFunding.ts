/**
 * Credit funding for AI operations.
 *
 * A credit pack is the way to keep working once a plan can't pay for an
 * operation: the monthly or daily AI limit is reached, the plan doesn't include
 * video, a model or size is above the plan, or a Founding Owner's 12 included
 * months have ended. One credit pays for $0.0025 of AI cost, and the packs
 * (STANDARD_CREDIT_PACKS) sell a credit for $0.007 to $0.01, so every
 * credit-funded operation earns 2.8 to 4 times its AI cost.
 *
 * The wallet is users/{uid}/wallet/current (balanceCredits). The legacy
 * user_credits/{uid}.balance is kept in step when it exists, the same way the
 * deductCredits callable does it.
 */
import * as crypto from 'crypto';
import { FieldValue, type DocumentReference, type DocumentSnapshot, type Firestore, type Transaction } from 'firebase-admin/firestore';

/** AI cost that one credit pays for, in US dollars. */
export const CREDIT_VALUE_USD = 0.0025;

/**
 * Operations a credit-funded account may start in one hour. Credits are
 * prepaid, so this only guards against a runaway client, and it never falls
 * below the plan's own hourly limit.
 */
export const CREDIT_FUNDED_HOURLY_OPERATION_LIMIT = 60;

/** Packs a refusal can point to, cheapest first. Kept in step with STANDARD_CREDIT_PACKS. */
export const CREDIT_PACK_SUMMARY = '500 credits for $5, 2,500 for $20 or 10,000 for $70';

export type OperationFunding = 'plan' | 'credits';

/** Whole credits that pay for an AI cost. Any paid operation costs at least one credit. */
export function creditsForCost(costUsd: number): number {
  if (!Number.isFinite(costUsd) || costUsd <= 0) return 0;
  // Round to a micro-dollar first so float noise never adds a credit.
  const micros = Math.round(costUsd * 1_000_000);
  return Math.max(1, Math.ceil(micros / Math.round(CREDIT_VALUE_USD * 1_000_000)));
}

export interface CreditWalletRefs {
  walletRef: DocumentReference;
  legacyRef: DocumentReference;
}

export function creditWalletRefs(db: Firestore, userId: string): CreditWalletRefs {
  return {
    walletRef: db.doc(`users/${userId}/wallet/current`),
    legacyRef: db.doc(`user_credits/${userId}`),
  };
}

/** The spendable balance in whole credits. A missing or malformed wallet holds none. */
export function creditBalanceFrom(walletSnap: DocumentSnapshot | undefined): number {
  const value = walletSnap?.exists ? walletSnap.data()?.balanceCredits : undefined;
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
}

/**
 * Charge credits for an operation inside the caller's transaction. Every read
 * (the wallet and legacy snapshots) must already have happened. Returns the
 * transaction id and the balance left.
 */
export function writeCreditCharge(params: {
  tx: Transaction;
  db: Firestore;
  userId: string;
  operationId: string;
  operationType: string;
  credits: number;
  refs: CreditWalletRefs;
  walletSnap: DocumentSnapshot;
  legacySnap: DocumentSnapshot;
}): { transactionId: string; balanceAfter: number } {
  const { tx, db, userId, operationId, operationType, credits, refs, walletSnap, legacySnap } = params;
  const balanceBefore = creditBalanceFrom(walletSnap);
  if (credits <= 0 || balanceBefore < credits) {
    throw new Error('Credit balance does not cover this operation');
  }
  const balanceAfter = balanceBefore - credits;
  const now = Date.now();
  const transactionId = `ai_${operationId}`;

  tx.set(refs.walletRef, { balanceCredits: balanceAfter, updatedAt: now }, { merge: true });
  tx.set(db.doc(`users/${userId}/credit_transactions/${transactionId}`), {
    id: transactionId,
    userId,
    type: 'CONSUMPTION',
    amountCredits: credits,
    balanceAfter,
    reason: `AI ${operationType.replace(/_/g, ' ')}`,
    referenceId: operationId,
    createdAt: now,
  });
  if (legacySnap.exists) {
    const legacyBalance = Number(legacySnap.data()?.balance) || 0;
    tx.update(refs.legacyRef, { balance: Math.max(0, legacyBalance - credits), updatedAt: now });
  }

  // Auto reload works the same as a manual deduction: the wallet event is the
  // trigger the top-up flow already listens for.
  const walletData = walletSnap.data() || {};
  const threshold = typeof walletData.autoTopUpThreshold === 'number' ? walletData.autoTopUpThreshold : 100;
  if (walletData.autoTopUp === true && balanceAfter <= threshold) {
    const eventId = `event_${now}_${crypto.randomUUID()}`;
    tx.set(db.doc(`users/${userId}/wallet_events/${eventId}`), {
      id: eventId,
      userId,
      type: 'AUTO_TOP_UP_TRIGGERED',
      balanceAfter,
      threshold,
      packId: typeof walletData.autoTopUpPackId === 'string' ? walletData.autoTopUpPackId : 'pack_starter_500',
      createdAt: now,
      status: 'PENDING',
    });
  }

  return { transactionId, balanceAfter };
}

/** Credits a reservation charged, or 0 when the plan paid for it. */
export function chargedCreditsOf(reservation: Record<string, unknown>): number {
  if (reservation.fundedBy !== 'credits') return 0;
  const credits = Number(reservation.creditsCharged);
  return Number.isInteger(credits) && credits > 0 ? credits : 0;
}

/** Read what a credit refund needs. Call before the transaction's first write. */
export async function readCreditRefundSnapshots(
  tx: Transaction,
  db: Firestore,
  userId: string,
  reservation: Record<string, unknown>,
): Promise<{ refs: CreditWalletRefs; legacySnap: DocumentSnapshot } | undefined> {
  if (chargedCreditsOf(reservation) === 0) return undefined;
  const refs = creditWalletRefs(db, userId);
  const legacySnap = await tx.get(refs.legacyRef);
  return { refs, legacySnap };
}

/** Give back the credits of a voided operation, with a REFUND record. */
export function writeCreditRefund(params: {
  tx: Transaction;
  db: Firestore;
  userId: string;
  operationId: string;
  reservation: Record<string, unknown>;
  snapshots: { refs: CreditWalletRefs; legacySnap: DocumentSnapshot } | undefined;
}): void {
  const { tx, db, userId, operationId, reservation, snapshots } = params;
  const credits = chargedCreditsOf(reservation);
  if (credits === 0 || !snapshots) return;
  const now = Date.now();
  const transactionId = `ai_refund_${operationId}`;
  tx.set(snapshots.refs.walletRef, {
    balanceCredits: FieldValue.increment(credits),
    updatedAt: now,
  }, { merge: true });
  tx.set(db.doc(`users/${userId}/credit_transactions/${transactionId}`), {
    id: transactionId,
    userId,
    type: 'REFUND',
    amountCredits: credits,
    reason: 'AI operation did not run',
    referenceId: operationId,
    createdAt: now,
  });
  if (snapshots.legacySnap.exists) {
    tx.update(snapshots.refs.legacyRef, { balance: FieldValue.increment(credits), updatedAt: now });
  }
}

/** The refusal text when neither the plan nor the wallet can pay. */
export function creditShortfallReason(planReason: string | undefined, creditsRequired: number, creditBalance: number): string {
  const lead = planReason ? `${planReason.replace(/\s+$/, '')} ` : '';
  const need = `This needs ${creditsRequired.toLocaleString('en-US')} credit${creditsRequired === 1 ? '' : 's'}`
    + ` and your wallet has ${creditBalance.toLocaleString('en-US')}.`;
  return `${lead}${need} Buy a credit pack (${CREDIT_PACK_SUMMARY}) or upgrade your plan to keep going.`;
}
