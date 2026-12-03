/**
 * Structural: the relay service is a test double. Proves the hook's contract
 * (surface listener death, keep last data, resubscribe on retry), not live sync.
 */
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RELAY_FEED_ERROR_MESSAGE, useRelayFeed } from '@/modules/mobile-remote/useRelayFeed';

type Listener<T> = { data: (value: T) => void; error: (error: unknown) => void; unsubscribe: ReturnType<typeof vi.fn> };

const relay = vi.hoisted(() => ({
    commandListeners: [] as Array<Listener<unknown[]>>,
    responseListeners: [] as Array<Listener<unknown[]>>,
}));

vi.mock('@/services/agent/RemoteRelayService', () => ({
    remoteRelayService: {
        onAllCommands: (data: (value: unknown[]) => void, error: (e: unknown) => void) => {
            const unsubscribe = vi.fn();
            relay.commandListeners.push({ data, error, unsubscribe });
            return unsubscribe;
        },
        onAllResponses: (data: (value: unknown[]) => void, error: (e: unknown) => void) => {
            const unsubscribe = vi.fn();
            relay.responseListeners.push({ data, error, unsubscribe });
            return unsubscribe;
        },
    },
}));

describe('useRelayFeed', () => {
    beforeEach(() => {
        relay.commandListeners = [];
        relay.responseListeners = [];
    });

    it('does not subscribe until enabled', () => {
        renderHook(() => useRelayFeed(false));
        expect(relay.commandListeners).toHaveLength(0);
        expect(relay.responseListeners).toHaveLength(0);
    });

    it('surfaces a dead listener as feedError and keeps the last data it delivered', () => {
        const { result } = renderHook(() => useRelayFeed(true));
        act(() => {
            relay.commandListeners[0]!.data([{ id: 'c1', text: 'hello' }]);
            relay.responseListeners[0]!.data([{ id: 'r1', text: 'hi' }]);
        });
        expect(result.current.feedError).toBeNull();

        act(() => relay.responseListeners[0]!.error(Object.assign(new Error('denied'), { code: 'permission-denied' })));

        expect(result.current.feedError).toBe(RELAY_FEED_ERROR_MESSAGE);
        expect(result.current.commands).toEqual([{ id: 'c1', text: 'hello' }]);
        expect(result.current.responses).toEqual([{ id: 'r1', text: 'hi' }]);
    });

    it('retryFeed clears the error and opens fresh listeners in place of the dead ones', () => {
        const { result } = renderHook(() => useRelayFeed(true));
        act(() => relay.commandListeners[0]!.error(new Error('unavailable')));
        expect(result.current.feedError).toBe(RELAY_FEED_ERROR_MESSAGE);

        act(() => result.current.retryFeed());

        expect(result.current.feedError).toBeNull();
        expect(relay.commandListeners).toHaveLength(2);
        expect(relay.responseListeners).toHaveLength(2);
        expect(relay.commandListeners[0]!.unsubscribe).toHaveBeenCalled();
        expect(relay.responseListeners[0]!.unsubscribe).toHaveBeenCalled();

        act(() => relay.commandListeners[1]!.data([{ id: 'c2', text: 'again' }]));
        expect(result.current.commands).toEqual([{ id: 'c2', text: 'again' }]);
    });

    it('ignores late events from listeners it already replaced', () => {
        const { result } = renderHook(() => useRelayFeed(true));
        act(() => result.current.retryFeed());

        act(() => {
            relay.commandListeners[0]!.error(new Error('late'));
            relay.commandListeners[0]!.data([{ id: 'stale' }]);
        });

        expect(result.current.feedError).toBeNull();
        expect(result.current.commands).toEqual([]);
    });

    it('unsubscribes both listeners on unmount', () => {
        const { unmount } = renderHook(() => useRelayFeed(true));
        unmount();
        expect(relay.commandListeners[0]!.unsubscribe).toHaveBeenCalled();
        expect(relay.responseListeners[0]!.unsubscribe).toHaveBeenCalled();
    });
});
