import { invokeTypesafeJudge, judgmentsAvailable, noteJudgmentFailure } from '@/config/typesafeJudgments';

/**
 * Budget assumption plausibility (BOS plan §5.2, optional Jev hint).
 *
 * Advisory only. It looks at a per-stream rate the artist typed as their own
 * estimate and compares it with their own statements, never with other
 * artists. It never changes, replaces or suggests a number; the planner
 * shows the artist's own statement rate beside the hint so they can decide.
 *
 * House contract (as in `typesafeJudgments.ts`): questions and thresholds
 * live here; the deterministic baseline answers first and Jev only refines
 * it; any failure keeps the baseline and opens the shared cooldown.
 */

export const BUDGET_ASSUMPTION_SCOPE = 'judgeBudgetAssumptionPlausibility';
/** Statements with fewer streams than this say too little about a rate to compare with. */
export const MIN_HISTORY_STREAMS = 1_000;
/** The baseline flags an estimate at least this many times above or below the artist's own rate. */
export const RATE_RATIO_FLAG = 3;
/** A Jev `noul` at or above this flags the estimate. */
export const RATE_IMPLAUSIBLE_MIN = 0.7;
/** A Jev `noul` at or below this clears it. In between, the baseline stands. */
export const RATE_PLAUSIBLE_MAX = 0.3;
export const BUDGET_ASSUMPTION_TIMEOUT_MS = 5_000;

export interface RateEstimate { perStreamMicros: number; assumptionLabel: string }
export interface RateHistory { perStreamMicros: number; streams: number; records: number }

export interface RateAssumptionHint {
    implausible: boolean;
    source: 'jev' | 'heuristic';
    /** Whether the estimate is above or below the artist's own rate. */
    direction: 'above' | 'below';
    /** How many times larger the bigger of the two rates is, in tenths, rounded down (e.g. 45 = 4.5×). */
    factorTenths: number;
    /** The artist's own rate, shown beside the hint; never put in place of the estimate. */
    historyPerStreamMicros: number;
}

/** Deterministic baseline: null when there is no usable history to compare with. */
export function heuristicRateHint(estimate: RateEstimate, history: RateHistory | null): RateAssumptionHint | null {
    if (!history || history.streams < MIN_HISTORY_STREAMS || history.perStreamMicros < 1 || estimate.perStreamMicros < 1) return null;
    const above = estimate.perStreamMicros >= history.perStreamMicros;
    const larger = BigInt(Math.max(estimate.perStreamMicros, history.perStreamMicros));
    const smaller = BigInt(Math.min(estimate.perStreamMicros, history.perStreamMicros));
    return {
        implausible: larger >= smaller * BigInt(RATE_RATIO_FLAG),
        source: 'heuristic',
        direction: above ? 'above' : 'below',
        factorTenths: Number((larger * 10n) / smaller),
        historyPerStreamMicros: history.perStreamMicros,
    };
}

function noulValue(answer: unknown): number | null {
    const value = typeof answer === 'number' ? answer : (answer as { noul?: unknown } | null)?.noul;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1 ? value : null;
}

/**
 * Whether the artist's per-stream estimate is implausible against their own
 * statements. Returns null when there is nothing to compare with.
 */
export async function judgeBudgetAssumptionPlausibility(estimate: RateEstimate, history: RateHistory | null): Promise<RateAssumptionHint | null> {
    const baseline = heuristicRateHint(estimate, history);
    if (!baseline || !history || !judgmentsAvailable(BUDGET_ASSUMPTION_SCOPE)) return baseline;
    try {
        const answers = await invokeTypesafeJudge({
            state: {
                estimate: {
                    perStreamMicros: estimate.perStreamMicros,
                    basedOn: estimate.assumptionLabel.slice(0, 160),
                },
                ownStatements: {
                    perStreamMicros: history.perStreamMicros,
                    streams: history.streams,
                    records: history.records,
                },
                ratio: { direction: baseline.direction, factorTenths: baseline.factorTenths },
            },
            questions: {
                implausible: {
                    type: 'noul',
                    instructions:
                        'An independent artist is planning a release budget and typed their own per-stream earnings estimate (`estimate`, ' +
                        'in micros: 1,000,000 = $1) with what it is based on (`estimate.basedOn`). `ownStatements` is the net per stream across ' +
                        'their own past earnings statements. Judge only against their own statements, not other artists or industry averages. ' +
                        'Is the estimate implausible for this artist, such that they should double-check it before relying on it? A stated ' +
                        'reason that explains the difference (for example a different store mix, territory or a sync fee) makes it plausible.',
                },
            },
        }, undefined, { timeoutMs: BUDGET_ASSUMPTION_TIMEOUT_MS });
        const probability = noulValue(answers?.implausible);
        if (probability === null) return baseline;
        if (probability >= RATE_IMPLAUSIBLE_MIN) return { ...baseline, implausible: true, source: 'jev' };
        if (probability <= RATE_PLAUSIBLE_MAX) return { ...baseline, implausible: false, source: 'jev' };
        return baseline;
    } catch (error: unknown) {
        noteJudgmentFailure(error, 'budget assumption plausibility judgment', BUDGET_ASSUMPTION_SCOPE);
        return baseline;
    }
}
