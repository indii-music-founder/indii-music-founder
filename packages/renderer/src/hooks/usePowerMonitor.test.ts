import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { usePowerMonitor } from '@/hooks/usePowerMonitor';

describe('desktop power monitoring', () => {
    afterEach(() => { delete window.electronAPI; });
    it('keeps a newer power event when the initial read arrives late and unsubscribes', async () => {
        let resolve!: (value: string) => void;
        let onBattery!: () => void;
        const unsubscribeBattery = vi.fn(); const unsubscribeAC = vi.fn();
        Object.assign(window, { electronAPI: { power: {
            getState: () => new Promise<string>(done => { resolve = done; }),
            onBattery: (handler: () => void) => { onBattery = handler; return unsubscribeBattery; },
            onAC: () => unsubscribeAC,
        } } });
        const { result, unmount } = renderHook(() => usePowerMonitor());
        act(() => onBattery());
        await act(async () => resolve('ac'));
        await waitFor(() => expect(result.current.frameloop).toBe('demand'));
        unmount();
        expect(unsubscribeBattery).toHaveBeenCalledOnce(); expect(unsubscribeAC).toHaveBeenCalledOnce();
    });
});
