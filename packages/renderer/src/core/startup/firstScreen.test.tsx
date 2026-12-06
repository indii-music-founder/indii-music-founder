import { act, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    __resetFirstScreenForTests,
    afterFirstScreen,
    FIRST_SCREEN_FALLBACK_MS,
    isFirstScreenShown,
    markFirstScreenShown,
} from '@/core/startup/firstScreen';
import { FirstScreenMarker } from '@/core/startup/FirstScreenMarker';
import { useAfterFirstScreen } from '@/core/startup/useAfterFirstScreen';


describe('first-screen gate', () => {
    const original = { request: window.requestIdleCallback, cancel: window.cancelIdleCallback };

    beforeEach(() => {
        vi.useFakeTimers();
        __resetFirstScreenForTests();
        // Idle arrives 10 ms after it is asked for.
        window.requestIdleCallback = (callback: IdleRequestCallback) =>
            window.setTimeout(() => callback({ didTimeout: false, timeRemaining: () => 50 }), 10);
        window.cancelIdleCallback = (handle: number) => window.clearTimeout(handle);
    });

    afterEach(() => {
        vi.useRealTimers();
        window.requestIdleCallback = original.request;
        window.cancelIdleCallback = original.cancel;
        __resetFirstScreenForTests();
    });

    it('holds a task until the screen is reported, then runs it when idle', () => {
        const task = vi.fn();
        afterFirstScreen(task);

        vi.advanceTimersByTime(1000);
        expect(task).not.toHaveBeenCalled();

        markFirstScreenShown();
        expect(task).not.toHaveBeenCalled();
        vi.advanceTimersByTime(10);
        expect(task).toHaveBeenCalledTimes(1);
        expect(isFirstScreenShown()).toBe(true);
    });

    it('runs a task registered after the screen is already up', () => {
        markFirstScreenShown();
        const task = vi.fn();

        afterFirstScreen(task);
        vi.advanceTimersByTime(10);

        expect(task).toHaveBeenCalledTimes(1);
    });

    it('starts waiting work after the fallback delay when no screen is ever reported, and only once', () => {
        const task = vi.fn();
        afterFirstScreen(task);

        vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS - 1);
        expect(task).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1 + 10);
        expect(task).toHaveBeenCalledTimes(1);

        markFirstScreenShown();
        vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS);
        expect(task).toHaveBeenCalledTimes(1);
    });

    it('never runs a task cancelled while waiting for the screen or for idle', () => {
        const beforeScreen = vi.fn();
        const beforeIdle = vi.fn();
        const cancelBeforeScreen = afterFirstScreen(beforeScreen);
        const cancelBeforeIdle = afterFirstScreen(beforeIdle);

        cancelBeforeScreen();
        markFirstScreenShown();
        cancelBeforeIdle();
        vi.advanceTimersByTime(FIRST_SCREEN_FALLBACK_MS + 10);

        expect(beforeScreen).not.toHaveBeenCalled();
        expect(beforeIdle).not.toHaveBeenCalled();
    });

    it('FirstScreenMarker reports the screen one frame after it mounts', () => {
        render(<FirstScreenMarker />);
        expect(isFirstScreenShown()).toBe(false);

        act(() => { vi.advanceTimersByTime(20); });
        expect(isFirstScreenShown()).toBe(true);
    });

    it('useAfterFirstScreen turns true once the screen is up and the browser is idle', () => {
        const { result } = renderHook(() => useAfterFirstScreen());
        expect(result.current).toBe(false);

        act(() => { markFirstScreenShown(); vi.advanceTimersByTime(10); });
        expect(result.current).toBe(true);
    });
});
