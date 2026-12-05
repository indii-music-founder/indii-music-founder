import React from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BudgetPlanDocumentSchema } from '@indii/shared';
import { ReleaseBudgetPlanner } from '@/modules/finance/components/ReleaseBudgetPlanner';

const mocks = vi.hoisted(() => ({ getPlan: vi.fn(), getHistory: vi.fn(), save: vi.fn(), fetchReleases: vi.fn() }));
// Jev refinement is off here, so the plausibility hint is the deterministic baseline.
vi.mock('@/config/typesafeJudgments', () => ({ judgmentsAvailable: () => false, invokeTypesafeJudge: vi.fn(), noteJudgmentFailure: vi.fn() }));
vi.mock('@/services/finance/BudgetPlanService', async importOriginal => ({
    ...(await importOriginal<typeof import('@/services/finance/BudgetPlanService')>()),
    getBudgetPlan: mocks.getPlan,
    getHistoricalPerStreamRate: mocks.getHistory,
    saveBudgetPlan: mocks.save,
}));

const storeState = {
    user: { uid: 'owner-1' } as { uid: string } | null,
    distribution: { releases: [{ id: 'rel_1', title: 'Night Drive', artist: 'Me', deployments: {} }], loading: false },
    fetchReleases: mocks.fetchReleases,
};
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: typeof storeState) => unknown) => selector(storeState),
}));

async function chooseRelease() {
    fireEvent.change(screen.getByLabelText('Release'), { target: { value: 'rel_1' } });
    await screen.findByText('What one stream earns');
}

function fillBudget() {
    fireEvent.click(screen.getByRole('button', { name: 'Add cost' }));
    fireEvent.change(screen.getByLabelText('Cost 1 amount in dollars'), { target: { value: '1000' } });
    fireEvent.click(screen.getByLabelText('My own estimate'));
    fireEvent.change(screen.getByLabelText('Per-stream estimate in dollars'), { target: { value: '0.004' } });
    fireEvent.change(screen.getByLabelText('What the estimate is based on'), { target: { value: 'Spotify, my guess' } });
}

