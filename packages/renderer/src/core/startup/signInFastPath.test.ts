import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { hasSavedFirebaseSession, isSignInFastPathEligible, type SignInFastPathInput } from '@/core/startup/signInFastPath';

const desktop: SignInFastPathInput = {
    pathname: '/',
    hostname: 'studio.indii.music',
    viewportWidth: 1400,
    userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
    isElectron: false,
    mockedFirebase: false,
    rememberedAccount: false,
};

describe('isSignInFastPathEligible', () => {
    it('draws the form alone for a signed-out desktop visitor on a Studio path', () => {
        expect(isSignInFastPathEligible(desktop)).toBe(true);
        expect(isSignInFastPathEligible({ ...desktop, pathname: '/dashboard' })).toBe(true);
    });

    it('starts the Studio when this browser remembers an account, in the desktop app, or with mocked Firebase', () => {
        expect(isSignInFastPathEligible({ ...desktop, rememberedAccount: true })).toBe(false);
        expect(isSignInFastPathEligible({ ...desktop, isElectron: true })).toBe(false);
        expect(isSignInFastPathEligible({ ...desktop, mockedFirebase: true })).toBe(false);
    });

    it('leaves public pages, the remote control, callbacks and the founder root to the full app', () => {
        for (const pathname of ['/privacy', '/legal/terms', '/tax-form-upload', '/mobile-remote', '/auth/instagram/callback', '/presave/abcdefgh12']) {
            expect(isSignInFastPathEligible({ ...desktop, pathname }), pathname).toBe(false);
        }
        expect(isSignInFastPathEligible({ ...desktop, hostname: 'founder.indii.music' })).toBe(false);
        expect(isSignInFastPathEligible({ ...desktop, hostname: 'founder.indii.music', pathname: '/login' })).toBe(true);
    });

    it('sends phones to the full app (it opens the remote control), except on the sign-in paths', () => {
        const phone = { ...desktop, viewportWidth: 390, userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)' };
        expect(isSignInFastPathEligible(phone)).toBe(false);
        expect(isSignInFastPathEligible({ ...desktop, viewportWidth: 0 })).toBe(false);
        expect(isSignInFastPathEligible({ ...phone, pathname: '/login/' })).toBe(true);
        expect(isSignInFastPathEligible({ ...phone, pathname: '/signup' })).toBe(true);
    });
});

function putIndexedDbRecord(key: string | null): Promise<void> {
    return new Promise((resolve, reject) => {
        const open = indexedDB.open('firebaseLocalStorageDb', 1);
        open.onupgradeneeded = () => open.result.createObjectStore('firebaseLocalStorage', { keyPath: 'fbase_key' });
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
            const db = open.result;
            if (!key) {
                db.close();
                resolve();
                return;
            }
            const tx = db.transaction('firebaseLocalStorage', 'readwrite');
            tx.objectStore('firebaseLocalStorage').put({ fbase_key: key, value: { uid: 'u1' } });
            tx.oncomplete = () => {
                db.close();
                resolve();
            };
            tx.onerror = () => reject(tx.error);
        };
    });
}

function deleteFirebaseDb(): Promise<void> {
    return new Promise((resolve) => {
        const request = indexedDB.deleteDatabase('firebaseLocalStorageDb');
        request.onsuccess = request.onerror = request.onblocked = () => resolve();
    });
}

describe('hasSavedFirebaseSession', () => {
    beforeEach(async () => {
        localStorage.clear();
        sessionStorage.clear();
        await deleteFirebaseDb();
    });
    afterEach(deleteFirebaseDb);

    it('finds no session in a fresh profile, and does not create Firebase\'s database while looking', async () => {
        await expect(hasSavedFirebaseSession()).resolves.toBe(false);
        // Had the check created an empty database, opening at version 1 would not upgrade.
        const upgraded = await new Promise<boolean>((resolve) => {
            const open = indexedDB.open('firebaseLocalStorageDb', 1);
            let upgrade = false;
            open.onupgradeneeded = () => { upgrade = true; };
            open.onsuccess = () => { open.result.close(); resolve(upgrade); };
        });
        expect(upgraded).toBe(true);
    });

    it('finds a user Firebase saved in IndexedDB', async () => {
        await putIndexedDbRecord('firebase:authUser:AIzaKey:[DEFAULT]');
        await expect(hasSavedFirebaseSession()).resolves.toBe(true);
    });

    it('ignores other Firebase records', async () => {
        await putIndexedDbRecord('firebase:persistence:AIzaKey:[DEFAULT]');
        await expect(hasSavedFirebaseSession()).resolves.toBe(false);
    });

    it('finds a user saved in localStorage or sessionStorage', async () => {
        localStorage.setItem('firebase:authUser:AIzaKey:[DEFAULT]', '{}');
        await expect(hasSavedFirebaseSession()).resolves.toBe(true);
        localStorage.clear();
        sessionStorage.setItem('firebase:authUser:AIzaKey:[DEFAULT]', '{}');
        await expect(hasSavedFirebaseSession()).resolves.toBe(true);
    });
});
