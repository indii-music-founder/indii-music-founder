/**
 * FOUNDERS AGREEMENT
 * FOUNDERS COVENANT
 * New Detroit Music LLC — chartered 2024
 *
 * This file holds the agreement version and terms. The permanent, append-only
 * record of founding members is published in Firestore
 * (founders_meta/summary.founders, readable by anyone) and shown at
 * https://indii.music/founders, which recomputes every hash in the browser.
 * activateFounderPass writes it; nothing on the page or in the record is
 * edited by hand. (Until 2026-12-06 the record was this file's FOUNDERS array,
 * committed to the git repository; no entry was ever committed there.)
 *
 * Governance rules (enforced by New Detroit Music LLC):
 *   1. Entries are APPEND-ONLY. Existing entries must never be modified or removed.
 *   2. The AGREEMENT_TERMS below represent binding commitments to every founder listed.
 *   3. Removal of any entry constitutes a material breach of the founder agreement.
 *   4. The verificationHash for each entry is SHA-256("{name}|{AGREEMENT_VERSION}|{joinedAt}")
 *      and serves as the founder's receipt. It can be independently verified
 *      from the published name, agreement version and join time.
 *
 * Verification:
 *   import crypto from 'crypto';
 *   const hash = crypto.createHash('sha256')
 *     .update(`${name}|${AGREEMENT_VERSION}|${joinedAt}`)
 *     .digest('hex');
 *   // hash must equal the published verificationHash for the record to be valid.
 */

// 1.1.0 (2026-12-11): Scale's monthly allowance for the first 12 months, then the
// owner's own key or credit packs; 200 GB; 25 seats; the seat is a software
// purchase only. Seats sold under 1.0.0 keep their recorded version and hash.
export const AGREEMENT_VERSION = '1.1.0';

/**
 * The exact terms promised to every founder.
 * This object is the source of truth for founder benefits; the checkout,
 * the dashboard banner and the landing page must say the same thing.
 */
export const AGREEMENT_TERMS = {
  price_usd: 2500,
  payment_type: 'one_time' as const,
  // 25 seats by default (FOUNDER_SEAT_LIMIT on the server can change it).
  // Seat 1 is reserved.
  seat_limit: 25,
  reserved_internal_seats: 1,
  refunds: 'all_sales_final' as const,
  access: 'lifetime' as const,
  plan_features: 'scale' as const,
  desktop_delivery: ['macOS DMG', 'Windows EXE'] as const,
  // Scale's monthly intelligence allowance for the first 12 months after the
  // seat starts; after that the owner adds their own Google key or buys
  // credit packs. Enforced in operationBudget.ts / operationCostShared.ts.
  included_usage_months: 12,
  usage_after_included_months: 'own_key_or_credit_packs' as const,
  storage_gb: 200,
  name_in_code: true,
  software_lifetime: true,
  // A software purchase only: no equity, profit share, security or any
  // right to a financial return.
  is_investment: false,
  indii_music_entity: 'New Detroit Music LLC',
  covenant_established: '2026-03-17',
} as const;