describe('ReleaseBudgetPlanner', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        storeState.user = { uid: 'owner-1' };
        storeState.distribution = { releases: [{ id: 'rel_1', title: 'Night Drive', artist: 'Me', deployments: {} }], loading: false };
        mocks.getPlan.mockResolvedValue({ kind: 'none' });
        mocks.getHistory.mockResolvedValue(null);
    });

    it('asks for a release first, and points to Publishing when there are none', async () => {
        storeState.distribution = { releases: [], loading: false };
        render(<ReleaseBudgetPlanner />);
        expect(screen.getByText(/No releases yet\. Create the release in Publishing first/)).toBeInTheDocument();
        expect(mocks.fetchReleases).toHaveBeenCalled();
    });

    it('shows what is missing instead of numbers, and keeps save disabled', async () => {
        render(<ReleaseBudgetPlanner />);
        await chooseRelease();
        expect(mocks.getPlan).toHaveBeenCalledWith('owner-1', 'rel_1');
        expect(screen.getByText('No break-even yet. Still needed:')).toBeInTheDocument();
        expect(screen.getByText('Add at least one cost.')).toBeInTheDocument();
        expect(screen.getByText(/From your statements: none with streams yet/)).toBeInTheDocument();
        expect(screen.getByLabelText(/From your statements/)).toBeDisabled();
        expect(screen.getByRole('button', { name: 'Save budget' })).toBeDisabled();
        expect(screen.queryByText(/streams$/)).not.toBeInTheDocument();
    });

    it('computes break-even, labels the estimates, and saves with the loaded revision', async () => {
        mocks.save.mockResolvedValue({ releaseId: 'rel_1', revision: 1, changed: true, summary: {} });
        render(<ReleaseBudgetPlanner />);
        await chooseRelease();
        fillBudget();

        expect(screen.getByText('Built on your estimates')).toBeInTheDocument();
        expect(screen.getByText('other: your estimate')).toBeInTheDocument();
        expect(screen.getByText('Per-stream rate: your estimate (Spotify, my guess)')).toBeInTheDocument();
        // $1,000 / $0.004 per stream, all to the owner
        expect(screen.getByText('250,000 streams')).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));
        expect(await screen.findByText('Budget saved (version 1).')).toBeInTheDocument();
        expect(mocks.save).toHaveBeenCalledWith(expect.objectContaining({ releaseId: 'rel_1', releaseTitle: 'Night Drive', expectedRevision: 0 }));
        expect(mocks.save.mock.calls[0]![0].budget.costs).toEqual([{ category: 'other', amountMicros: 1_000_000_000, source: 'user_estimate' }]);
    });

    it('takes costs from the owner only and pays collaborators from the first stream', async () => {
        render(<ReleaseBudgetPlanner />);
        await chooseRelease();
        fillBudget();
        fireEvent.click(screen.getByRole('button', { name: 'Add collaborator' }));
        fireEvent.change(screen.getByLabelText('Person 1 share in percent'), { target: { value: '50' } });
        fireEvent.change(screen.getByLabelText('Person 2 name'), { target: { value: 'Dana' } });
        fireEvent.change(screen.getByLabelText('Person 2 share in percent'), { target: { value: '50' } });

        expect(screen.getByText('500,000 streams')).toBeInTheDocument();
        const dana = within(screen.getByText('Dana').closest('tr')!);
        expect(dana.getAllByText('$1,000.00')).toHaveLength(2); // share and paid
        expect(dana.getByText('$0.00')).toBeInTheDocument(); // toward costs
    });

    it('marks a platform minimum as such, not as the artist’s figure', async () => {
        render(<ReleaseBudgetPlanner />);
        await chooseRelease();
        fireEvent.click(screen.getByRole('button', { name: 'Add cost' }));
        fireEvent.change(screen.getByLabelText('Cost 1 category'), { target: { value: 'ads_meta' } });
        fireEvent.click(screen.getByRole('button', { name: 'Use $1.00 minimum' }));
        expect(screen.getByLabelText('Cost 1 amount in dollars')).toHaveValue('1.00');
        expect(screen.getByLabelText('Cost 1 source')).toHaveValue('adapter_minimum');
        fireEvent.change(screen.getByLabelText('Cost 1 amount in dollars'), { target: { value: '25' } });
        expect(screen.getByLabelText('Cost 1 source')).toHaveValue('user_estimate');
    });

    it('offers the artist’s own past rate with its basis', async () => {
        mocks.getHistory.mockResolvedValue({ perStreamMicros: 3_500, streams: 120_000, netMicros: 420_000_000, records: 14, unreviewedRecords: 0, truncated: false });
        render(<ReleaseBudgetPlanner />);
        await chooseRelease();
        expect(await screen.findByText('$0.0035')).toBeInTheDocument();
        expect(screen.getByText('Your statements: 120,000 streams across 14 records')).toBeInTheDocument();
        fireEvent.click(screen.getByLabelText(/From your statements/));
        fireEvent.click(screen.getByRole('button', { name: 'Add cost' }));
        fireEvent.change(screen.getByLabelText('Cost 1 amount in dollars'), { target: { value: '350' } });
        fireEvent.change(screen.getByLabelText('Cost 1 source'), { target: { value: 'actual' } });
        expect(screen.getByText('Built on paid and quoted figures')).toBeInTheDocument();
        expect(screen.getByText('100,000 streams')).toBeInTheDocument();
    });

    it('hints when the artist’s own estimate is far from their statements, and still uses the number as typed', async () => {
        mocks.getHistory.mockResolvedValue({ perStreamMicros: 4_000, streams: 250_000, netMicros: 1_000_000_000, records: 30, unreviewedRecords: 0, truncated: false });
        mocks.save.mockResolvedValue({ releaseId: 'rel_1', revision: 1, changed: true, summary: {} });
        render(<ReleaseBudgetPlanner />);
        await chooseRelease();
        await waitFor(() => expect(screen.getByLabelText(/From your statements/)).not.toBeDisabled());
        fillBudget();
        fireEvent.change(screen.getByLabelText('Per-stream estimate in dollars'), { target: { value: '0.02' } });

        const hint = await screen.findByRole('note', { name: 'Check this estimate' });
        expect(hint).toHaveTextContent('about 5.0× higher than your own statements ($0.004 per stream)');
        expect(screen.getByLabelText('Per-stream estimate in dollars')).toHaveValue('0.02');

        fireEvent.click(screen.getByRole('button', { name: /Save budget/ }));
        await waitFor(() => expect(mocks.save).toHaveBeenCalled());
        expect(mocks.save.mock.calls[0]![0].budget.revenue).toEqual({ perStreamMicros: 20_000, source: 'user_estimate', assumptionLabel: 'Spotify, my guess' });

        fireEvent.change(screen.getByLabelText('Per-stream estimate in dollars'), { target: { value: '0.005' } });
        await waitFor(() => expect(screen.queryByRole('note', { name: 'Check this estimate' })).toBeNull());
    });

    it('loads a saved plan, and shows the server’s reason when it changed elsewhere', async () => {
        const plan = BudgetPlanDocumentSchema.parse({
            schemaVersion: 'budget-plan.v1', ownerUid: 'owner-1', releaseId: 'rel_1', revision: 4, contentHash: 'a'.repeat(64),
            budget: {
                costs: [{ category: 'video', label: 'Shoot', amountMicros: 800_000_000, source: 'quoted' }],
                revenue: { perStreamMicros: 4_000, source: 'user_estimate', assumptionLabel: 'guess' },
                recoupment: { recoupFrom: 'owner_share' },
                recipients: [{ key: 'owner-1', label: 'You', role: 'owner', shareBasisUnits: 1_000_000 }],
            },
            summary: { basis: 'assumption_based', totalCostMicros: 800_000_000, breakEvenStreams: 200_000, assumptionCount: 1 },
            createdAt: '2026-12-04T10:00:00.000Z', updatedAt: '2026-12-04T10:00:00.000Z',
        });
        mocks.getPlan.mockResolvedValue({ kind: 'plan', plan });
        mocks.save.mockRejectedValue({ code: 'functions/aborted', message: 'This budget changed since you opened it. Reload it, check the figures, and save again.' });
        render(<ReleaseBudgetPlanner />);
        await chooseRelease();
        expect(screen.getByLabelText('Cost 1 note')).toHaveValue('Shoot');
        expect(screen.getByText('200,000 streams')).toBeInTheDocument();

        fireEvent.change(screen.getByLabelText('Cost 1 amount in dollars'), { target: { value: '900' } });
        fireEvent.click(screen.getByRole('button', { name: 'Save budget' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('This budget changed since you opened it.');
        expect(mocks.save.mock.calls[0]![0].expectedRevision).toBe(4);
    });

    it('says when a stored plan fails its check, without showing it', async () => {
        mocks.getPlan.mockResolvedValue({ kind: 'invalid' });
        render(<ReleaseBudgetPlanner />);
        fireEvent.change(screen.getByLabelText('Release'), { target: { value: 'rel_1' } });
        expect(await screen.findByRole('alert')).toHaveTextContent('failed a check');
        await waitFor(() => expect(screen.getByText('Add at least one cost.')).toBeInTheDocument());
    });

    it('asks a signed-out visitor to sign in and reads nothing', () => {
        storeState.user = null;
        render(<ReleaseBudgetPlanner />);
        expect(screen.getByText('Sign in to plan a release budget.')).toBeInTheDocument();
        expect(mocks.getHistory).not.toHaveBeenCalled();
    });
});
