import type { User } from 'firebase/auth';
import { logger } from '@/utils/logger';

/**
 * A verified email address reaches the server only through a fresh ID token.
 *
 * Firebase reloads the account when the app starts, so `user.emailVerified`
 * turns true as soon as the person opens the verification link and comes
 * back. The cached ID token keeps `email_verified: false` until it refreshes
 * (up to an hour), and every callable that requires a verified address
 * refuses meanwhile. These helpers refresh the token once when the account
 * and the token disagree.
 */

export const VERIFIED_EMAIL_TOKEN_TIMEOUT_MS = 5_000;

export type TokenUser = {
    email?: string | null;
    emailVerified?: boolean;
    getIdTokenResult?: User['getIdTokenResult'];
    getIdToken?: User['getIdToken'];
};

/** Only an account whose address is verified can have a token that lags behind it. */
export function mayHaveStaleVerificationClaim(user: TokenUser): boolean {
    return !!user.email
        && user.emailVerified === true
        && typeof user.getIdTokenResult === 'function'
        && typeof user.getIdToken === 'function';
}

/**
 * Refreshes the ID token when the account is verified but the token still
 * says it is not. Returns true when it refreshed. Never rejects and never
 * waits longer than `timeoutMs`: on failure or timeout the token stays as it
 * was and sign-in carries on.
 */
export async function refreshTokenIfEmailNewlyVerified(user: TokenUser, timeoutMs = VERIFIED_EMAIL_TOKEN_TIMEOUT_MS): Promise<boolean> {
    if (!mayHaveStaleVerificationClaim(user)) return false;
    const refresh = (async () => {
        try {
            const { claims } = await user.getIdTokenResult!();
            if (claims.email_verified === true) return false;
            await user.getIdToken!(true);
            return true;
        } catch (error: unknown) {
            logger.warn('[Auth] Could not refresh the sign-in token after email verification:', error);
            return false;
        }
    })();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<false>(resolve => {
        timer = setTimeout(() => {
            logger.warn('[Auth] Token refresh after email verification timed out; continuing with the current token.');
            resolve(false);
        }, timeoutMs);
    });
    try {
        return await Promise.race([refresh, timeout]);
    } finally {
        clearTimeout(timer);
    }
}
