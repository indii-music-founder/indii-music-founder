/**
 * Founder seats: numbering, receipt hash and the public record.
 *
 * Shared by manual activation (`activateFounderPass`, payment by wire, check or
 * Cash App) and card payment (`fulfillFoundingOwnerCheckout`), so both give a
 * founder the same seat number, receipt and public entry.
 *
 * Seat 1 is the owner's reserved seat. Sales stop at 25 seats (including
 * seat 1) so the offer can be looked at again before more are sold. The owner
 * can set another number with `FOUNDER_SEAT_LIMIT`.
 */

import { createHash } from 'crypto';
import { founderAgreementMessage, parsePublicFounders, type PublicFounderRecord } from '@indii/shared';

export const FOUNDER_AGREEMENT_VERSION = '1.0.0';
export const RESERVED_OWNER_SEAT = 1;
const MAX_NAME_LENGTH = 64;
const NAME_PATTERN = /^[\p{L}\p{N}\s\-_'.]+$/u;

export const DEFAULT_FOUNDER_SEAT_LIMIT = 25;

/** Total seats allowed. Read on each call so a config change applies without a code change. */
export function getFounderSeatLimit(env: NodeJS.ProcessEnv = process.env): number | null {
    const raw = env.FOUNDER_SEAT_LIMIT?.trim();
    if (!raw) return DEFAULT_FOUNDER_SEAT_LIMIT;
    const limit = Number(raw);
    return Number.isInteger(limit) && limit > RESERVED_OWNER_SEAT ? limit : DEFAULT_FOUNDER_SEAT_LIMIT;
}

/** A public name that passes the character rules, or null. */
export function cleanFounderName(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > MAX_NAME_LENGTH || !NAME_PATTERN.test(trimmed)) return null;
    return trimmed;
}

/** SHA-256 of "{name}|{agreementVersion}|{joinedAt}": the founder's receipt, recomputable by anyone. */
export function founderVerificationHash(name: string, joinedAt: string, agreementVersion = FOUNDER_AGREEMENT_VERSION): string {
    return createHash('sha256').update(founderAgreementMessage(name, agreementVersion, joinedAt)).digest('hex');
}

/** Seats already taken: every numbered founder record, plus the owner's reserved seat. */
export function takenSeatNumbers(founderRecords: ReadonlyArray<Record<string, unknown> | undefined>): Set<number> {
    const taken = new Set<number>([RESERVED_OWNER_SEAT]);
    for (const record of founderRecords) {
        const seat = record?.seat;
        if (typeof seat === 'number' && Number.isInteger(seat) && seat >= 1) taken.add(seat);
    }
    return taken;
}

/** The next seat number: one above the highest taken seat, so numbers never repeat. */
export function nextFounderSeat(founderRecords: ReadonlyArray<Record<string, unknown> | undefined>): number {
    return Math.max(...takenSeatNumbers(founderRecords)) + 1;
}

/** True when a seat limit is set and every seat in it is taken. */
export function founderSeatsFull(
    founderRecords: ReadonlyArray<Record<string, unknown> | undefined>,
    limit: number | null = getFounderSeatLimit(),
): boolean {
    return limit !== null && takenSeatNumbers(founderRecords).size >= limit;
}

/** The public list for `founders_meta/summary.founders`, rebuilt from every founder record plus the new one. No uid is published. */
export function publicFounderList(
    founderRecords: ReadonlyArray<Record<string, unknown> | undefined>,
    added: PublicFounderRecord,
): PublicFounderRecord[] {
    return parsePublicFounders({ founders: [...founderRecords, added] });
}
