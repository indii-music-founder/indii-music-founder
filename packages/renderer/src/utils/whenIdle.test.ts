import { afterEach, describe, expect, it, vi } from 'vitest';
import { whenIdle } from '@/utils/whenIdle';

type IdleWindow = Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
};

describe('whenIdle', () => {
    const idleWindow = window as IdleWindow;
    const original = { request: idleWindow.requestIdleCallback, cancel: idleWindow.cancelIdleCallback };

    afterEach(() => {
        idleWindow.requestIdleCallback = original.request;
        idleWindow.cancelIdleCallback = original.cancel;
        vi.useRealTimers();
    });

    it('hands the task to requestIdleCallback with the timeout as the latest start', () => {
        const request = vi.fn((_callback: () => void, _options?: { timeout?: number }) => 7);
        idleWindow.requestIdleCallback = request;
        const task = vi.fn();

        whenIdle(task, 1500);

        expect(request).toHaveBeenCalledWith(task, { timeout: 1500 });
        expect(task).not.toHaveBeenCalled();
        request.mock.calls[0]![0]();
        expect(task).toHaveBeenCalledTimes(1);
    });

    it('cancels a task that has not run yet', () => {
        idleWindow.requestIdleCallback = vi.fn(() => 7);
        const cancel = vi.fn();
        idleWindow.cancelIdleCallback = cancel;

        whenIdle(vi.fn())();

        expect(cancel).toHaveBeenCalledWith(7);
    });

    it('falls back to a short timer where requestIdleCallback is missing, and can cancel it', () => {
        vi.useFakeTimers();
        idleWindow.requestIdleCallback = undefined;
        const ran = vi.fn();
        const cancelled = vi.fn();

        whenIdle(ran, 3000);
        whenIdle(cancelled, 3000)();
        vi.advanceTimersByTime(200);

        expect(ran).toHaveBeenCalledTimes(1);
        expect(cancelled).not.toHaveBeenCalled();
    });
});
