import type { ExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { TokenEstimator } from '@/services/agent/governance/TokenEstimator';
import type { Content } from '@/shared/types/ai.dto';

export type BudgetedModelCall<T> = { admitted: true; value: T } | { admitted: false };

/**
 * Client-side model calls whose response reports no token usage.
 *
 * Inside an agent execution the projected cost (input parts, images included,
 * plus `expectedOutputTokens`) is reserved before the call and kept afterwards:
 * unknown usage retains the reservation, as `ExecutionTokenBudget.settle`
 * defines. A call the remaining allowance cannot cover is not made. Outside an
 * execution (no budget) the call runs unbudgeted, like a UI-triggered call.
 */
export async function runBudgetedModelCall<T>(
    budget: ExecutionTokenBudget | undefined,
    parts: Content['parts'],
    expectedOutputTokens: number,
    call: () => Promise<T>,
): Promise<BudgetedModelCall<T>> {
    if (!budget) return { admitted: true, value: await call() };
    const estimate = TokenEstimator.estimate([{ role: 'user', parts }], undefined, [], budget.remaining, expectedOutputTokens);
    if (estimate.willExceed) return { admitted: false };
    const reservation = budget.reserve(estimate.totalProjected);
    if (reservation === null) return { admitted: false };
    try {
        return { admitted: true, value: await call() };
    } finally {
        budget.settle(reservation, undefined);
    }
}
