import { STUDIO_TERMS_VERSION } from '@/services/legal/termsAcceptance';

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createStore, type StoreApi } from 'zustand';
import { createAuthSlice, AuthSlice } from '@/core/store/slices/authSlice';
import type { UserCredential } from 'firebase/auth';
import { signInWithPopup, signOut, onAuthStateChanged, signInWithEmailAndPassword, createUserWithEmailAndPassword, sendPasswordResetEmail, sendEmailVerification, signInWithCredential } from 'firebase/auth';
import { setDoc } from 'firebase/firestore';

// Mock Firebase Auth
vi.mock('firebase/auth', () => ({
    getAuth: vi.fn(),
    GoogleAuthProvider: Object.assign(vi.fn(), { credential: vi.fn(() => ({ providerId: 'google.com' })) }),
    signInWithPopup: vi.fn(),
    signOut: vi.fn(),
    onAuthStateChanged: vi.fn(),
    signInWithEmailAndPassword: vi.fn(),
    createUserWithEmailAndPassword: vi.fn(),
    signInAnonymously: vi.fn(),
    sendPasswordResetEmail: vi.fn(),
    sendEmailVerification: vi.fn(),
    signInWithCredential: vi.fn(),
    browserPopupRedirectResolver: { resolver: 'popup' },
}));

vi.mock('@/services/firebase', () => ({
    auth: {
        app: {
            options: {
                apiKey: 'AIzaSy_test_key_for_vitest_unit_tests_1'
            }
        },
        // Mutable currentUser for debounce tests — starts null
        currentUser: null as unknown,
        signInAnonymously: vi.fn(),
    },
    db: {},
    storage: {},
    functions: { region: vi.fn(() => ({ httpsCallable: vi.fn() })) },
    functionsWest1: { region: vi.fn(() => ({ httpsCallable: vi.fn() })) },
    remoteConfig: { defaultConfig: {}, fetchAndActivate: vi.fn(() => Promise.resolve()), getValue: vi.fn(() => ({ asString: () => '', asBoolean: () => false, asNumber: () => 0 })) },
    getFirebaseAI: vi.fn(() => ({})),
    appCheck: { getToken: vi.fn(() => Promise.resolve({ token: 'mock-token' })) },
    messaging: { getToken: vi.fn() }
}));

// Mock Firestore (though mostly integration level, we test basic call)
vi.mock('firebase/firestore', () => ({
    doc: vi.fn(() => ({ path: "users/test-user" })),
    getDoc: vi.fn().mockResolvedValue({ exists: () => false }),
    setDoc: vi.fn(),
    serverTimestamp: vi.fn(() => "server-timestamp")
}));

