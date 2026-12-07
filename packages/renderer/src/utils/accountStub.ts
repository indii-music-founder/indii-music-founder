/**
 * The `users/{uid}` document that sign-in writes before any profile exists.
 *
 * Email sign-up records the terms acceptance, and the auth listener records
 * the sign-in, before the profile layer has saved a profile. Neither writes a
 * profile field, so a document holding only these keys is an account whose
 * profile has not been created yet: the app must create it (and treat the
 * account as new) instead of loading the stub as if it were a profile.
 */
const ACCOUNT_STUB_KEYS = new Set([
    'id',
    'uid',
    'email',
    'displayName',
    'photoURL',
    'termsAcceptance',
    'createdAt',
    'updatedAt',
    'lastLogin',
]);

/** True when the stored document holds nothing beyond what sign-in writes. */
export function isAccountStub(stored: object): boolean {
    return Object.keys(stored).every(key => ACCOUNT_STUB_KEYS.has(key));
}
