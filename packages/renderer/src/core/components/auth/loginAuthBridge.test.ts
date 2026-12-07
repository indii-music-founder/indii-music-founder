import { afterEach, describe, expect, it, vi } from 'vitest';
import { create } from 'zustand';
import type { StoreState } from '@/core/store';
import {
    __resetLoginAuthBridgeForTests,
    loginAuthActions,
    onSignedIn,
    provideLoginAuthStore,
    startStandaloneLogin,
} from '@/core/components/auth/loginAuthBridge';

/** Just the auth part of the app's store, with the slice's real initial values. */
function fakeAppStore(overrides: { loginWithEmail?: () => Promise<void> } = {}) {
    const store = create<Record<string, unknown>>()((set) => ({
        user: null,
        authLoading: true,
        authError: null,
        isSignUpMode: false,
        passwordResetSent: false,
        setSignUpMode: (isSignUpMode: boolean) => set({ isSignUpMode, authError: null, passwordResetSent: false }),
        clearAuthError: () => set({ authError: null }),
        loginWithEmail: overrides.loginWithEmail ?? (async () => {}),
    }));
    provideLoginAuthStore(store as unknown as Parameters<typeof provideLoginAuthStore>[0]);
    return store as unknown as { getState: () => StoreState & Record<string, unknown>; setState: (s: Partial<StoreState>) => void };
}

// The hook is a thin useSyncExternalStore over this snapshot; read it the same way.
async function snapshot() {
    const { useLoginAuthState } = await import('@/core/components/auth/loginAuthBridge');
    const { renderHook } = await import('@testing-library/react');
    return renderHook(() => useLoginAuthState()).result.current;
}

describe('loginAuthBridge', () => {
    afterEach(() => __resetLoginAuthBridgeForTests());

    it('provided by the full app, reads and writes the store as it is', async () => {
        const store = fakeAppStore();
        expect((await snapshot()).authLoading).toBe(true);
        loginAuthActions.setSignUpMode(true);
        expect(store.getState().isSignUpMode).toBe(true);
        loginAuthActions.setAuthError('Passwords do not match.');
        expect((await snapshot()).authError).toBe('Passwords do not match.');
    });

    it('standalone, keeps the form\'s choices until the store arrives, then hands them over', async () => {
        startStandaloneLogin();
        loginAuthActions.setSignUpMode(true);
        loginAuthActions.setAuthError('Date of birth is required to create an account.');
        expect(await snapshot()).toMatchObject({ isSignUpMode: true, authError: 'Date of birth is required to create an account.', authLoading: false });

        const store = fakeAppStore();
        expect(store.getState().isSignUpMode).toBe(true);
        expect(store.getState().authError).toBe('Date of birth is required to create an account.');
        // The store's initial authLoading (true until an auth listener runs) does not disable the form.
        expect((await snapshot()).authLoading).toBe(false);
    });

    it('standalone, starts the Studio only when a sign-in action succeeds', async () => {
        startStandaloneLogin();
        let fail = true;
        fakeAppStore({ loginWithEmail: async () => { if (fail) throw new Error('auth/wrong-password'); } });
        const signedIn = vi.fn();
        onSignedIn(signedIn);

        await expect(loginAuthActions.loginWithEmail('a@b.c', 'x')).rejects.toThrow('auth/wrong-password');
        expect(signedIn).not.toHaveBeenCalled();
        expect((await snapshot()).authLoading).toBe(false);

        fail = false;
        await loginAuthActions.loginWithEmail('a@b.c', 'x');
        expect(signedIn).toHaveBeenCalledTimes(1);
    });

    it('provided by the full app, leaves starting the Studio to the app\'s auth listener', async () => {
        fakeAppStore();
        const signedIn = vi.fn();
        onSignedIn(signedIn);
        await loginAuthActions.loginWithEmail('a@b.c', 'x');
        expect(signedIn).not.toHaveBeenCalled();
    });
});
