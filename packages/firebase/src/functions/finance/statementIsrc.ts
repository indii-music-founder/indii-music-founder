/**
 * ISRCs as earnings statements store them: hyphen-free and upper-case
 * (`ingestEarningsReport`). Anything that joins to earnings by ISRC uses this
 * form, so a hyphenated ISRC on a release or a campaign still matches.
 */
export const STATEMENT_ISRC_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;

export const normalizeIsrc = (value: string): string => value.replace(/-/g, '').trim().toUpperCase();

/** The statement form of an ISRC, or null when the value is not one. */
export function statementIsrc(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const isrc = normalizeIsrc(value);
    return STATEMENT_ISRC_PATTERN.test(isrc) ? isrc : null;
}
