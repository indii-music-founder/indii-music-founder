import { ContextPreparation, ContextPreparationTimeout } from '@/services/agent/components/ContextPreparation';
import { Logger } from '@/core/logger/Logger';
import type { BoardroomIntent } from '@/config/boardroomIntentPolicy';

export const BOARDROOM_INTENT_TIMEOUT_MS = 45_000;
export const BOARDROOM_PLAN_TIMEOUT_MS = 90_000;

/**
 * ISSUE-1710: deciding what the artist wants had no time limit. If it stalls,
 * answer as read-only discussion (`null`): an unavailable classifier must never
 * authorize tools. Stop still cancels at once.
 */
export async function boundedBoardroomIntent(
    read: () => Promise<BoardroomIntent | null>,
    signal?: AbortSignal,
    timeoutMs = BOARDROOM_INTENT_TIMEOUT_MS,
): Promise<BoardroomIntent | null> {
    try {
        return await new ContextPreparation(signal, timeoutMs).wait('reading the request', read);
    } catch (error) {
        if (!(error instanceof ContextPreparationTimeout)) throw error;
        Logger.warn('BoardroomRouting', 'Intent check timed out; answering without actions.');
        return null;
    }
}

/**
 * Planning the request also had no time limit (the turn sat on "Understanding
 * your request…"). Planning performs no actions, so give up with the plain
 * "took too long" error and let the artist send again.
 */
export function boundedBoardroomPlan<T>(read: () => Promise<T>, signal?: AbortSignal, timeoutMs = BOARDROOM_PLAN_TIMEOUT_MS): Promise<T> {
    return new ContextPreparation(signal, timeoutMs).wait('planning the request', read);
}
