import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getDoc: vi.fn(), getDocs: vi.fn(), callable: vi.fn() }));
vi.mock('firebase/firestore', () => ({
    collection: vi.fn(() => 'earnings-ref'),
    doc: vi.fn((_db: unknown, ...path: string[]) => path.join('/')),
    getDoc: mocks.getDoc,
    getDocs: mocks.getDocs,
    limit: vi.fn(),
    query: vi.fn(),
    where: vi.fn(),
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn(() => mocks.callable) }));
vi.mock('@/services/firebase', () => ({ db: {}, functions: {} }));

import { budgetPlanErrorMessage, getBudgetPlan, getHistoricalPerStreamRate, getReleaseBudgetActuals, saveBudgetPlan } from '@/services/finance/BudgetPlanService';

const earnings = (rows: Record<string, unknown>[]) => ({ size: rows.length, docs: rows.map(row => ({ data: () => row })) });

describe('getHistoricalPerStreamRate', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('divides exact net micros by streams across the artist’s records, rounding down', async () => {
        mocks.getDocs.mockResolvedValue(earnings([
            { streams: 100_000, netRevenue: 350.123456, reconciliationStatus: 'reconciled' },
            { streams: 20_000, netRevenue: 70, reconciliationStatus: 'pending_review' },
        ]));
        // (350,123,456 + 70,000,000) / 120,000 = 3,501.02… → 3,501 micros
        await expect(getHistoricalPerStreamRate('owner-1')).resolves.toEqual({
            perStreamMicros: 3_501, streams: 120_000, netMicros: 420_123_456, records: 2, unreviewedRecords: 1, truncated: false,
        });
    });

    it('skips records with unusable figures instead of guessing', async () => {
        mocks.getDocs.mockResolvedValue(earnings([
            { streams: 1_000, netRevenue: 4 },
            { streams: 'many', netRevenue: 100 },
            { streams: 500, netRevenue: Number.NaN },
            { streams: -1, netRevenue: 100 },
        ]));
        await expect(getHistoricalPerStreamRate('owner-1')).resolves.toMatchObject({ perStreamMicros: 4_000, records: 1, streams: 1_000 });
    });

    it('has no rate without positive history', async () => {
        mocks.getDocs.mockResolvedValue(earnings([]));
        await expect(getHistoricalPerStreamRate('owner-1')).resolves.toBeNull();
        mocks.getDocs.mockResolvedValue(earnings([{ streams: 1_000, netRevenue: -5 }]));
        await expect(getHistoricalPerStreamRate('owner-1')).resolves.toBeNull();
        mocks.getDocs.mockResolvedValue(earnings([{ streams: 0, netRevenue: 5 }]));
        await expect(getHistoricalPerStreamRate('owner-1')).resolves.toBeNull();
    });
});

describe('getBudgetPlan', () => {
    it('reads the owner’s plan and reports a stored plan that fails validation', async () => {
        mocks.getDoc.mockResolvedValueOnce({ exists: () => false });
        await expect(getBudgetPlan('owner-1', 'rel_1')).resolves.toEqual({ kind: 'none' });
        mocks.getDoc.mockResolvedValueOnce({ exists: () => true, data: () => ({ schemaVersion: 'budget-plan.v1', revision: 'two' }) });
        await expect(getBudgetPlan('owner-1', 'rel_1')).resolves.toEqual({ kind: 'invalid' });
        const { doc } = await import('firebase/firestore');
        expect(doc).toHaveBeenCalledWith({}, 'users', 'owner-1', 'budget_plans', 'rel_1');
    });
});

describe('saveBudgetPlan', () => {
    it('calls the server and returns its answer', async () => {
        mocks.callable.mockResolvedValue({ data: { releaseId: 'rel_1', revision: 1, changed: true, summary: {} } });
        await expect(saveBudgetPlan({ releaseId: 'rel_1', budget: {} as never, expectedRevision: 0 })).resolves.toMatchObject({ revision: 1, changed: true });
        expect(mocks.callable).toHaveBeenCalledWith({ releaseId: 'rel_1', budget: {}, expectedRevision: 0 });
    });
});

describe('getReleaseBudgetActuals', () => {
    it('asks the server and refuses an answer that fails the shared check', async () => {
        const answer = { access: 'not_found', releaseId: 'rel_1', asOf: '2026-12-04T12:00:00.000Z' };
        mocks.callable.mockResolvedValueOnce({ data: answer });
        await expect(getReleaseBudgetActuals('rel_1')).resolves.toEqual(answer);
        expect(mocks.callable).toHaveBeenCalledWith({ releaseId: 'rel_1' });
        mocks.callable.mockResolvedValueOnce({ data: { access: 'owner', releaseId: 'rel_1' } });
        await expect(getReleaseBudgetActuals('rel_1')).rejects.toThrow('The actuals answer failed its check.');
    });
});

describe('budgetPlanErrorMessage', () => {
    it('shows a changed-plan refusal and hides internal errors', () => {
        expect(budgetPlanErrorMessage({ code: 'functions/aborted', message: 'This budget changed since you opened it.' })).toBe('This budget changed since you opened it.');
        expect(budgetPlanErrorMessage({ code: 'functions/internal', message: 'stack' })).toMatch(/Nothing changed/);
        expect(budgetPlanErrorMessage(null)).toMatch(/Nothing changed/);
        expect(budgetPlanErrorMessage(null, 'Actuals could not be loaded.')).toBe('Actuals could not be loaded.');
    });
});
