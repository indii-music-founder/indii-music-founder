import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '@/core/store';
import { PublicistService } from '@/services/publicist/PublicistService';
import { usePublicist } from '@/modules/publicist/hooks/usePublicist';

vi.mock('@/core/store', () => ({ useStore: vi.fn() }));
vi.mock('@/services/publicist/PublicistService', () => ({
    PublicistService: {
        subscribeToCampaigns: vi.fn(),
        subscribeToContacts: vi.fn(),
        calculateStats: vi.fn(() => ({ activeCampaigns: 0, totalReach: 0, avgOpenRate: 0, placementValue: 0 })),
    },
}));

type StoreState = { userProfile: { id: string; uid: string } | null; user: { uid: string } | null };
const setStore = (state: StoreState) => {
    vi.mocked(useStore).mockImplementation(((selector: (s: StoreState) => unknown) => selector(state)) as never);
};

type OnError = (error: Error | string) => void;
let campaignsOnError: OnError = () => undefined;
let contactsOnError: OnError = () => undefined;

describe('usePublicist', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(PublicistService.subscribeToCampaigns).mockImplementation((_uid, _onData, onError) => {
            campaignsOnError = onError as OnError;
            return vi.fn();
        });
        vi.mocked(PublicistService.subscribeToContacts).mockImplementation((_uid, _onData, onError) => {
            contactsOnError = onError as OnError;
            return vi.fn();
        });
    });

    it('queries with the signed-in uid, never the placeholder profile id', () => {
        // Before the profile loads it is the default profile: id 'pending', uid ''.
        setStore({ userProfile: { id: 'pending', uid: '' }, user: { uid: 'auth-uid-1' } });

        renderHook(() => usePublicist());

        expect(PublicistService.subscribeToCampaigns).toHaveBeenCalledWith('auth-uid-1', expect.any(Function), expect.any(Function));
        expect(PublicistService.subscribeToContacts).toHaveBeenCalledWith('auth-uid-1', expect.any(Function), expect.any(Function));
        expect(PublicistService.subscribeToCampaigns).not.toHaveBeenCalledWith('pending', expect.anything(), expect.anything());
    });

    it('does not query before anyone is signed in', () => {
        setStore({ userProfile: { id: 'pending', uid: '' }, user: null });

        renderHook(() => usePublicist());

        expect(PublicistService.subscribeToCampaigns).not.toHaveBeenCalled();
        expect(PublicistService.subscribeToContacts).not.toHaveBeenCalled();
    });

    it('reports a contacts failure and clears it on retry', () => {
        setStore({ userProfile: { id: 'auth-uid-1', uid: 'auth-uid-1' }, user: { uid: 'auth-uid-1' } });
        const { result } = renderHook(() => usePublicist());

        act(() => contactsOnError('Failed to load contacts: Missing or insufficient permissions.'));
        expect(result.current.error).toBe("Your media contacts couldn't be loaded.");
        expect(result.current.loading).toBe(false);

        act(() => result.current.retry());
        expect(result.current.error).toBeNull();
        expect(PublicistService.subscribeToContacts).toHaveBeenCalledTimes(2);
    });

    it('reports a campaigns failure', () => {
        setStore({ userProfile: { id: 'auth-uid-1', uid: 'auth-uid-1' }, user: { uid: 'auth-uid-1' } });
        const { result } = renderHook(() => usePublicist());

        act(() => campaignsOnError('Failed to load campaigns: Missing or insufficient permissions.'));
        expect(result.current.error).toBe("Your campaigns couldn't be loaded.");
    });
});
