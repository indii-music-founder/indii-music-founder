/** Bump whenever the Studio Terms of Service change; retained in each new account's assent record. */
export const STUDIO_TERMS_VERSION = '2026-04-15';
export const STUDIO_TERMS_PATH = '/terms';

export function hasCurrentTermsAcceptance(value: unknown): value is { version: typeof STUDIO_TERMS_VERSION; accepted: true } {
    return Boolean(value && typeof value === 'object' && 'version' in value && value.version === STUDIO_TERMS_VERSION
        && 'accepted' in value && value.accepted === true);
}
