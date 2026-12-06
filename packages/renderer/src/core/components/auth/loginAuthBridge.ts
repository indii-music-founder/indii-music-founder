import { useSyncExternalStore } from 'react';
import type { StoreApi, UseBoundStore } from 'zustand';
import type { StoreState } from '@/core/store';

/**
 * What the sign-in form reads from, and asks of, the app's store, without
 * importing the store. The store imports Firebase (Firestore, Storage, Remote
 * Config...) and most of the app's state code; the form must be able to appear
 * before any of that is downloaded (`core/startup/bootSignIn`).
 *
 * Two modes:
 * - Provided: the full app has the store loaded and hands it over
 *   (`provideLoginAuthStore`, from App.tsx). The form reads and writes the store
 *   directly, as it always has.
 * - Standalone: startup drew the form alone. The form keeps its own state until a
 *   button needs the store, which is then loaded (`loadLoginAuthStore`; startup
 *   also preloads it once the form is on screen). An action that resolves has
 *   signed the visitor in, and `onSignedIn` listeners start the Studio.
 */

type AppStore = UseBoundStore<StoreApi<StoreState>>;

export interface LoginAuthSnapshot {
    authLoading: boolean;
    authError: string | null;
    isSignUpMode: boolean;
    passwordResetSent: boolean;
}

let store: AppStore | null = null;
let standalone = false;
let storeLoad: Promise<AppStore> | null = null;
let busy = false;
let local: LoginAuthSnapshot = { authLoading: false, authError: null, isSignUpMode: false, passwordResetSent: false };
let snapshot: LoginAuthSnapshot = local;
let unsubscribeStore: (() => void) | null = null;
const listeners = new Set<() => void>();
const signedInListeners = new Set<() => void>();

function current(): LoginAuthSnapshot {
    if (!store) return { ...local, authLoading: busy || local.authLoading };
    const state = store.getState();
    return {
        // Standalone, nothing has restored a session, so the store's initial
        // authLoading (true until the auth listener runs) means nothing here.
        authLoading: standalone ? busy : state.authLoading,
        authError: state.authError,
        isSignUpMode: state.isSignUpMode,
        passwordResetSent: state.passwordResetSent,
    };
}

function refresh(): void {
    const next = current();
    if (
        next.authLoading !== snapshot.authLoading ||
        next.authError !== snapshot.authError ||
        next.isSignUpMode !== snapshot.isSignUpMode ||
        next.passwordResetSent !== snapshot.passwordResetSent
    ) {
        snapshot = next;
        listeners.forEach((listener) => listener());
    }
}

function attach(next: AppStore): AppStore {
    if (store === next) return next;
    unsubscribeStore?.();
    store = next;
    if (standalone) {
        // Carry over what the form did before the store arrived.
        const state = next.getState();
        if (state.isSignUpMode !== local.isSignUpMode) state.setSignUpMode(local.isSignUpMode);
        if (local.authError !== state.authError) next.setState({ authError: local.authError });
    }
    unsubscribeStore = next.subscribe(refresh);
    refresh();
    return next;
}

/** The full app hands over its loaded store (provided mode). */
export function provideLoginAuthStore(appStore: AppStore): void {
    attach(appStore);
}

/** Startup drew the form alone (standalone mode). */
export function startStandaloneLogin(): void {
    standalone = true;
    refresh();
}

/** Loads the store (and with it Firebase) if nothing has yet. */
export function loadLoginAuthStore(): Promise<AppStore> {
    if (store) return Promise.resolve(store);
    storeLoad ??= import('@/core/store').then(({ useStore }) => attach(useStore));
    return storeLoad;
}

/** Called once, when an action in standalone mode has signed the visitor in. */
export function onSignedIn(listener: () => void): () => void {
    signedInListeners.add(listener);
    return () => signedInListeners.delete(listener);
}

function setLocal(patch: Partial<LoginAuthSnapshot>): void {
    local = { ...local, ...patch };
    refresh();
}

/** Runs a store action that signs the visitor in, signs them up, or sends a reset email. */
async function run<T>(action: (state: StoreState) => Promise<T>, signsIn: boolean): Promise<T> {
    busy = true;
    refresh();
    try {
        const appStore = await loadLoginAuthStore();
        const result = await action(appStore.getState());
        if (signsIn && standalone) signedInListeners.forEach((listener) => listener());
        return result;
    } finally {
        busy = false;
        refresh();
    }
}

export const loginAuthActions = {
    loginWithEmail: (email: string, password: string) => run((s) => s.loginWithEmail(email, password), true),
    signUpWithEmail: (email: string, password: string, acceptance: { accepted: boolean; version: string }) =>
        run((s) => s.signUpWithEmail(email, password, acceptance), true),
    loginAsGuest: () => run((s) => s.loginAsGuest(), true),
    resetPassword: (email: string) => run((s) => s.resetPassword(email), false),
    setSignUpMode: (isSignUpMode: boolean) => {
        if (store) store.getState().setSignUpMode(isSignUpMode);
        else setLocal({ isSignUpMode });
    },
    clearAuthError: () => {
        if (store) store.getState().clearAuthError();
        else setLocal({ authError: null });
    },
    setAuthError: (authError: string) => {
        if (store) store.setState({ authError });
        else setLocal({ authError });
    },
};

function subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

function getSnapshot(): LoginAuthSnapshot {
    return snapshot;
}

/** The sign-in form's view of the auth state, in either mode. */
export function useLoginAuthState(): LoginAuthSnapshot {
    return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function __resetLoginAuthBridgeForTests(): void {
    unsubscribeStore?.();
    unsubscribeStore = null;
    store = null;
    standalone = false;
    storeLoad = null;
    busy = false;
    local = { authLoading: false, authError: null, isSignUpMode: false, passwordResetSent: false };
    snapshot = local;
    listeners.clear();
    signedInListeners.clear();
}
