import { clearInterval as nodeClearInterval, setInterval as nodeSetInterval } from 'node:timers';

/**
 * Animation frames for test workers that run many files (vitest.recycling-runner.ts).
 *
 * jsdom runs animation-frame callbacks from one Node interval, started with the
 * `setInterval` that is global when the first callback is queued, and it starts
 * a new interval only once every queued callback has run. When that interval is
 * lost (the runner cancels the timers a file leaves running, and a frame queued
 * under fake timers is dropped by `useRealTimers()`), jsdom never draws another
 * frame in that process. Libraries that kept jsdom's `requestAnimationFrame`
 * when they loaded (motion's frame loop) then wait for it for good, and every
 * later file's animations stall.
 *
 * This clock runs frames from Node's own interval, which fake timers and the
 * runner's reset leave alone. Code that calls `requestAnimationFrame` while fake
 * timers fake it still gets the fake one; the clock comes back when they go.
 */

type FrameCallback = (time: number) => void;

export interface AnimationFrameClock {
    requestAnimationFrame: (callback: FrameCallback) => number;
    cancelAnimationFrame: (handle: number) => void;
    /** Draws every queued frame now (the runner does, before it resets a worker for the next file). */
    drawQueuedFrames: () => void;
}

export function createAnimationFrameClock(target: { dispatchEvent(event: Event): boolean }): AnimationFrameClock {
    const queued = new Map<number, FrameCallback>();
    const origin = performance.now();
    let lastHandle = 0;
    let ticker: ReturnType<typeof nodeSetInterval> | null = null;

    const drawQueuedFrames = (): void => {
        const now = performance.now() - origin;
        for (const handle of [...queued.keys()]) {
            const callback = queued.get(handle);
            if (!callback) continue;
            queued.delete(handle);
            try {
                callback(now);
            } catch (error) {
                // As jsdom reports an exception thrown by a frame callback.
                // Guard ErrorEvent because a frame can fire while globals are being reset or torn down.
                const ErrorEventCtor =
                    (target as { ErrorEvent?: typeof ErrorEvent }).ErrorEvent ??
                    (typeof ErrorEvent !== 'undefined' ? ErrorEvent : undefined);
                if (typeof ErrorEventCtor === 'function') {
                    const event = new ErrorEventCtor('error', { error, message: String(error), cancelable: true });
                    if (target.dispatchEvent(event)) console.error(error);
                } else {
                    console.error(error);
                }
            }
        }
        if (queued.size === 0 && ticker) {
            nodeClearInterval(ticker);
            ticker = null;
        }
    };

    return {
        requestAnimationFrame(callback) {
            const handle = ++lastHandle;
            queued.set(handle, callback);
            ticker ??= nodeSetInterval(drawQueuedFrames, 1000 / 60);
            return handle;
        },
        cancelAnimationFrame(handle) {
            queued.delete(handle);
        },
        drawQueuedFrames,
    };
}

/** Puts the clock's requestAnimationFrame/cancelAnimationFrame on the global window; null without a DOM. */
export function installAnimationFrameClock(): AnimationFrameClock | null {
    if (typeof window === 'undefined' || typeof window.requestAnimationFrame !== 'function') return null;
    const clock = createAnimationFrameClock(window);
    for (const target of new Set<object>([globalThis, window])) {
        for (const name of ['requestAnimationFrame', 'cancelAnimationFrame'] as const) {
            Object.defineProperty(target, name, { value: clock[name], writable: true, configurable: true, enumerable: true });
        }
    }
    return clock;
}
