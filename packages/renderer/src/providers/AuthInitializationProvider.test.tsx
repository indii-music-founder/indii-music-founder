import { act, render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { enforceAccountBoundaryCleanup } = vi.hoisted(() => ({
    enforceAccountBoundaryCleanup: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('@/services/auth/AccountBoundaryCleanup', () => ({ enforceAccountBoundaryCleanup }));
vi.mock('@/services/email/EmailService', () => ({ EmailService: { clearSession: vi.fn() } }));
vi.mock('@/hooks/useAuthHealth', () => ({ useAuthHealth: () => undefined }));
vi.unmock('@/core/store');

import { useStore } from '@/core/store';
import { AUTH_LISTENER_TIMEOUT_MESSAGE } from '@/core/store/slices/authSlice';
import { AuthInitializationProvider } from '@/providers/AppInitializationProvider';
import { __resetFirstScreenForTests, markFirstScreenShown } from '@/core/startup/firstScreen';

type StoreUser = ReturnType<typeof useStore.getState>['user'];
const artist = { uid: 'user-a', isAnonymous: false } as unknown as StoreUser;

const initialState = useStore.getInitialState();

/** Let the provider's dynamic import settle before asserting that nothing ran. */
const settle = () => act(() => new Promise<void>(resolve => { setTimeout(resolve, 50); }));
const mount = () => render(<AuthInitializationProvider><span>app</span></AuthInitializationProvider>);

describe('AuthInitializationProvider signed-out cleanup (ISSUE-1743)', () => {
    beforeEach(() => {
        enforceAccountBoundaryCleanup.mockClear();
        __resetFirstScreenForTests();
        // The account boundary restores the store's initial state, so the
        // listener is held there too: each test decides when auth answers.
        const heldListener = () => () => undefined;
        vi.spyOn(useStore, 'getInitialState').mockReturnValue({ ...initialState, initializeAuthListener: heldListener });
        useStore.setState({ user: null, authLoading: true, authError: null, initializeAuthListener: heldListener });
    });

    it('does not treat a page that is still checking sign-in as signed out', async () => {
        mount();
        await settle();
        expect(enforceAccountBoundaryCleanup).not.toHaveBeenCalled();

        act(() => { useStore.setState({ user: artist, authLoading: false }); });
        await settle();
        expect(enforceAccountBoundaryCleanup).not.toHaveBeenCalledWith(null);
    });

    it('cleans up once the browser is known to be signed out and the sign-in form is on screen', async () => {
        mount();
        act(() => { useStore.setState({ user: null, authLoading: false }); });
        await settle();
        expect(enforceAccountBoundaryCleanup).not.toHaveBeenCalled();

        act(() => { markFirstScreenShown(); });
        await waitFor(() => expect(enforceAccountBoundaryCleanup).toHaveBeenCalledWith(null));
    });

    it('drops the cold-load cleanup when an account signs in before the sign-in form was shown', async () => {
        mount();
        act(() => { useStore.setState({ user: null, authLoading: false }); });
        act(() => { useStore.setState({ user: artist, authLoading: false }); });
        act(() => { markFirstScreenShown(); });
        await act(() => new Promise<void>(resolve => { setTimeout(resolve, 300); }));
        expect(enforceAccountBoundaryCleanup).not.toHaveBeenCalledWith(null);
    });

    it('cleans up at once when the artist signs out of a running app, even while auth is busy', async () => {
        markFirstScreenShown();
        useStore.setState({ user: artist, authLoading: false });
        mount();
        act(() => { useStore.setState({ user: null, authLoading: true }); });
        await waitFor(() => expect(enforceAccountBoundaryCleanup).toHaveBeenCalledWith(null));
    });

    it('does not treat a sign-in check that timed out as signed out', async () => {
        mount();
        act(() => { useStore.setState({ authLoading: false, authError: AUTH_LISTENER_TIMEOUT_MESSAGE }); });
        await settle();
        expect(enforceAccountBoundaryCleanup).not.toHaveBeenCalled();
    });
});