describe('AuthSlice', () => {
    let useStore: StoreApi<AuthSlice>;

    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
        useStore = createStore<AuthSlice>((...a) => createAuthSlice(...a));
    });

    afterEach(() => {
        vi.useRealTimers();
        if (typeof window !== 'undefined') {
            delete (window as unknown as Record<string, boolean>).FIREBASE_E2E_MOCK;
            delete (window as unknown as Record<string, unknown>).electronAPI;
            localStorage.removeItem('indii_founder_preview_pending');
        }
    });

    // ============================================================================
    // Initial State
    // ============================================================================
    describe('initial state', () => {
        it('should be loading with no user', () => {
            const state = useStore.getState();
            expect(state.user).toBeNull();
            expect(state.authLoading).toBe(true);
            expect(state.authError).toBeNull();
            expect(state.passwordResetSent).toBe(false);
            expect(state.isSignUpMode).toBe(false);
        });
    });

    // ============================================================================
    // loginWithGoogle
    // ============================================================================
    describe('loginWithGoogle', () => {
        it('should call Firebase signInWithPopup', async () => {
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            // The popup helper is passed per call, not at auth start-up (ISSUE-1837).
            expect(signInWithPopup).toHaveBeenCalledWith(expect.anything(), expect.anything(), { resolver: 'popup' });
            expect(useStore.getState().authLoading).toBe(true); // Still loading until listener fires
        });

        it('should handle generic errors with message', async () => {
            const error = Object.assign(new Error('Something broke'), { code: 'auth/internal-error' });
            vi.mocked(signInWithPopup).mockRejectedValueOnce(error);
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            expect(useStore.getState().authError).toBe('Something broke');
            expect(useStore.getState().authLoading).toBe(false);
        });

        it('should suppress popup-closed errors (not a real error)', async () => {
            const error = Object.assign(new Error('popup closed'), { code: 'auth/popup-closed-by-user' });
            vi.mocked(signInWithPopup).mockRejectedValueOnce(error);
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            // Error should NOT be set (popup dismissed is not an error)
            expect(useStore.getState().authError).toBeNull();
            expect(useStore.getState().authLoading).toBe(false);
        });

        it('should suppress cancelled-popup-request errors', async () => {
            const error = Object.assign(new Error('cancelled'), { code: 'auth/cancelled-popup-request' });
            vi.mocked(signInWithPopup).mockRejectedValueOnce(error);
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            expect(useStore.getState().authError).toBeNull();
            expect(useStore.getState().authLoading).toBe(false);
        });

        it('should show user-friendly message for config errors', async () => {
            const error = Object.assign(new Error('invalid api key'), { code: 'auth/invalid-api-key' });
            vi.mocked(signInWithPopup).mockRejectedValueOnce(error);
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            expect(useStore.getState().authError).toBe('Authentication service unavailable. Please try again later.');
        });

        it('should normalize referer errors that embed the blocked localhost origin', async () => {
            const error = Object.assign(new Error('raw Firebase referer error'), {
                code: 'auth/requests-from-referer-http://localhost:4243-are-blocked'
            });
            vi.mocked(signInWithPopup).mockRejectedValueOnce(error);
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            expect(useStore.getState().authError).toBe(
                'Authentication service not configured for this domain. Please contact support.'
            );
        });

        it('should show user-friendly message for too-many-requests', async () => {
            const error = Object.assign(new Error('too many'), { code: 'auth/too-many-requests' });
            vi.mocked(signInWithPopup).mockRejectedValueOnce(error);
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            expect(useStore.getState().authError).toBe('Too many sign-in attempts. Please wait a few minutes and try again.');
        });

        it('should show user-friendly message for network failures', async () => {
            const error = Object.assign(new Error('network'), { code: 'auth/network-request-failed' });
            vi.mocked(signInWithPopup).mockRejectedValueOnce(error);
            const { loginWithGoogle } = useStore.getState();

            await loginWithGoogle();

            expect(useStore.getState().authError).toBe('Network error. Check your internet connection and try again.');
        });
    });

    // ============================================================================
    // loginWithEmail
    // ============================================================================
    describe('loginWithEmail', () => {
        it('should call Firebase signInWithEmailAndPassword', async () => {
            vi.mocked(signInWithEmailAndPassword).mockResolvedValueOnce({} as unknown as UserCredential);
            const { loginWithEmail } = useStore.getState();

            await loginWithEmail('test@example.com', 'password123');

            expect(signInWithEmailAndPassword).toHaveBeenCalledWith(expect.anything(), 'test@example.com', 'password123');
        });

        it('should show user-friendly message for wrong password', async () => {
            const error = Object.assign(new Error('wrong password'), { code: 'auth/wrong-password' });
            vi.mocked(signInWithEmailAndPassword).mockRejectedValueOnce(error);
            const { loginWithEmail } = useStore.getState();

            await expect(loginWithEmail('test@example.com', 'wrong')).rejects.toThrow();

            expect(useStore.getState().authError).toBe('Incorrect email or password. Please try again.');
            expect(useStore.getState().authLoading).toBe(false);
        });

        it('should show user-friendly message for invalid-credential', async () => {
            const error = Object.assign(new Error('invalid'), { code: 'auth/invalid-credential' });
            vi.mocked(signInWithEmailAndPassword).mockRejectedValueOnce(error);
            const { loginWithEmail } = useStore.getState();

            await expect(loginWithEmail('test@example.com', 'wrong')).rejects.toThrow();

            expect(useStore.getState().authError).toBe('Incorrect email or password. Please try again.');
        });

        it('should show user-friendly message for disabled account', async () => {
            const error = Object.assign(new Error('disabled'), { code: 'auth/user-disabled' });
            vi.mocked(signInWithEmailAndPassword).mockRejectedValueOnce(error);
            const { loginWithEmail } = useStore.getState();

            await expect(loginWithEmail('test@example.com', 'password')).rejects.toThrow();

            expect(useStore.getState().authError).toBe('This account has been disabled. Contact support for help.');
        });
    });

    // ============================================================================
    // signUpWithEmail
    // ============================================================================
    describe('signUpWithEmail', () => {
        it('requires explicit acceptance of the current terms before calling Firebase', async () => {
            await expect(useStore.getState().signUpWithEmail('new@example.com', 'password123')).rejects.toThrow('Terms of Service');
            await expect(useStore.getState().signUpWithEmail('new@example.com', 'password123', { version: 'old', accepted: true })).rejects.toThrow('Terms of Service');
            expect(createUserWithEmailAndPassword).not.toHaveBeenCalled();
            expect(setDoc).not.toHaveBeenCalled();
        });
        it('records which document the person explicitly accepted', async () => {
            vi.mocked(createUserWithEmailAndPassword).mockResolvedValueOnce({ user: { uid: 'new-artist', email: 'new@example.com' } } as UserCredential);
            await useStore.getState().signUpWithEmail('new@example.com', 'password123', { version: STUDIO_TERMS_VERSION, accepted: true });
            expect(setDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
                uid: 'new-artist', termsAcceptance: expect.objectContaining({ version: STUDIO_TERMS_VERSION, documentPath: '/terms', method: 'signup_checkbox' }),
            }), { merge: true });
        });
        it('sends the verification email as soon as the account exists, and a failure never fails sign-up', async () => {
            const user = { uid: 'new-artist', email: 'new@example.com' };
            vi.mocked(createUserWithEmailAndPassword).mockResolvedValueOnce({ user } as UserCredential);
            vi.mocked(sendEmailVerification).mockRejectedValueOnce(Object.assign(new Error('quota'), { code: 'auth/too-many-requests' }));

            await expect(useStore.getState().signUpWithEmail('new@example.com', 'password123', { version: STUDIO_TERMS_VERSION, accepted: true })).resolves.toBeUndefined();

            expect(sendEmailVerification).toHaveBeenCalledWith(user);
            expect(useStore.getState().authError).toBeNull();
        });
        it('should call Firebase createUserWithEmailAndPassword', async () => {
            vi.mocked(createUserWithEmailAndPassword).mockResolvedValueOnce({} as unknown as UserCredential);
            const { signUpWithEmail } = useStore.getState();

            await signUpWithEmail('new@example.com', 'password123', { version: STUDIO_TERMS_VERSION, accepted: true });

            expect(createUserWithEmailAndPassword).toHaveBeenCalledWith(expect.anything(), 'new@example.com', 'password123');
        });

        it('should show user-friendly message for email-already-in-use', async () => {
            const error = Object.assign(new Error('exists'), { code: 'auth/email-already-in-use' });
            vi.mocked(createUserWithEmailAndPassword).mockRejectedValueOnce(error);
            const { signUpWithEmail } = useStore.getState();

            await expect(signUpWithEmail('existing@example.com', 'password123', { version: STUDIO_TERMS_VERSION, accepted: true })).rejects.toThrow();

            expect(useStore.getState().authError).toBe('An account with this email already exists. Try signing in instead.');
        });

        it('should show user-friendly message for weak-password', async () => {
            const error = Object.assign(new Error('weak'), { code: 'auth/weak-password' });
            vi.mocked(createUserWithEmailAndPassword).mockRejectedValueOnce(error);
            const { signUpWithEmail } = useStore.getState();

            await expect(signUpWithEmail('new@example.com', '123', { version: STUDIO_TERMS_VERSION, accepted: true })).rejects.toThrow();

            expect(useStore.getState().authError).toBe('Password must be at least 6 characters.');
        });
    });

    // ============================================================================
    // loginAsGuest
    // ============================================================================
    describe('loginAsGuest', () => {
        it('should fail closed outside Firebase E2E mock mode', async () => {
            const { auth } = await import('@/services/firebase');
            const { loginAsGuest } = useStore.getState();

            await expect(loginAsGuest()).rejects.toThrow('Guest login is disabled');

            expect((auth as unknown as { signInAnonymously: ReturnType<typeof vi.fn> }).signInAnonymously).not.toHaveBeenCalled();
            expect(useStore.getState().authError).toBe('Guest login is disabled. Sign in or create an account to continue.');
        });

        it('should call mock anonymous auth only in Firebase E2E mock mode', async () => {
            const { auth } = await import('@/services/firebase');
            (window as unknown as Record<string, boolean>).FIREBASE_E2E_MOCK = true;
            vi.mocked((auth as unknown as { signInAnonymously: () => Promise<UserCredential> }).signInAnonymously)
                .mockResolvedValueOnce({} as unknown as UserCredential);

            const { loginAsGuest } = useStore.getState();

            await loginAsGuest();

            expect((auth as unknown as { signInAnonymously: ReturnType<typeof vi.fn> }).signInAnonymously).toHaveBeenCalled();
        });

        it('should map mock anonymous auth errors in Firebase E2E mock mode', async () => {
            const { auth } = await import('@/services/firebase');
            (window as unknown as Record<string, boolean>).FIREBASE_E2E_MOCK = true;
            const error = Object.assign(new Error('restricted'), { code: 'auth/admin-restricted-operation' });
            vi.mocked((auth as unknown as { signInAnonymously: () => Promise<UserCredential> }).signInAnonymously)
                .mockRejectedValueOnce(error);
            const { loginAsGuest } = useStore.getState();

            await expect(loginAsGuest()).rejects.toThrow('restricted');

            expect(useStore.getState().user).toBeNull();
            expect(useStore.getState().authError).toBe('This sign-in method is not enabled. Contact administrator.');
        });

        it('should use centralised error mapper for other errors', async () => {
            const { auth } = await import('@/services/firebase');
            (window as unknown as Record<string, boolean>).FIREBASE_E2E_MOCK = true;
            const error = Object.assign(new Error('rate limited'), { code: 'auth/too-many-requests' });
            vi.mocked((auth as unknown as { signInAnonymously: () => Promise<UserCredential> }).signInAnonymously)
                .mockRejectedValueOnce(error);
            const { loginAsGuest } = useStore.getState();

            await expect(loginAsGuest()).rejects.toThrow('rate limited');

            expect(useStore.getState().authError).toBe('Too many sign-in attempts. Please wait a few minutes and try again.');
        });
    });

    // ============================================================================
    // resetPassword
    // ============================================================================
    describe('resetPassword', () => {
        it('should call Firebase sendPasswordResetEmail and set passwordResetSent', async () => {
            vi.mocked(sendPasswordResetEmail).mockResolvedValueOnce(undefined);
            const { resetPassword } = useStore.getState();

            await resetPassword('user@example.com');

            expect(sendPasswordResetEmail).toHaveBeenCalledWith(expect.anything(), 'user@example.com');
            expect(useStore.getState().passwordResetSent).toBe(true);
            expect(useStore.getState().authLoading).toBe(false);
            expect(useStore.getState().authError).toBeNull();
        });

        it('should NOT reveal account non-existence (anti-enumeration)', async () => {
            const error = Object.assign(new Error('not found'), { code: 'auth/user-not-found' });
            vi.mocked(sendPasswordResetEmail).mockRejectedValueOnce(error);
            const { resetPassword } = useStore.getState();

            await resetPassword('nonexistent@example.com');

            // Should still show "success" to prevent email enumeration attacks
            expect(useStore.getState().passwordResetSent).toBe(true);
            expect(useStore.getState().authError).toBeNull();
        });

        it('should show error for invalid email', async () => {
            const error = Object.assign(new Error('invalid'), { code: 'auth/invalid-email' });
            vi.mocked(sendPasswordResetEmail).mockRejectedValueOnce(error);
            const { resetPassword } = useStore.getState();

            await resetPassword('not-an-email');

            expect(useStore.getState().passwordResetSent).toBe(false);
            expect(useStore.getState().authError).toBe('Please enter a valid email address.');
        });

        it('should show error for too-many-requests', async () => {
            const error = Object.assign(new Error('too many'), { code: 'auth/too-many-requests' });
            vi.mocked(sendPasswordResetEmail).mockRejectedValueOnce(error);
            const { resetPassword } = useStore.getState();

            await resetPassword('user@example.com');

            expect(useStore.getState().passwordResetSent).toBe(false);
            expect(useStore.getState().authError).toContain('Too many requests');
        });
    });

    // ============================================================================
    // clearAuthError
    // ============================================================================
    describe('clearAuthError', () => {
        it('should clear authError', () => {
            useStore.setState({ authError: 'Some error' });
            const { clearAuthError } = useStore.getState();

            clearAuthError();

            expect(useStore.getState().authError).toBeNull();
        });
    });

    // ============================================================================
    // setSignUpMode
    // ============================================================================
    describe('setSignUpMode', () => {
        it('should clear authError and passwordResetSent when switching modes', () => {
            useStore.setState({ authError: 'Some error', passwordResetSent: true });
            const { setSignUpMode } = useStore.getState();

            setSignUpMode(true);

            expect(useStore.getState().isSignUpMode).toBe(true);
            expect(useStore.getState().authError).toBeNull();
            expect(useStore.getState().passwordResetSent).toBe(false);
        });
    });

    // ============================================================================
    // logout
    // ============================================================================
    describe('logout', () => {
        it('should call Firebase signOut and clear state', async () => {
            const { logout } = useStore.getState();

            await logout();

            expect(signOut).toHaveBeenCalled();
            expect(useStore.getState().user).toBeNull();
            expect(useStore.getState().passwordResetSent).toBe(false);
        });
    });

    // ============================================================================
    // initializeAuthListener
    // ============================================================================
    describe('initializeAuthListener', () => {
        it('should set user on state change', async () => {
            // Get reference to the mocked auth so we can mutate currentUser
            const { auth } = await import('@/services/firebase');

            const { initializeAuthListener } = useStore.getState();

            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });

            initializeAuthListener();

            // Simulate User Login
            const mockUser = { uid: '123', email: 'test@example.com' };
            (auth as unknown as Record<string, unknown>).currentUser = mockUser;
            authCallback(mockUser);

            // Fast-forward debounce
            vi.advanceTimersByTime(500);

            expect(useStore.getState().user).toEqual(mockUser);
            expect(useStore.getState().authLoading).toBe(false);

            // Simulate Logout — with BUG-002 fix, null transitions are debounced by 500ms
            // to prevent spurious logouts during Firebase token refresh cycles.
            (auth as unknown as Record<string, unknown>).currentUser = null;
            authCallback(null);

            // User should NOT be null yet — debounce is in progress
            expect(useStore.getState().user).toEqual(mockUser);

            // Advance past the 500ms debounce window
            vi.advanceTimersByTime(500);

            // Now the logout should have taken effect
            expect(useStore.getState().user).toBeNull();
        });

        it('refreshes the token before signing in an account whose address was just verified', async () => {
            const { auth } = await import('@/services/firebase');
            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });
            useStore.getState().initializeAuthListener();

            // Firebase reloads the account at start-up (verified) but the cached token still says unverified.
            let signedInAtRefresh: unknown = 'not refreshed';
            const verifiedUser = {
                uid: 'verified-uid',
                email: 'artist@example.com',
                emailVerified: true,
                getIdTokenResult: vi.fn().mockResolvedValue({ claims: { email_verified: false } }),
                getIdToken: vi.fn(async () => {
                    signedInAtRefresh = useStore.getState().user;
                    return 'fresh';
                }),
            };
            (auth as unknown as Record<string, unknown>).currentUser = verifiedUser;
            authCallback(verifiedUser);
            await vi.advanceTimersByTimeAsync(500);

            expect(verifiedUser.getIdToken).toHaveBeenCalledWith(true);
            // Refreshed before the app saw the user, so its first server call carries the verified claim.
            expect(signedInAtRefresh).toBeNull();
            expect(useStore.getState().user).toBe(verifiedUser);
            (auth as unknown as Record<string, unknown>).currentUser = null;
        });

        it('leaves the E2E mock user\'s token alone', async () => {
            const { auth } = await import('@/services/firebase');
            (window as unknown as Record<string, boolean>).FIREBASE_E2E_MOCK = true;
            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });
            useStore.getState().initializeAuthListener();

            const mockUser = {
                uid: 'test-agent-123',
                email: 'test@indii.com',
                emailVerified: true,
                getIdTokenResult: vi.fn().mockResolvedValue({ claims: {} }),
                getIdToken: vi.fn().mockResolvedValue('mock-id-token'),
            };
            (auth as unknown as Record<string, unknown>).currentUser = mockUser;
            authCallback(mockUser);
            await vi.advanceTimersByTimeAsync(500);

            expect(mockUser.getIdTokenResult).not.toHaveBeenCalled();
            expect(mockUser.getIdToken).not.toHaveBeenCalled();
            expect(useStore.getState().user).toBe(mockUser);
            (auth as unknown as Record<string, unknown>).currentUser = null;
        });

        it('ignores a transient null that arrives while the login debounce is pending', async () => {
            // Regression: a token-refresh null blip landing inside the 500ms
            // login debounce used to fall through to the steady-state branch,
            // cancelling the pending login and stranding the app logged-out
            // while Firebase is still signed in.
            const { auth } = await import('@/services/firebase');
            const { initializeAuthListener } = useStore.getState();

            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });

            initializeAuthListener();
            // Signed out at start-up; the sign-in below is a later transition, so it is debounced.
            authCallback(null);

            const mockUser = { uid: 'blip-user', email: 'blip@example.com' };
            (auth as unknown as Record<string, unknown>).currentUser = mockUser;
            authCallback(mockUser);

            // Login debounce is in flight; the signed-out first screen is still showing.
            expect(useStore.getState().user).toBeNull();

            // Null blip right after the login event (token refresh cycle).
            (auth as unknown as Record<string, unknown>).currentUser = mockUser;
            authCallback(null);

            // The pending login debounce must NOT have been cancelled.
            expect(useStore.getState().user).toBeNull();

            // The login debounce resolves against the still-signed-in user.
            vi.advanceTimersByTime(500);

            expect(useStore.getState().user).toEqual(mockUser);
            expect(useStore.getState().authLoading).toBe(false);
        });

        it('applies the session restored at start-up at once, without the sign-in debounce (ISSUE-1788)', async () => {
            const { auth } = await import('@/services/firebase');
            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });
            useStore.getState().initializeAuthListener();

            const restored = { uid: 'returning-artist', email: 'artist@example.com' };
            (auth as unknown as Record<string, unknown>).currentUser = restored;
            authCallback(restored);

            // No timer advanced: the app can render the signed-in screen straight away.
            expect(useStore.getState().user).toEqual(restored);
            expect(useStore.getState().authLoading).toBe(false);

            // A token-refresh null blip afterwards still goes through the logout debounce.
            authCallback(null);
            vi.advanceTimersByTime(500);
            expect(useStore.getState().user).toEqual(restored);
            (auth as unknown as Record<string, unknown>).currentUser = null;
        });

        it('lets a sign-out reported during the restored session\'s token refresh win', async () => {
            const { auth } = await import('@/services/firebase');
            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });
            useStore.getState().initializeAuthListener();

            let finishRefresh: (value: { claims: Record<string, unknown> }) => void = () => { };
            const verifiedUser = {
                uid: 'verified-uid',
                email: 'artist@example.com',
                emailVerified: true,
                getIdTokenResult: vi.fn(() => new Promise<{ claims: Record<string, unknown> }>(resolve => { finishRefresh = resolve; })),
                getIdToken: vi.fn().mockResolvedValue('fresh'),
            };
            (auth as unknown as Record<string, unknown>).currentUser = verifiedUser;
            authCallback(verifiedUser);

            // Signed out while the token check is still running.
            (auth as unknown as Record<string, unknown>).currentUser = null;
            authCallback(null);
            finishRefresh({ claims: { email_verified: true } });
            await vi.advanceTimersByTimeAsync(0);

            expect(useStore.getState().user).toBeNull();
            expect(useStore.getState().authLoading).toBe(false);
        });

        it('should preserve founder source from electron handoff tokens', async () => {
            let userUpdateCallback: ((tokens: { idToken: string; accessToken?: string | null; source?: string }) => Promise<void> | void) | null = null;
            const onUserUpdate = vi.fn((cb) => {
                userUpdateCallback = cb;
                return () => {};
            });
            const onError = vi.fn();
            Object.defineProperty(window, 'electronAPI', {
                value: { auth: { onUserUpdate, onError } },
                configurable: true,
            });

            vi.mocked(signInWithCredential).mockResolvedValueOnce({} as never);

            const { initializeAuthListener } = useStore.getState();
            initializeAuthListener();

            expect(onUserUpdate).toHaveBeenCalled();
            await userUpdateCallback?.({ idToken: 'id-token', accessToken: 'access-token', source: 'founder' });

            expect(localStorage.getItem('indii_founder_preview_pending')).toBe('true');
            expect(signInWithCredential).toHaveBeenCalled();
        });

        it('should not sync anonymous users to Firestore', async () => {
            const { auth } = await import('@/services/firebase');
            const { initializeAuthListener } = useStore.getState();

            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });

            initializeAuthListener();

            const anonymousUser = { uid: 'anon-user', email: null, isAnonymous: true };
            (auth as unknown as Record<string, unknown>).currentUser = anonymousUser;
            authCallback(anonymousUser);

            vi.advanceTimersByTime(500);

            expect(useStore.getState().user).toEqual(anonymousUser);
            expect(setDoc).not.toHaveBeenCalled();
        });

        it('should return early with authLoading=false when API key is fake', async () => {
            const { auth } = await import('@/services/firebase');
            Object.assign(auth.app.options, { apiKey: 'AIzaSy_FAKE_KEY_FOR_DEV_BYPASS_00000000' });

            const { initializeAuthListener } = useStore.getState();
            const unsubscribe = initializeAuthListener();

            expect(useStore.getState().authLoading).toBe(false);
            expect(onAuthStateChanged).not.toHaveBeenCalled();
            unsubscribe();

            // Restore
            Object.assign(auth.app.options, { apiKey: 'AIzaSy_test_key_for_vitest_unit_tests_1' });
        });

        it('should timeout after 10s if onAuthStateChanged never fires', async () => {
            vi.mocked(onAuthStateChanged).mockImplementation(() => {
                // Never call the callback — simulating a hung SDK
                return () => { };
            });

            const { initializeAuthListener } = useStore.getState();
            initializeAuthListener();

            // Initially still loading
            expect(useStore.getState().authLoading).toBe(true);

            // Advance past the 10s timeout
            vi.advanceTimersByTime(10_000);

            expect(useStore.getState().authLoading).toBe(false);
            expect(useStore.getState().authError).toContain('timed out');
        });

        it('should clear timeout error when onAuthStateChanged eventually resolves after timeout', async () => {
            const { auth } = await import('@/services/firebase');
            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });

            const { initializeAuthListener } = useStore.getState();
            initializeAuthListener();

            // Advance past 10s timeout
            vi.advanceTimersByTime(10_000);
            expect(useStore.getState().authLoading).toBe(false);
            expect(useStore.getState().authError).toContain('timed out');

            // Now onAuthStateChanged fires with null (ready on login screen)
            authCallback(null);
            expect(useStore.getState().authError).toBeNull();
        });

        it('should cancel debounce if valid user arrives during debounce window', async () => {
            const { auth } = await import('@/services/firebase');

            let authCallback: (user: unknown) => void = () => { };
            vi.mocked(onAuthStateChanged).mockImplementation((_auth, cb) => {
                authCallback = cb as (user: unknown) => void;
                return () => { };
            });

            const { initializeAuthListener } = useStore.getState();
            initializeAuthListener();

            // Login
            const mockUser = { uid: '123', email: 'test@example.com' };
            (auth as unknown as Record<string, unknown>).currentUser = mockUser;
            authCallback(mockUser);
            vi.advanceTimersByTime(500);
            expect(useStore.getState().user).toEqual(mockUser);

            // Trigger null (token refresh)
            (auth as unknown as Record<string, unknown>).currentUser = null;
            authCallback(null);

            // User still present (debounce active)
            expect(useStore.getState().user).toEqual(mockUser);

            // Token refresh resolves — user comes back before debounce expires
            const refreshedUser = { uid: '123', email: 'test@example.com', refreshed: true };
            (auth as unknown as Record<string, unknown>).currentUser = refreshedUser;
            authCallback(refreshedUser);

            // User should be the refreshed user immediately
            expect(useStore.getState().user).toEqual(refreshedUser);

            // Advance past debounce — should NOT cause logout
            vi.advanceTimersByTime(1000);
            expect(useStore.getState().user).toEqual(refreshedUser);
        });
    });
});
