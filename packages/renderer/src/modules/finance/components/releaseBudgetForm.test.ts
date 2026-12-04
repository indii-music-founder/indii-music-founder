import { describe, expect, it } from 'vitest';
import { BudgetPlanDocumentSchema, computeWaterfall } from '@indii/shared';
import { applyCommittedAdSpend, buildBudgetInput, COMMITTED_AD_LABEL, emptyForm, formFromPlan, historyLabel, UNATTRIBUTED_AD_LABEL, type BudgetForm } from '@/modules/finance/components/releaseBudgetForm';
import type { HistoricalRate } from '@/services/finance/BudgetPlanService';

const OWNER = 'owner-1';
const HISTORY: HistoricalRate = { perStreamMicros: 3_500, streams: 120_000, netMicros: 420_000_000, records: 14, unreviewedRecords: 2, truncated: false };

function filledForm(overrides: Partial<BudgetForm> = {}): BudgetForm {
    return {
        costs: [
            { id: 'c1', category: 'mastering', label: 'Mastering', amount: '400', source: 'quoted' },
            { id: 'c2', category: 'ads_meta', label: '', amount: '$1,000.50', source: 'user_estimate' },
        ],
        recipients: [
            { id: 'owner', label: 'You', percent: '60', role: 'owner' },
            { id: 'r2', label: 'Dana', percent: '40', role: 'collaborator' },
        ],
        rate: { mode: 'estimate', estimate: '0.004', estimateLabel: 'Spotify, my guess' },
        ...overrides,
    };
}

describe('buildBudgetInput', () => {
    it('lists everything still missing on an empty form and builds nothing', () => {
        const result = buildBudgetInput(emptyForm(), OWNER, null);
        expect(result).toEqual({ ok: false, missing: ['Add at least one cost.', 'Choose a per-stream rate: your past statements or your own estimate.'] });
    });

    it('builds the exact budget from typed text, with the owner keyed by uid', () => {
        const result = buildBudgetInput(filledForm(), OWNER, null);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.input).toEqual({
            costs: [
                { category: 'mastering', label: 'Mastering', amountMicros: 400_000_000, source: 'quoted' },
                { category: 'ads_meta', amountMicros: 1_000_500_000, source: 'user_estimate' },
            ],
            revenue: { perStreamMicros: 4_000, source: 'user_estimate', assumptionLabel: 'Spotify, my guess' },
            recoupment: { recoupFrom: 'owner_share' },
            recipients: [
                { key: OWNER, label: 'You', role: 'owner', shareBasisUnits: 600_000 },
                { key: 'r2', label: 'Dana', role: 'collaborator', shareBasisUnits: 400_000 },
            ],
        });
        expect(computeWaterfall(result.input).basis).toBe('assumption_based');
    });

    it('takes the past rate only from real history, and says so when there is none', () => {
        const withHistory = buildBudgetInput(filledForm({ rate: { mode: 'history', estimate: '', estimateLabel: '' } }), OWNER, HISTORY);
        expect(withHistory.ok && withHistory.input.revenue).toEqual({
            perStreamMicros: 3_500,
            source: 'artist_history',
            assumptionLabel: 'Your statements: 120,000 streams across 14 records; 2 not yet reconciled',
        });
        const without = buildBudgetInput(filledForm({ rate: { mode: 'history', estimate: '', estimateLabel: '' } }), OWNER, null);
        expect(without).toEqual({ ok: false, missing: ['There are no statements with streams to take a rate from. Enter your own estimate.'] });
    });

    it.each([
        ['an unreadable amount', filledForm({ costs: [{ id: 'c1', category: 'video', label: '', amount: '12.345', source: 'actual' }] }), 'Cost 1 (Video): enter an amount like 250 or 250.00.'],
        ['an estimate with no basis', filledForm({ rate: { mode: 'estimate', estimate: '0.004', estimateLabel: ' ' } }), 'Say what your per-stream estimate is based on.'],
        ['a zero estimate', filledForm({ rate: { mode: 'estimate', estimate: '0', estimateLabel: 'x' } }), 'Enter your per-stream estimate, like 0.004.'],
        ['shares short of 100%', filledForm({ recipients: [{ id: 'owner', label: 'You', percent: '60', role: 'owner' }, { id: 'r2', label: 'Dana', percent: '30', role: 'collaborator' }] }), 'Shares add up to 90%; they must add up to exactly 100%.'],
        ['a nameless collaborator', filledForm({ recipients: [{ id: 'owner', label: 'You', percent: '60', role: 'owner' }, { id: 'r2', label: '', percent: '40', role: 'collaborator' }] }), 'Person 2: enter a name.'],
        ['an unreadable share', filledForm({ recipients: [{ id: 'owner', label: 'You', percent: 'sixty', role: 'owner' }, { id: 'r2', label: 'Dana', percent: '40', role: 'collaborator' }] }), 'You: enter a share from 0 to 100.'],
    ])('refuses %s with a plain reason', (_name, form, reason) => {
        const result = buildBudgetInput(form, OWNER, null);
        expect(result.ok).toBe(false);
        expect('missing' in result ? result.missing : []).toContain(reason);
    });
});

