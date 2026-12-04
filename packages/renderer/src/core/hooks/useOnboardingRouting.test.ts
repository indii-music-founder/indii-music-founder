import { describe, it, expect, beforeEach, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';

// The global test setup replaces the root store with a static object; this hook
// reacts to store changes, so it gets a small real Zustand store instead.
vi.mock('@/core/store', async () => {
    const { create } = await import('zustand');
    interface TestState {
        user: { uid: string; isAnonymous: boolean } | null;
        authLoading: boolean;
        currentModule: string;
        userProfile: { id: string };
        isNewProfile: boolean;
        setModule: (module: string) => Promise<void>;
    }
    const useStore = create<TestState>((set) => ({
        user: null,
        authLoading: true,
        currentModule: 'dashboard',
        userProfile: { id: 'pending' },
        isNewProfile: false,
        setModule: async (module) => set({ currentModule: module }),
    }));
    return { useStore };
});

import { useStore } from '@/core/store';
import { useModuleDeepLink, useOnboardingRedirect } from '@/core/hooks/useOnboardingRouting';

type Writable = { setState: (partial: Record<string, unknown>) => void; getState: () => Record<string, unknown> };
const store = useStore as unknown as Writable;
const currentModule = () => store.getState().currentModule;

function profileLoaded(isNewProfile: boolean) {
    store.setState({ userProfile: { id: 'artist-1' }, isNewProfile });
}

describe('useOnboardingRedirect', () => {
    beforeEach(() => {
        localStorage.clear();
        window.history.replaceState(null, '', '/files');
        store.setState({
            user: { uid: 'artist-1', isAnonymous: false },
            authLoading: false,
            currentModule: 'files',
            userProfile: { id: 'pending' },
            isNewProfile: false,
        });
    });

    it('keeps a returning artist on the page they opened while the profile loads', () => {
        renderHook(() => useOnboardingRedirect());
        expect(currentModule()).toBe('files');

        act(() => profileLoaded(false));
        expect(currentModule()).toBe('files');
    });

    it('sends a newly created account to onboarding once, then lets it leave', () => {
        renderHook(() => useOnboardingRedirect());
        expect(currentModule()).toBe('files');

        act(() => profileLoaded(true));
        expect(currentModule()).toBe('onboarding');

        act(() => store.setState({ currentModule: 'dashboard' }));
        expect(currentModule()).toBe('dashboard');
    });

    it('respects an explicit skip for a new account', () => {
        localStorage.setItem('onboarding_dismissed', 'true');
        renderHook(() => useOnboardingRedirect());
        act(() => profileLoaded(true));
        expect(currentModule()).toBe('files');
    });

    it('does not pull a new account out of a standalone page such as checkout', () => {
        store.setState({ currentModule: 'founders-checkout' });
        renderHook(() => useOnboardingRedirect());
        act(() => profileLoaded(true));
        expect(currentModule()).toBe('founders-checkout');

        act(() => store.setState({ currentModule: 'dashboard' }));
        expect(currentModule()).toBe('dashboard');
    });

    it('still starts a pending founder preview immediately', () => {
        localStorage.setItem('indii_founder_preview_pending', 'true');
        renderHook(() => useOnboardingRedirect());
        expect(currentModule()).toBe('onboarding');
        expect(localStorage.getItem('indii_founder_preview_pending')).toBeNull();
        expect(localStorage.getItem('indii_founder_funnel_active')).toBe('true');
    });

    it('lets a ?module= link win over a new account onboarding redirect', () => {
        window.history.replaceState(null, '', '/?module=founders-checkout');
        renderHook(() => {
            useOnboardingRedirect();
            useModuleDeepLink();
        });
        act(() => profileLoaded(true));
        expect(currentModule()).toBe('founders-checkout');
    });
});
