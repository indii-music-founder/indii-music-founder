import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle } from 'lucide-react';
import { formatUsdMicros, parseUsdToMicros } from '@indii/shared';
import {
    heuristicRateHint,
    judgeBudgetAssumptionPlausibility,
    type RateAssumptionHint as Hint,
} from '@/config/budgetAssumptionJudgments';
import type { HistoricalRate } from '@/services/finance/BudgetPlanService';
import type { RateState } from '@/modules/finance/components/releaseBudgetForm';
import { logger } from '@/utils/logger';

/** Wait for typing to settle before asking Jev. */
export const RATE_HINT_DEBOUNCE_MS = 800;

const factorText = (factorTenths: number) => `${Math.floor(factorTenths / 10)}.${factorTenths % 10}`;

/**
 * A hint under the artist's own per-stream estimate when it looks implausible
 * against their own statements (BOS plan §5.2). Advisory: the estimate stays
 * exactly as typed and is used as typed.
 */
export function RateAssumptionHint({ rate, history }: { rate: RateState; history: HistoricalRate | null }) {
    const perStreamMicros = rate.mode === 'estimate' ? parseUsdToMicros(rate.estimate, 6) : null;
    const label = rate.estimateLabel.trim();
    const historyRate = history?.perStreamMicros ?? null;
    const historyStreams = history?.streams ?? 0;
    const historyRecords = history?.records ?? 0;

    // The deterministic baseline is derived from the inputs; only Jev's refinement is state.
    const inputs = useMemo(() => {
        if (perStreamMicros === null || perStreamMicros < 1 || historyRate === null) return null;
        const estimate = { perStreamMicros, assumptionLabel: label };
        const own = { perStreamMicros: historyRate, streams: historyStreams, records: historyRecords };
        const baseline = heuristicRateHint(estimate, own);
        return baseline ? { key: `${perStreamMicros}|${label}|${historyRate}|${historyStreams}|${historyRecords}`, estimate, own, baseline } : null;
    }, [perStreamMicros, label, historyRate, historyStreams, historyRecords]);
    const [refined, setRefined] = useState<{ key: string; hint: Hint | null } | null>(null);

    useEffect(() => {
        if (!inputs) return;
        let cancelled = false;
        const timer = setTimeout(() => {
            // The judge returns the baseline on any failure; anything that still escapes keeps the baseline shown.
            judgeBudgetAssumptionPlausibility(inputs.estimate, inputs.own)
                .then(hint => { if (!cancelled) setRefined({ key: inputs.key, hint }); })
                .catch((error: unknown) => logger.warn('[RateAssumptionHint] Plausibility check failed; showing the baseline.', error));
        }, RATE_HINT_DEBOUNCE_MS);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [inputs]);

    const hint = inputs ? (refined?.key === inputs.key ? refined.hint : inputs.baseline) : null;
    if (!hint?.implausible) return null;
    return (
        <p role="note" aria-label="Check this estimate" className="ml-6 flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>
                Check this estimate: it is about {factorText(hint.factorTenths)}× {hint.direction === 'above' ? 'higher' : 'lower'} than your
                own statements ({formatUsdMicros(hint.historyPerStreamMicros, 6, true)} per stream). If you know why, keep it; the plan uses
                your number as typed.
            </span>
        </p>
    );
}
