import { renderHook } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useOpenedOnce } from '@/hooks/useOpenedOnce';

describe('useOpenedOnce', () => {
    it('stays false until the first open, then stays true after closing', () => {
        const { result, rerender } = renderHook(({ isOpen }) => useOpenedOnce(isOpen), { initialProps: { isOpen: false } });
        expect(result.current).toBe(false);

        rerender({ isOpen: true });
        expect(result.current).toBe(true);

        rerender({ isOpen: false });
        expect(result.current).toBe(true);
    });

    it('is true on the first render when it starts open', () => {
        const { result } = renderHook(() => useOpenedOnce(true));

        expect(result.current).toBe(true);
    });
});
