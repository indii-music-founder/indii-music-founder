import { hasRememberedAccount } from '@/services/auth/lastAccountKey';

/**
 * Decides, before any of the Studio's code is downloaded, whether this visit
 * will only see the sign-in form. A signed-out visitor used to download every
 * part of the Studio's startup (Firebase with Firestore, Storage and Remote
 * Config, the store, the animation and UI libraries, translations: 2,042 KB)
 * before the form appeared. When this module says yes, startup draws the form
 * alone and loads the Studio after it is on screen.
 *
 * It says yes only where the full app would show the sign-in form anyway, and
 * no whenever it cannot tell: a saved session, a remembered account, a phone
 * (which gets the remote control), a public page, the desktop app, or the
 * test harness's mocked Firebase.
 */

/** Paths that always open the sign-in form for a signed-out visitor, on every device. */
const SIGN_IN_PATHS = new Set(['/login', '/signin', '/signup', '/register']);

/** Paths a signed-out visitor sees without signing in, or that leave the Studio. */
const NOT_STUDIO_PATHS = new Set([
    '/privacy',
    '/legal/privacy',
    '/terms',
    '/legal/terms',
    '/tax-form-upload',
    '/mobile-remote',
]);

/** Widest viewport the app treats as a phone (`BREAKPOINTS.PHONE_LG_MAX` in useMobile). */
const PHONE_MAX_WIDTH = 767;
const PHONE_USER_AGENT = /iPhone|iPod|Android.*Mobile|BlackBerry|IEMobile|Opera Mini/i;

export interface SignInFastPathInput {
    pathname: string;
    hostname: string;
    viewportWidth: number;
    userAgent: string;
    isElectron: boolean;
    mockedFirebase: boolean;
    rememberedAccount: boolean;
}

/** True when the full app, with nobody signed in, would show this visitor the sign-in form. */
export function isSignInFastPathEligible(input: SignInFastPathInput): boolean {
    if (input.isElectron || input.mockedFirebase || input.rememberedAccount) return false;
    const path = input.pathname.replace(/\/+$/, '') || '/';
    if (SIGN_IN_PATHS.has(path)) return true;
    if (NOT_STUDIO_PATHS.has(path)) return false;
    if (/^\/auth\/[^/]+\/callback$/.test(path) || /^\/presave\//.test(path)) return false;
    // founder.indii.music's root redirects to the marketing site.
    if (path === '/' && input.hostname === 'founder.indii.music') return false;
    // Phones are sent to the remote control. A 0-wide viewport has not been laid out yet.
    if (input.viewportWidth <= PHONE_MAX_WIDTH || PHONE_USER_AGENT.test(input.userAgent)) return false;
    return true;
}

const FIREBASE_AUTH_KEY_PREFIX = 'firebase:authUser:';
const FIREBASE_DB_NAME = 'firebaseLocalStorageDb';
const FIREBASE_DB_STORE = 'firebaseLocalStorage';

function storageHoldsFirebaseUser(storage: Storage): boolean {
    for (let i = 0; i < storage.length; i++) {
        if (storage.key(i)?.startsWith(FIREBASE_AUTH_KEY_PREFIX)) return true;
    }
    return false;
}

/**
 * True when Firebase Auth has a signed-in user saved in this browser profile, in any
 * of the three places the app lets it keep one (IndexedDB, localStorage,
 * sessionStorage). Resolves true when it cannot tell, so a signed-in artist is never
 * shown the sign-in form.
 */
export function hasSavedFirebaseSession(timeoutMs = 400): Promise<boolean> {
    try {
        if (storageHoldsFirebaseUser(localStorage) || storageHoldsFirebaseUser(sessionStorage)) {
            return Promise.resolve(true);
        }
    } catch {
        return Promise.resolve(true);
    }
    if (typeof indexedDB === 'undefined') return Promise.resolve(false);

    return new Promise<boolean>((resolve) => {
        let settled = false;
        const finish = (value: boolean) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
        };
        const timer = setTimeout(() => finish(true), timeoutMs);
        let request: IDBOpenDBRequest;
        try {
            request = indexedDB.open(FIREBASE_DB_NAME);
        } catch {
            finish(true);
            return;
        }
        // No database yet: nobody has signed in here. Abort, so this check does not
        // create an empty database that Firebase would then find without its store.
        request.onupgradeneeded = () => {
            request.transaction?.abort();
            finish(false);
        };
        // After the abort above this fires too; finish() ignores it once settled.
        request.onerror = () => finish(true);
        request.onblocked = () => finish(true);
        request.onsuccess = () => {
            const db = request.result;
            try {
                if (!db.objectStoreNames.contains(FIREBASE_DB_STORE)) {
                    db.close();
                    finish(false);
                    return;
                }
                const keys = db.transaction(FIREBASE_DB_STORE, 'readonly').objectStore(FIREBASE_DB_STORE).getAllKeys();
                keys.onsuccess = () => {
                    db.close();
                    finish(keys.result.some((key) => String(key).startsWith(FIREBASE_AUTH_KEY_PREFIX)));
                };
                keys.onerror = () => {
                    db.close();
                    finish(true);
                };
            } catch {
                db.close();
                finish(true);
            }
        };
    });
}

/**
 * True when startup should draw the sign-in form alone. Synchronous checks first, so
 * a returning artist (remembered account) decides at once with no storage read.
 */
export async function shouldStartOnSignInForm(mockedFirebase: () => boolean): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const eligible = isSignInFastPathEligible({
        pathname: window.location.pathname,
        hostname: window.location.hostname,
        viewportWidth: window.innerWidth,
        userAgent: navigator.userAgent,
        isElectron: !!(window as Window & { electronAPI?: unknown }).electronAPI,
        mockedFirebase: mockedFirebase(),
        rememberedAccount: hasRememberedAccount(),
    });
    if (!eligible) return false;
    return !(await hasSavedFirebaseSession());
}
