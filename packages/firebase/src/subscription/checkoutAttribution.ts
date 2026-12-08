/**
 * Checkout attribution: which link (creator, ad, post) brought the buyer.
 *
 * The landing site saves the visitor's `utm_*` tags on `users/{uid}.campaign`
 * at sign-up (`packages/landing/src/lib/auth.ts`). Checkout copies them into
 * the Stripe session metadata, so every payment shows its source in Stripe and
 * creator commissions can be paid from Stripe's own records.
 *
 * The stored values were written by the client, so they are attribution
 * hints only: never used for pricing, access or anything a buyer could gain
 * from forging. Unknown keys and unexpected characters are dropped.
 */

import type { Firestore } from 'firebase-admin/firestore';
import * as logger from 'firebase-functions/logger';

export const ATTRIBUTION_KEYS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'utm_term'] as const;
export type CheckoutAttribution = Partial<Record<typeof ATTRIBUTION_KEYS[number], string>>;

const MAX_VALUE_LENGTH = 100;
const SAFE_VALUE = /^[A-Za-z0-9 _.\-+]+$/;

/** Keeps only known tags with short, plain values. */
export function sanitizeAttribution(raw: unknown): CheckoutAttribution {
  if (!raw || typeof raw !== 'object') return {};
  const source = raw as Record<string, unknown>;
  const result: CheckoutAttribution = {};
  for (const key of ATTRIBUTION_KEYS) {
    const value = source[key];
    if (typeof value !== 'string') continue;
    const trimmed = value.trim().slice(0, MAX_VALUE_LENGTH);
    if (trimmed && SAFE_VALUE.test(trimmed)) result[key] = trimmed;
  }
  return result;
}

/**
 * Reads the buyer's saved attribution. A failed read never blocks a sale:
 * it is logged and the checkout proceeds without attribution.
 */
export async function readCheckoutAttribution(firestore: Firestore, uid: string): Promise<CheckoutAttribution> {
  try {
    const snap = await firestore.collection('users').doc(uid).get();
    if (!snap?.exists) return {};
    return sanitizeAttribution(snap.data()?.campaign);
  } catch (error) {
    logger.warn('[checkoutAttribution] Could not read buyer attribution; checkout continues without it', {
      uid,
      error: error instanceof Error ? error.message : String(error),
    });
    return {};
  }
}
