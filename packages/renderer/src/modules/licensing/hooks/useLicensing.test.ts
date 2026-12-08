import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '@/core/store';
import { licensingService } from '@/services/licensing/LicensingService';
import { useLicensing } from '@/modules/licensing/hooks/useLicensing';

vi.mock('@/core/store', () => ({ useStore: vi.fn() }));
vi.mock('@/core/context/ToastContext', () => {
    const toast = { error: vi.fn(), success: vi.fn(), info: vi.fn(), promise: vi.fn() };
    return { useToast: () => toast };
});
vi.mock('@/services/licensing/LicensingService', () => ({
    licensingService: {
        getActiveLicenses: vi.fn(),
        subscribeToActiveLicenses: vi.fn(),
        subscribeToPendingRequests: vi.fn(),
        updateRequestStatus: vi.fn(),
    },
}));

type StoreState = { userProfile: { id: string; uid: string } | null; user: { uid: string } | null };
const setStore = (state: StoreState) => {
    vi.mocked(useStore).mockImplementation(((selector: (s: StoreState) => unknown) => selector(state)) as never);
};

type OnError = (error: Error) => void;
type OnData = (rows: never[]) => void;
let licensesOnData: OnData = () => undefined;
let licensesOnError: OnError = () => undefined;
let requestsOnData: OnData = () => undefined;

describe('useLicensing', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(licensingService.subscribeToActiveLicenses).mockImplementation((onData, _uid, onError) => {
            licensesOnData = onData as OnData;
            licensesOnError = onError as OnError;
            return vi.fn();
        });
        vi.mocked(licensingService.subscribeToPendingRequests).mockImplementation((onData) => {
            requestsOnData = onData as OnData;
            return vi.fn();
        });
    });

    it('subscribes with the signed-in uid, never the placeholder profile id', () => {
        // Before the profile loads it is the default profile: id 'pending', uid ''.
        setStore({ userProfile: { id: 'pending', uid: '' }, user: { uid: 'auth-uid-1' } });

        renderHook(() => useLicensing());

        expect(licensingService.subscribeToActiveLicenses).toHaveBeenCalledWith(expect.any(Function), 'auth-uid-1', expect.any(Function));
        expect(licensingService.subscribeToPendingRequests).toHaveBeenCalledWith(expect.any(Function), 'auth-uid-1', expect.any(Function));
    });

    it('does not run the one-off "seeding" read', () => {
        setStore({ userProfile: { id: 'auth-uid-1', uid: 'auth-uid-1' }, user: { uid: 'auth-uid-1' } });

        renderHook(() => useLicensing());

        expect(licensingService.getActiveLicenses).not.toHaveBeenCalled();
    });

    it('does not subscribe before anyone is signed in, and does not spin', () => {
        setStore({ userProfile: { id: 'pending', uid: '' }, user: null });

        const { result } = renderHook(() => useLicensing());

        expect(licensingService.subscribeToActiveLicenses).not.toHaveBeenCalled();
        expect(result.current.loading).toBe(false);
    });

    it('reports a failed list separately from an empty one, and retries', () => {
        setStore({ userProfile: { id: 'auth-uid-1', uid: 'auth-uid-1' }, user: { uid: 'auth-uid-1' } });
        const { result } = renderHook(() => useLicensing());

        act(() => {
            requestsOnData([]);
            licensesOnError(new Error('Missing or insufficient permissions.'));
        });
        expect(result.current.loading).toBe(false);
        expect(result.current.licensesError).toBe("Your licenses couldn't be loaded.");
        expect(result.current.requestsError).toBeNull();

        act(() => result.current.retry());
        expect(result.current.licensesError).toBeNull();
        expect(licensingService.subscribeToActiveLicenses).toHaveBeenCalledTimes(2);

        act(() => licensesOnData([]));
        expect(result.current.licensesError).toBeNull();
    });
});
