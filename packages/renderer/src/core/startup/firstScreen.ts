import { whenIdle } from '@/utils/whenIdle';

/**
 * First-screen gate (ISSUE-1780).
 *
 * Work the first screen does not need (the remote executor and the agent
 * runtime it loads, the first-run tour, "what next" suggestions) registers
 * here with `afterFirstScreen`. It starts once the first screen has rendered
 * and the browser is idle, so the scripts it pulls in are not competing with
 * the ones the screen itself is waiting for.
 *
 * `FirstScreenMarker` reports the screen; if nothing reports it, waiting work
 * starts anyway after FIRST_SCREEN_FALLBACK_MS, so it can be late, never lost.
 */
export const FIRST_SCREEN_FALLBACK_MS = 5000;

let shown = false;
const waiting = new Set<() => void>();

export function isFirstScreenShown(): boolean {
    return shown;
}

/** Called once the first real screen (login form or the active module) is on the page. */
export function markFirstScreenShown(): void {
    if (shown) return;
    shown = true;
    const starters = [...waiting];
    waiting.clear();
    for (const start of starters) start();
}

/**
 * Runs `task` when the first screen is up and the browser is idle.
 * Returns a function that cancels the task if it has not run yet.
 */
export function afterFirstScreen(task: () => void, fallbackMs = FIRST_SCREEN_FALLBACK_MS): () => void {
    let cancelled = false;
    let started = false;
    let cancelIdle: (() => void) | null = null;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const start = () => {
        if (cancelled || started) return;
        started = true;
        waiting.delete(start);
        if (fallbackTimer !== null) clearTimeout(fallbackTimer);
        cancelIdle = whenIdle(task);
    };

    if (shown) {
        start();
    } else {
        waiting.add(start);
        fallbackTimer = setTimeout(start, fallbackMs);
    }

    return () => {
        cancelled = true;
        waiting.delete(start);
        if (fallbackTimer !== null) clearTimeout(fallbackTimer);
        cancelIdle?.();
    };
}

/** Test-only: forget that a screen was shown and drop anything still waiting. */
export function __resetFirstScreenForTests(): void {
    shown = false;
    waiting.clear();
}
