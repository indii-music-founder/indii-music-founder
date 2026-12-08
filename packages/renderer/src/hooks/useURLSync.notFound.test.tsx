import React from 'react';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { canonicalSegmentForAlias, isUnknownStudioPath, useURLSync } from '@/hooks/useURLSync';

type State = {
    currentModule: string;
    authLoading: boolean;
    conversationMode: 'department';
    distributionTab: string;
    financeTab: string;
    setModule: ReturnType<typeof vi.fn>;
    setDistributionTab: ReturnType<typeof vi.fn>;
    setFinanceTab: ReturnType<typeof vi.fn>;
    setConversationMode: ReturnType<typeof vi.fn>;
};

const store = vi.hoisted(() => ({ state: {} as Record<string, unknown>, listeners: new Set<() => void>() }));

vi.mock('@/core/store', async () => {
    const { useSyncExternalStore } = await import('react');
    const useStore = (selector: (s: Record<string, unknown>) => unknown) =>
        useSyncExternalStore(
            (listener) => {
                store.listeners.add(listener);
                return () => store.listeners.delete(listener);
            },
            () => selector(store.state),
        );
    useStore.getState = () => store.state;
    return { useStore };
});

function setState(patch: Partial<State>) {
    store.state = { ...store.state, ...patch };
    store.listeners.forEach((listener) => listener());
}

function Probe() {
    useURLSync();
    const location = useLocation();
    return <output data-testid="address">{`${location.pathname}${location.search}`}</output>;
}

function renderAt(address: string) {
    return render(
        <MemoryRouter initialEntries={[address]}>
            <Probe />
        </MemoryRouter>,
    );
}

describe('ISSUE-1806: unknown and alias addresses', () => {
    beforeEach(() => {
        store.listeners.clear();
        store.state = {
            currentModule: 'finance',
            authLoading: false,
            conversationMode: 'department',
            distributionTab: 'releases',
            financeTab: 'overview',
            setModule: vi.fn(),
            setDistributionTab: vi.fn((tab: string) => setState({ distributionTab: tab })),
            setFinanceTab: vi.fn((tab: string) => setState({ financeTab: tab })),
            setConversationMode: vi.fn(),
        };
    });

    it('keeps an unknown address instead of rewriting it to the last module', () => {
        renderAt('/zzz-not-a-module');

        expect(screen.getByTestId('address')).toHaveTextContent('/zzz-not-a-module');
        expect(store.state.setModule).not.toHaveBeenCalled();
    });

    it('leaves the unknown address once the user picks another module', () => {
        renderAt('/zzz-not-a-module');

        act(() => setState({ currentModule: 'legal' }));

        expect(screen.getByTestId('address')).toHaveTextContent('/legal');
    });

    it('leaves the unknown address when the user picks the module that is already open', () => {
        setState({ _lastModuleSwitch: 1 } as Partial<State>);
        renderAt('/zzz-not-a-module');

        // Sidebar click on Finance while Finance is the held module: setModule stamps a new switch time.
        act(() => setState({ _lastModuleSwitch: 2 } as Partial<State>));

        expect(screen.getByTestId('address')).toHaveTextContent('/finance');
    });

    it('keeps the held module\'s tab when leaving an unknown address', () => {
        setState({ financeTab: 'forensics', _lastModuleSwitch: 1 } as Partial<State>);
        renderAt('/zzz-not-a-module');

        act(() => setState({ _lastModuleSwitch: 2 } as Partial<State>));

        expect(screen.getByTestId('address')).toHaveTextContent('/finance?tab=forensics');
    });

    it('replaces an old alias address with the current one, keeping its tab', () => {
        setState({ financeTab: 'forensics' });

        renderAt('/format-foundry?tab=forensics');

        expect(screen.getByTestId('address')).toHaveTextContent('/finance?tab=forensics');
    });
});

describe('isUnknownStudioPath', () => {
    it('flags web addresses that name no page', () => {
        expect(isUnknownStudioPath('/zzz-not-a-module', 'https:')).toBe(true);
    });

    it('accepts modules, aliases, the root and public pages', () => {
        expect(isUnknownStudioPath('/finance', 'https:')).toBe(false);
        expect(isUnknownStudioPath('/format-foundry', 'https:')).toBe(false);
        expect(isUnknownStudioPath('/', 'https:')).toBe(false);
        expect(isUnknownStudioPath('/privacy', 'https:')).toBe(false);
    });

    it('never flags sign-in, sign-up and callback routes, which stay in the bar after sign-in', () => {
        for (const path of ['/login', '/signin', '/signup', '/register', '/auth/instagram/callback', '/tax-form-upload']) {
            expect(isUnknownStudioPath(path, 'https:'), path).toBe(false);
        }
    });

    it('never flags the desktop app, which loads a file path', () => {
        expect(isUnknownStudioPath('/Applications/indii.app/Contents/Resources/app/dist/renderer/index.html', 'file:')).toBe(false);
    });
});

describe('canonicalSegmentForAlias', () => {
    it('maps old aliases to the current module address', () => {
        expect(canonicalSegmentForAlias('format-foundry')).toBe('finance');
        expect(canonicalSegmentForAlias('knowledge-base')).toBe('knowledge');
    });

    it('leaves video aliases to the /creative/video route and ignores real modules', () => {
        expect(canonicalSegmentForAlias('video')).toBeNull();
        expect(canonicalSegmentForAlias('finance')).toBeNull();
    });
});
