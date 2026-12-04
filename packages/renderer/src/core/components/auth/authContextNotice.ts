/**
 * Why the sign-in form is showing, when the person arrived on a page that
 * needs an account (BOS plan §6.1). A collaborator following a split sheet
 * signing link, or coming back from Stripe, otherwise sees a bare login form.
 * The page itself (and its `#t=` code) stays in the address bar, so it opens
 * once the person is signed in.
 */
export function authContextNotice(pathname: string, hash: string): string | null {
    if (pathname === '/sign' && hash.startsWith('#t=')) {
        return 'You were sent a split sheet to sign. Sign in, or create an account, to read and sign it.';
    }
    if (pathname === '/collaborations') {
        return 'Sign in to see the split sheets you signed and your payouts.';
    }
    return null;
}
