import { render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const analytics = vi.hoisted(() => ({
    result: { data: [] as Array<{ date: string; streams: number }>, loading: false },
}));

vi.mock('@/modules/publishing/hooks/useAnalytics', () => ({
    useAnalytics: () => analytics.result,
}));

import MomentumTracker from '@/modules/marketing/components/MomentumTracker';

describe('MomentumTracker (ISSUE-1771)', () => {
    beforeEach(() => {
        analytics.result = { data: [], loading: false };
    });

    it('shows the empty state when there are no streams', () => {
        render(<MomentumTracker />);

        expect(screen.getByText('No Release Data Yet')).toBeInTheDocument();
    });

    it('shows real stream totals and no ad spend or organic figure', () => {
        analytics.result = {
            data: [
                { date: '2026-11-01', streams: 1200 },
                { date: '2026-11-02', streams: 800 },
            ],
            loading: false,
        };
        render(<MomentumTracker />);

        expect(screen.getByText('Total Streams')).toBeInTheDocument();
        expect(screen.getAllByText('2,000').length).toBeGreaterThan(0);
        // Ad spend was always 0 and "Organic %" was derived from it; neither is shown.
        expect(screen.queryByText('Total Ad Spend')).not.toBeInTheDocument();
        expect(screen.queryByText('Organic %')).not.toBeInTheDocument();
        expect(screen.queryByText(/\$0/)).not.toBeInTheDocument();
        expect(screen.getByText(/Ad spend is not shown until campaign spend is connected/)).toBeInTheDocument();
    });
});
