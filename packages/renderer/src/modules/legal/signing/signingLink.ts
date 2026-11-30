/**
 * Signing links put the single-use token in the URL fragment (`/sign#t=...`),
 * which browsers never send to servers, so it stays out of hosting logs,
 * analytics and referrers.
 */

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export const SIGNING_PATH = '/sign';

export function buildSigningUrl(token: string, origin: string): string {
    if (!TOKEN_PATTERN.test(token)) throw new Error('Malformed signing token.');
    return `${origin.replace(/\/+$/, '')}${SIGNING_PATH}#t=${token}`;
}

/** Reads the token from a location hash such as `#t=abc…`; null when absent or malformed. */
export function readSigningToken(hash: string): string | null {
    const value = new URLSearchParams(hash.replace(/^#/, '')).get('t');
    return value && TOKEN_PATTERN.test(value) ? value : null;
}
