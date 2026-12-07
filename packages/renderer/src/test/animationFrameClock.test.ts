import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnimationFrameClock } from '@/test/animationFrameClock';

const nextFrame = (request: (callback: (time: number) => void) => number) =>
    new Promise<number>((resolve) => request(resolve));

describe('animationFrameClock', () => {
    afterEach(() => vi.useRealTimers());

    it('draws queued frames about once per 60 Hz frame, and not cancelled ones', async () => {
        const clock = createAnimationFrameClock(window);
        const cancelled = vi.fn();
        clock.cancelAnimationFrame(clock.requestAnimationFrame(cancelled));

        await expect(nextFrame(clock.requestAnimationFrame)).resolves.toBeGreaterThanOrEqual(0);
        expect(cancelled).not.toHaveBeenCalled();
    });

    // jsdom started its frame timer with the global setInterval, so a frame queued
    // under fake timers was lost with them, and no frame ever ran again in that
    // process: motion's animations stalled in every later test file (ISSUE-1793).
    it('keeps drawing frames when fake timers come and go while a frame is queued', async () => {
        const clock = createAnimationFrameClock(window);
        const queuedUnderFakeTimers = vi.fn();
        vi.useFakeTimers();
        clock.requestAnimationFrame(queuedUnderFakeTimers);
        vi.useRealTimers();

        await nextFrame(clock.requestAnimationFrame);
        expect(queuedUnderFakeTimers).toHaveBeenCalledOnce();
    });

    it('draws what is queued at once when asked, as the runner does between files', () => {
        const clock = createAnimationFrameClock(window);
        const first = vi.fn();
        const second = vi.fn(() => clock.requestAnimationFrame(first));
        clock.requestAnimationFrame(second);

        clock.drawQueuedFrames();
        expect(second).toHaveBeenCalledOnce();
        // A frame queued while drawing runs in the next frame, not in this one.
        expect(first).not.toHaveBeenCalled();
        clock.drawQueuedFrames();
        expect(first).toHaveBeenCalledOnce();
    });

    it('reports a callback that throws the way jsdom does, without stopping the others', () => {
        const clock = createAnimationFrameClock(window);
        const after = vi.fn();
        const onError = vi.fn((event: Event) => event.preventDefault());
        window.addEventListener('error', onError);
        try {
            clock.requestAnimationFrame(() => {
                throw new Error('frame failed');
            });
            clock.requestAnimationFrame(after);
            clock.drawQueuedFrames();
        } finally {
            window.removeEventListener('error', onError);
        }
        expect((onError.mock.calls[0]?.[0] as ErrorEvent).error).toEqual(new Error('frame failed'));
        expect(after).toHaveBeenCalledOnce();
    });

    it('falls back to console.error without throwing when ErrorEvent is absent', () => {
        const fakeTarget = { dispatchEvent: vi.fn(() => true) };
        const clock = createAnimationFrameClock(fakeTarget);
        const after = vi.fn();
        const originalErrorEvent = globalThis.ErrorEvent;
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
        try {
            // Simulate jsdom teardown where globalThis.ErrorEvent is unavailable.
            Object.defineProperty(globalThis, 'ErrorEvent', { value: undefined, configurable: true, writable: true });
            clock.requestAnimationFrame(() => {
                throw new Error('teardown frame failed');
            });
            clock.requestAnimationFrame(after);
            expect(() => clock.drawQueuedFrames()).not.toThrow();
            expect(fakeTarget.dispatchEvent).not.toHaveBeenCalled();
            expect(consoleError).toHaveBeenCalledWith(new Error('teardown frame failed'));
            expect(after).toHaveBeenCalledOnce();
        } finally {
            Object.defineProperty(globalThis, 'ErrorEvent', { value: originalErrorEvent, configurable: true, writable: true });
            consoleError.mockRestore();
        }
    });
});
