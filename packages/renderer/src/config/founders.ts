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

export const AGREEMENT_VERSION = '1.0.0';

/**
 * The exact terms promised to every founder.
 * This object is the source of truth for founder benefits.
 */
export const AGREEMENT_TERMS = {
  price_usd: 2500,
  payment_type: 'one_time' as const,
  // The number of seats is set by New Detroit Music LLC and can change
  // (FOUNDER_SEAT_LIMIT on the server; unset means no limit). Seat 1 is reserved.
  seat_limit: 'set_by_company' as const,
  reserved_internal_seats: 1,
  refunds: 'all_sales_final' as const,
  access: 'lifetime' as const,
  desktop_delivery: ['macOS DMG', 'Windows EXE'] as const,
  // API costs (Gemini, Vertex AI, etc.) are passed through at cost — no markup.
  // Founders provide their own API keys (e.g., via settings) and are
  // responsible for their own consumption directly with providers.
  // See: docs/FOUNDERS_PLAN.md — "Open Questions: API cost pass-through"
  api_costs: 'pass_through_at_cost' as const,
  features: 'all_current_and_future' as const,
  name_in_code: true,
  software_lifetime: true,
  // Investment Rollover: The initial $2,500 acts as a credited basis for any future
  // investment rounds. (e.g. A subsequent $5,000 investment yields a $7,500 return basis).
  investment_rollover_basis: true,
  indii_music_entity: 'New Detroit Music LLC',
  covenant_established: '2026-03-17',
} as const;
