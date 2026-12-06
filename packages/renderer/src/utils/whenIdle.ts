type IdleWindow = Window & {
    requestIdleCallback?: (callback: () => void, options?: { timeout?: number }) => number;
    cancelIdleCallback?: (handle: number) => void;
};

/**
 * Runs `task` once the browser has nothing more urgent to do, and no later
 * than `timeout` ms from now. Used to keep work that the first screen does
 * not need (and the scripts it pulls in) off the startup path.
 *
 * Returns a function that cancels the task if it has not run yet.
 */
export function whenIdle(task: () => void, timeout = 3000): () => void {
    if (typeof window === 'undefined') {
        task();
        return () => undefined;
    }
    const idleWindow = window as IdleWindow;
    if (typeof idleWindow.requestIdleCallback === 'function') {
        const handle = idleWindow.requestIdleCallback(task, { timeout });
        return () => idleWindow.cancelIdleCallback?.(handle);
    }
    const handle = window.setTimeout(task, Math.min(timeout, 200));
    return () => window.clearTimeout(handle);
}
