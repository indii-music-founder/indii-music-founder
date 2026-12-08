/**
 * Where a Meta (Facebook Login) connection returns to (ISSUE-1776).
 *
 * Every Meta connection lands on `/auth/instagram/callback`. A connection
 * started from Marketing → Ad Buying should come back there, not to Analytics.
 * The start of each connection writes its destination (or clears it), so a
 * connection started elsewhere never inherits a stale one.
 */

export type MetaOAuthReturn = 'ad-buying';

const META_OAUTH_RETURN_KEY = 'indii_meta_oauth_return';

/** Permissions Meta needs before indii can read the artist's ad accounts and run campaigns. */
export const META_AD_SCOPES = ['ads_management', 'ads_read'] as const;

/** Called at the start of every Meta connection: records the destination, or clears it. */
export function rememberMetaOAuthReturn(destination: MetaOAuthReturn | null): void {
    if (typeof window === 'undefined') return;
    try {
        if (destination) window.sessionStorage.setItem(META_OAUTH_RETURN_KEY, destination);
        else window.sessionStorage.removeItem(META_OAUTH_RETURN_KEY);
    } catch {
        // Storage can be blocked (private mode). The connection then returns to Analytics.
    }
}

export function readMetaOAuthReturn(): MetaOAuthReturn | null {
    if (typeof window === 'undefined') return null;
    try {
        return window.sessionStorage.getItem(META_OAUTH_RETURN_KEY) === 'ad-buying' ? 'ad-buying' : null;
    } catch {
        return null;
    }
}

export function clearMetaOAuthReturn(): void {
    rememberMetaOAuthReturn(null);
}

/** The app path the Meta callback sends the artist to when it is done. */
export function metaOAuthReturnPath(destination: MetaOAuthReturn | null = readMetaOAuthReturn()): '/marketing' | '/analytics' {
    return destination === 'ad-buying' ? '/marketing' : '/analytics';
}
