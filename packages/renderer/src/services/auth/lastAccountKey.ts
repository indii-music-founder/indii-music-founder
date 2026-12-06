/**
 * localStorage key holding the uid of the account this browser profile last
 * signed in with. AccountBoundaryCleanup writes it after each sign-in and
 * removes it on sign-out; startup reads it to tell a returning, signed-in
 * artist from a signed-out visitor before Firebase has restored the session.
 *
 * Kept in its own module so startup can read it without loading the cleanup.
 */
export const LAST_ACCOUNT_KEY = 'indii:last-authenticated-account';

/** True when this browser profile was signed in when it was last used. */
export function hasRememberedAccount(): boolean {
    try {
        return !!localStorage.getItem(LAST_ACCOUNT_KEY);
    } catch {
        // Storage can be unavailable (privacy mode, sandboxed frame): nothing is remembered.
        return false;
    }
}
