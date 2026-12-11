/**
 * Free plan: one account per email inbox.
 *
 * The Free plan's monthly AI allowance is paid by indii, so a person could
 * otherwise farm it by opening accounts on aliases of one inbox
 * (a.b@gmail.com, ab@gmail.com, ab+2@gmail.com). The first account that uses
 * the Free allowance claims the inbox; any other account on the same inbox
 * has to upgrade or pay with credits. Paid plans and credits are unaffected.
 *
 * "+tag" aliases are folded only at providers known to deliver them to the
 * same inbox; on other domains "name+x" can be a separate mailbox.
 *
 * Only a SHA-256 of the canonical inbox is stored (freePlanInboxes/{hash}),
 * which clients can't read (default-deny Firestore rule).
 */
import { createHash } from 'crypto';
import * as admin from 'firebase-admin';

export const FREE_PLAN_INBOX_COLLECTION = 'freePlanInboxes';

const GMAIL_DOMAINS = new Set(['gmail.com', 'googlemail.com']);
/** Providers where "name+anything" always lands in "name"'s inbox. */
const PLUS_ALIAS_DOMAINS = new Set([
  ...GMAIL_DOMAINS,
  'outlook.com', 'hotmail.com', 'live.com', 'msn.com',
  'icloud.com', 'me.com', 'mac.com',
  'proton.me', 'protonmail.com', 'pm.me',
  'fastmail.com', 'fastmail.fm',
  'zoho.com', 'yandex.com', 'yandex.ru',
]);

/** The inbox an address delivers to: case, known "+tag" aliases and Gmail's dots removed. */
export function canonicalInbox(email: string): string | null {
  const trimmed = email.trim().toLowerCase();
  const at = trimmed.lastIndexOf('@');
  if (at <= 0 || at === trimmed.length - 1) return null;
  let local = trimmed.slice(0, at);
  let domain = trimmed.slice(at + 1);
  if (PLUS_ALIAS_DOMAINS.has(domain)) {
    const plus = local.indexOf('+');
    if (plus >= 0) local = local.slice(0, plus);
  }
  if (GMAIL_DOMAINS.has(domain)) {
    local = local.replace(/\./g, '');
    domain = 'gmail.com';
  }
  if (!local) return null;
  return `${local}@${domain}`;
}

export function freePlanInboxKey(email: string): string | null {
  const inbox = canonicalInbox(email);
  return inbox ? createHash('sha256').update(inbox).digest('hex') : null;
}

export type FreePlanInbox =
  | { ok: true; key: string }
  | { ok: false; reason: string };

export const FREE_PLAN_UNVERIFIED_REASON =
  'The Free plan needs a verified email address. Verify your email, upgrade, or pay with credits.';
export const FREE_PLAN_INBOX_TAKEN_REASON =
  'Another account on this email inbox already uses the Free plan. Upgrade or pay with credits to keep generating.';

/** Fail-secure: any lookup problem means the Free allowance can't pay. */
export async function resolveFreePlanInbox(userId: string): Promise<FreePlanInbox> {
  try {
    const user = await admin.auth().getUser(userId);
    const key = typeof user.email === 'string' && user.emailVerified === true
      ? freePlanInboxKey(user.email)
      : null;
    return key ? { ok: true, key } : { ok: false, reason: FREE_PLAN_UNVERIFIED_REASON };
  } catch (error) {
    console.warn('[CostControl] Free plan inbox lookup failed', { userId, error });
    return { ok: false, reason: FREE_PLAN_UNVERIFIED_REASON };
  }
}
