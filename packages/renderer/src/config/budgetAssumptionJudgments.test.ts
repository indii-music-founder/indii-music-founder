import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ invoke: vi.fn(), available: vi.fn(), noteFailure: vi.fn() }));
vi.mock('@/config/typesafeJudgments', () => ({
    invokeTypesafeJudge: mocks.invoke,
    judgmentsAvailable: mocks.available,
    noteJudgmentFailure: mocks.noteFailure,
}));

import {
    BUDGET_ASSUMPTION_SCOPE,
    heuristicRateHint,
    judgeBudgetAssumptionPlausibility,
} from '@/config/budgetAssumptionJudgments';

const history = { perStreamMicros: 4_000, streams: 250_000, records: 40 };
const estimate = (perStreamMicros: number, assumptionLabel = 'My guess') => ({ perStreamMicros, assumptionLabel });

beforeEach(() => {
    vi.clearAllMocks();
    mocks.available.mockReturnValue(true);
});

describe('heuristicRateHint (baseline)', () => {
    it('compares only with the artist\'s own statements, and says nothing without enough of them', () => {
        expect(heuristicRateHint(estimate(40_000), null)).toBeNull();
        expect(heuristicRateHint(estimate(40_000), { ...history, streams: 999 })).toBeNull();
        expect(heuristicRateHint(estimate(0), history)).toBeNull();
    });

    it('flags an estimate three or more times above or below the artist\'s rate, in integers', () => {
        expect(heuristicRateHint(estimate(12_000), history)).toEqual({ implausible: true, source: 'heuristic', direction: 'above', factorTenths: 30, historyPerStreamMicros: 4_000 });
        expect(heuristicRateHint(estimate(11_999), history)).toMatchObject({ implausible: false, direction: 'above', factorTenths: 29 });
        expect(heuristicRateHint(estimate(1_333), history)).toMatchObject({ implausible: true, direction: 'below', factorTenths: 30 });
        expect(heuristicRateHint(estimate(1_334), history)).toMatchObject({ implausible: false, direction: 'below', factorTenths: 29 });
        expect(heuristicRateHint(estimate(4_000), history)).toMatchObject({ implausible: false, factorTenths: 10 });
    });
});

describe('judgeBudgetAssumptionPlausibility (Jev refinement)', () => {
    it('asks one noul question about the artist\'s own numbers only, and can flag what the baseline let through', async () => {
        mocks.invoke.mockResolvedValue({ implausible: { noul: 0.82 } });
        const hint = await judgeBudgetAssumptionPlausibility(estimate(9_000, 'Mostly Spotify'), history);

        expect(hint).toEqual({ implausible: true, source: 'jev', direction: 'above', factorTenths: 22, historyPerStreamMicros: 4_000 });
        const [request, admission, options] = mocks.invoke.mock.calls[0]!;
        expect(Object.keys(request.questions)).toEqual(['implausible']);
        expect(request.questions.implausible.type).toBe('noul');
        expect(request.state).toEqual({
            estimate: { perStreamMicros: 9_000, basedOn: 'Mostly Spotify' },
            ownStatements: { perStreamMicros: 4_000, streams: 250_000, records: 40 },
            ratio: { direction: 'above', factorTenths: 22 },
        });
        expect(admission).toBeUndefined();
        expect(options).toEqual({ timeoutMs: 5_000 });
    });

    it('clears a baseline flag when Jev is confident the stated reason explains it, and keeps the baseline in between', async () => {
        mocks.invoke.mockResolvedValueOnce({ implausible: 0.1 });
        expect(await judgeBudgetAssumptionPlausibility(estimate(40_000, 'Includes a sync fee'), history)).toMatchObject({ implausible: false, source: 'jev' });
        mocks.invoke.mockResolvedValueOnce({ implausible: { noul: 0.5 } });
        expect(await judgeBudgetAssumptionPlausibility(estimate(40_000), history)).toMatchObject({ implausible: true, source: 'heuristic' });
    });

    it('keeps the baseline for a malformed answer, a failure (and cools down), or when judgments are off', async () => {
        mocks.invoke.mockResolvedValueOnce({ implausible: { noul: 1.7 } });
        expect(await judgeBudgetAssumptionPlausibility(estimate(40_000), history)).toMatchObject({ implausible: true, source: 'heuristic' });

        const failure = Object.assign(new Error('timeout'), { code: 'functions/deadline-exceeded' });
        mocks.invoke.mockRejectedValueOnce(failure);
        expect(await judgeBudgetAssumptionPlausibility(estimate(40_000), history)).toMatchObject({ implausible: true, source: 'heuristic' });
        expect(mocks.noteFailure).toHaveBeenCalledWith(failure, 'budget assumption plausibility judgment', BUDGET_ASSUMPTION_SCOPE);

        mocks.invoke.mockClear();
        mocks.available.mockReturnValue(false);
        expect(await judgeBudgetAssumptionPlausibility(estimate(40_000), history)).toMatchObject({ source: 'heuristic' });
        expect(mocks.invoke).not.toHaveBeenCalled();
    });

    it('makes no call when there is no history to compare with', async () => {
        expect(await judgeBudgetAssumptionPlausibility(estimate(40_000), null)).toBeNull();
        expect(mocks.invoke).not.toHaveBeenCalled();
    });
});
