import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnedReleaseBudgetActuals, ReleaseBudgetInput } from '@indii/shared';
import { PlanVsActualPanel } from '@/modules/finance/components/PlanVsActualPanel';

const mocks = vi.hoisted(() => ({ getActuals: vi.fn() }));
vi.mock('@/services/finance/BudgetPlanService', async importOriginal => ({
    ...(await importOriginal<typeof import('@/services/finance/BudgetPlanService')>()),
    getReleaseBudgetActuals: mocks.getActuals,
}));

const DOLLAR = 1_000_000;
const PLAN: ReleaseBudgetInput = {
    costs: [
        { category: 'mastering', amountMicros: 400 * DOLLAR, source: 'quoted' },
        { category: 'ads_meta', amountMicros: 600 * DOLLAR, source: 'user_estimate' },
    ],
    revenue: { perStreamMicros: 4_000, source: 'user_estimate', assumptionLabel: 'guess' },
    recoupment: { recoupFrom: 'owner_share' },
    recipients: [
        { key: 'owner-1', label: 'You', role: 'owner', shareBasisUnits: 600_000 },
        { key: 'dana', label: 'Dana', role: 'collaborator', shareBasisUnits: 400_000 },
    ],
};
const ACTUALS: OwnedReleaseBudgetActuals = {
    access: 'owner',
    releaseId: 'rel_1',
    asOf: '2026-12-04T12:00:00.000Z',
    adSpend: { byCategory: [{ category: 'ads_meta', committedMicros: 450 * DOLLAR, campaigns: 2 }], unattributedMicros: 7 * DOLLAR, totalMicros: 457 * DOLLAR, campaigns: 3, truncated: false },
    earnings: { isrcs: ['USABC2600001'], streams: 100_000, netMicros: 401 * DOLLAR, records: 3, unreviewedRecords: 1, truncated: false },
};

describe('PlanVsActualPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('reads nothing until asked', () => {
        render(<PlanVsActualPanel releaseId="rel_1" plan={PLAN} onUseCommitted={vi.fn()} />);
        expect(mocks.getActuals).not.toHaveBeenCalled();
        expect(screen.getByText(/Compares this plan with the ad budget committed through indii/)).toBeInTheDocument();
    });

    it('sets committed ad spend and earnings beside the plan', async () => {
        mocks.getActuals.mockResolvedValue(ACTUALS);
        const onUse = vi.fn();
        render(<PlanVsActualPanel releaseId="rel_1" plan={PLAN} onUseCommitted={onUse} />);
        fireEvent.click(screen.getByRole('button', { name: 'Compare with actuals' }));

        const meta = (await screen.findByText('Ads: Meta')).closest('tr')!;
        expect(meta).toHaveTextContent('$600.00$450.00−$150.00');
        expect(screen.getByText('Also committed, platform split not on record: $7.00.')).toBeInTheDocument();
        // 1,000 / (0.004 × 60%) = 416,667 streams to break even.
        expect(screen.getByText('of 416,667 to break even (24%)')).toBeInTheDocument();
        expect(screen.getByText('$401.00')).toBeInTheDocument();
        expect(screen.getByText('Your share so far is $240.60 of $1,000.00 in costs (24.06%); $759.40 still to recoup.')).toBeInTheDocument();
        expect(screen.getByText('1 of 3 statement lines are not reconciled yet.')).toBeInTheDocument();
        expect(screen.getByText(/not what the platforms report as delivered/)).toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: /Use committed ad spend in this plan/ }));
        expect(onUse).toHaveBeenCalledWith(ACTUALS);
        expect(mocks.getActuals).toHaveBeenCalledWith('rel_1');
    });

    it('shows actuals without a comparison while the plan is unfinished', async () => {
        mocks.getActuals.mockResolvedValue({ ...ACTUALS, adSpend: { byCategory: [], unattributedMicros: 0, totalMicros: 0, campaigns: 0, truncated: false }, earnings: { ...ACTUALS.earnings, isrcs: [], records: 0, streams: 0, netMicros: 0, unreviewedRecords: 0 } });
        render(<PlanVsActualPanel releaseId="rel_1" plan={null} onUseCommitted={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Compare with actuals' }));
        expect(await screen.findByText('Finish the plan above to compare it with these figures.')).toBeInTheDocument();
        expect(screen.getByText('No ad budget committed through indii for this release.')).toBeInTheDocument();
        expect(screen.getByText('This release has no ISRC on record, so no earnings can be matched to it.')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Use committed ad spend/ })).not.toBeInTheDocument();
    });

    it('says plainly when the release is not the artist’s, and when the read fails', async () => {
        mocks.getActuals.mockResolvedValueOnce({ access: 'not_found', releaseId: 'rel_1', asOf: '2026-12-04T12:00:00.000Z' });
        render(<PlanVsActualPanel releaseId="rel_1" plan={PLAN} onUseCommitted={vi.fn()} />);
        fireEvent.click(screen.getByRole('button', { name: 'Compare with actuals' }));
        expect(await screen.findByText('Actuals are shown only for releases you own in Publishing.')).toBeInTheDocument();

        mocks.getActuals.mockRejectedValueOnce({ code: 'functions/internal', message: 'stack trace' });
        fireEvent.click(screen.getByRole('button', { name: 'Compare with actuals' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Actuals could not be loaded. Try again in a minute.');
    });
});
