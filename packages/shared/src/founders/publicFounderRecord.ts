/**
 * The public founder record.
 *
 * Each founder's entry is published in `founders_meta/summary.founders`, which
 * anyone can read, and shown at indii.music/founders. The verification hash is
 * SHA-256 of `founderAgreementMessage(...)`, so anyone can recompute it from the
 * published name, agreement version and join time.
 */

export interface PublicFounderRecord {
    seat: number;
    name: string;
    joinedAt: string;
    verificationHash: string;
    agreementVersion: string;
}

/** The exact text whose SHA-256 is a founder's verification hash. */
export function founderAgreementMessage(name: string, agreementVersion: string, joinedAt: string): string {
    return `${name}|${agreementVersion}|${joinedAt}`;
}

const HASH_PATTERN = /^[0-9a-f]{64}$/;

function toRecord(value: unknown): PublicFounderRecord | null {
    if (typeof value !== 'object' || value === null) return null;
    const entry = value as Record<string, unknown>;
    const { seat, name, joinedAt, verificationHash, agreementVersion } = entry;
    if (typeof seat !== 'number' || !Number.isInteger(seat) || seat < 1) return null;
    if (typeof name !== 'string' || name.trim().length === 0) return null;
    if (typeof joinedAt !== 'string' || Number.isNaN(Date.parse(joinedAt))) return null;
    if (typeof verificationHash !== 'string' || !HASH_PATTERN.test(verificationHash)) return null;
    if (typeof agreementVersion !== 'string' || agreementVersion.length === 0) return null;
    return { seat, name, joinedAt, verificationHash, agreementVersion };
}

/**
 * Reads the public founder list from a `founders_meta/summary` document.
 * Entries without a verification hash (written before the record moved off
 * the git repository) or with a malformed field are left out. Sorted by seat;
 * a repeated seat keeps its first entry.
 */
export function parsePublicFounders(summary: unknown): PublicFounderRecord[] {
    if (typeof summary !== 'object' || summary === null) return [];
    const list = (summary as Record<string, unknown>).founders;
    if (!Array.isArray(list)) return [];
    const bySeat = new Map<number, PublicFounderRecord>();
    for (const value of list) {
        const record = toRecord(value);
        if (record && !bySeat.has(record.seat)) bySeat.set(record.seat, record);
    }
    return [...bySeat.values()].sort((a, b) => a.seat - b.seat);
}