describe('formFromPlan', () => {
    it('round-trips a saved plan into the same budget', () => {
        const built = buildBudgetInput(filledForm(), OWNER, null);
        if (!built.ok) throw new Error('fixture must build');
        const plan = BudgetPlanDocumentSchema.parse({
            schemaVersion: 'budget-plan.v1', ownerUid: OWNER, releaseId: 'rel_1', revision: 3, contentHash: 'a'.repeat(64), budget: built.input,
            summary: { basis: 'assumption_based', totalCostMicros: 1_400_500_000, breakEvenStreams: 1, assumptionCount: 2 },
            createdAt: '2026-12-04T10:00:00.000Z', updatedAt: '2026-12-04T10:00:00.000Z',
        });
        const form = formFromPlan(plan);
        expect(form.costs.map(row => row.amount)).toEqual(['400.00', '1000.50']);
        expect(form.rate).toEqual({ mode: 'estimate', estimate: '0.004', estimateLabel: 'Spotify, my guess' });
        const rebuilt = buildBudgetInput(form, OWNER, null);
        expect(rebuilt.ok && rebuilt.input.costs).toEqual(built.input.costs);
        expect(rebuilt.ok && rebuilt.input.revenue).toEqual(built.input.revenue);
        expect(rebuilt.ok && rebuilt.input.recipients.map(r => r.shareBasisUnits)).toEqual([600_000, 400_000]);
    });
});

describe('historyLabel', () => {
    it('says when only part of the history was read', () => {
        expect(historyLabel({ ...HISTORY, unreviewedRecords: 0, truncated: true })).toBe('Your statements: 120,000 streams across 14 records; first 2,000 records only');
    });
});

describe('applyCommittedAdSpend', () => {
    const actuals = {
        access: 'owner' as const,
        releaseId: 'rel_1',
        asOf: '2026-12-04T12:00:00.000Z',
        adSpend: {
            byCategory: [{ category: 'ads_tiktok' as const, committedMicros: 42_500_000, campaigns: 2 }],
            unattributedMicros: 7_000_000,
            totalMicros: 49_500_000,
            campaigns: 3,
            truncated: false,
        },
        earnings: { isrcs: [], streams: 0, netMicros: 0, records: 0, unreviewedRecords: 0, truncated: false },
    };

    it('replaces ad lines with committed spend marked as paid and keeps the rest', () => {
        const form = applyCommittedAdSpend(filledForm(), actuals);
        expect(form.costs.map(({ id: _id, ...row }) => row)).toEqual([
            { category: 'mastering', label: 'Mastering', amount: '400', source: 'quoted' },
            { category: 'ads_tiktok', label: COMMITTED_AD_LABEL, amount: '42.50', source: 'actual' },
            { category: 'other', label: UNATTRIBUTED_AD_LABEL, amount: '7.00', source: 'actual' },
        ]);
        const built = buildBudgetInput(form, OWNER, null);
        expect(built.ok && built.input.costs.slice(1)).toEqual([
            { category: 'ads_tiktok', label: COMMITTED_AD_LABEL, amountMicros: 42_500_000, source: 'actual' },
            { category: 'other', label: UNATTRIBUTED_AD_LABEL, amountMicros: 7_000_000, source: 'actual' },
        ]);
    });

    it('does not stack committed lines when applied twice', () => {
        const twice = applyCommittedAdSpend(applyCommittedAdSpend(filledForm(), actuals), actuals);
        expect(twice.costs).toHaveLength(3);
    });
});
