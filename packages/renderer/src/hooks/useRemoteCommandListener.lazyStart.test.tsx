/**
 * ISSUE-1780: the Studio Executor Core pulls in the whole agent runtime, so the
 * hook loads it only once the first screen is up. These tests hold the two
 * things that must survive that: the executor still starts for a signed-in
 * Studio surface, and nothing is left running (or started late) after the
 * surface goes away.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { core, createDefaultStudioExecutorCore, storeState } = vi.hoisted(() => {
    const executor = { start: vi.fn(), stop: vi.fn().mockResolvedValue(undefined) };
    return {
        core: executor,
        createDefaultStudioExecutorCore: vi.fn(() => executor),
        storeState: { user: null as { uid: string; isAnonymous: boolean } | null },
    };
});

vi.mock('@/services/remote/studioExecutorCore.wiring', () => ({ createDefaultStudioExecutorCore }));
vi.mock('@/services/firebase', () => ({ auth: {} }));
vi.mock('firebase/auth', () => ({ onAuthStateChanged: vi.fn(() => () => undefined) }));
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: typeof storeState) => unknown) => selector(storeState),
}));

import { useRemoteCommandListener } from '@/hooks/useRemoteCommandListener';
import { __resetFirstScreenForTests, markFirstScreenShown } from '@/core/startup/firstScreen';

/** Long enough for the idle fallback (200 ms without requestIdleCallback) and the import to finish. */
const settle = () => act(() => new Promise<void>(resolve => { setTimeout(resolve, 300); }));

describe('useRemoteCommandListener deferred start', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        __resetFirstScreenForTests();
        storeState.user = { uid: 'artist-a', isAnonymous: false };
    });

    it('leaves the executor unloaded until the first screen is shown, then starts it once', async () => {
        renderHook(() => useRemoteCommandListener(true));
        await settle();
        expect(createDefaultStudioExecutorCore).not.toHaveBeenCalled();

        act(() => { markFirstScreenShown(); });
        await vi.waitFor(() => expect(core.start).toHaveBeenCalledTimes(1));
        expect(createDefaultStudioExecutorCore).toHaveBeenCalledTimes(1);
    });

    it('never starts the executor when the surface unmounts before the first screen', async () => {
        const { unmount } = renderHook(() => useRemoteCommandListener(true));
        unmount();
        act(() => { markFirstScreenShown(); });
        await settle();

        expect(createDefaultStudioExecutorCore).not.toHaveBeenCalled();
        expect(core.start).not.toHaveBeenCalled();
    });

    it('stops a running executor on unmount', async () => {
        markFirstScreenShown();
        const { unmount } = renderHook(() => useRemoteCommandListener(true));
        await vi.waitFor(() => expect(core.start).toHaveBeenCalledTimes(1));

        unmount();
        expect(core.stop).toHaveBeenCalledTimes(1);
    });

    it('stops the executor when the surface stops being a Studio executor', async () => {
        markFirstScreenShown();
        const { rerender } = renderHook(({ enabled }) => useRemoteCommandListener(enabled), { initialProps: { enabled: true } });
        await vi.waitFor(() => expect(core.start).toHaveBeenCalledTimes(1));

        rerender({ enabled: false });
        expect(core.stop).toHaveBeenCalledTimes(1);
    });

    it.each([
        ['a signed-out visitor', null],
        ['a guest session', { uid: 'guest-1', isAnonymous: true }],
    ])('does not load the executor for %s', async (_label, user) => {
        storeState.user = user;
        markFirstScreenShown();
        renderHook(() => useRemoteCommandListener(true));
        await settle();

        expect(createDefaultStudioExecutorCore).not.toHaveBeenCalled();
    });

    it('does not load the executor on a surface that is not a Studio executor', async () => {
        markFirstScreenShown();
        renderHook(() => useRemoteCommandListener(false));
        await settle();

        expect(createDefaultStudioExecutorCore).not.toHaveBeenCalled();
    });
});
