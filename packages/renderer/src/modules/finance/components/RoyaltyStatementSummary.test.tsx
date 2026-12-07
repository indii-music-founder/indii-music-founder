import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { RoyaltyStatementSummary } from '@/modules/finance/components/RoyaltyStatementSummary';
import { earnedPerStream, hasStatementData } from '@/modules/finance/components/royaltyStatementFigures';
import type { EarningsSummary } from '@/services/revenue/schema';

function summary(overrides: Partial<EarningsSummary> = {}): EarningsSummary {
    return {
        period: { startDate: '2026-01-01', endDate: '2026-03-31' },
        totalGrossRevenue: 0,
        totalNetRevenue: 0,
        totalStreams: 0,
        totalDownloads: 0,
        currencyCode: 'USD',
        byPlatform: [],
        byTerritory: [],
        byRelease: [],
        ...overrides,
    };
}

const WITH_DATA = summary({
    totalNetRevenue: 150,
    totalStreams: 50_000,
    byRelease: [
        { releaseId: 'r1', releaseName: 'Night Drive', streams: 40_000, downloads: 0, revenue: 100 },
        { releaseId: 'r2', releaseName: 'Slow Burn', streams: 10_000, downloads: 0, revenue: 50 },
    ],
    byPlatform: [{ platformName: 'Spotify', streams: 30_000, downloads: 0, revenue: 90 }],
});

describe('earnedPerStream', () => {
    it("divides the artist's own net by their own streams", () => {
        expect(earnedPerStream(150, 50_000)).toBeCloseTo(0.003, 6);
    });

    it('returns null instead of inventing a rate when there are no streams', () => {
        expect(earnedPerStream(150, 0)).toBeNull();
        expect(earnedPerStream(Number.NaN, 10)).toBeNull();
    });
});

describe('hasStatementData', () => {
    it('is false for no summary and for an all-zero summary', () => {
        expect(hasStatementData(null)).toBe(false);
        expect(hasStatementData(undefined)).toBe(false);
        expect(hasStatementData(summary())).toBe(false);
    });

    it('is true once a statement has reported anything', () => {
        expect(hasStatementData(WITH_DATA)).toBe(true);
    });
});

describe('RoyaltyStatementSummary', () => {
    it('shows an honest empty state and no figures when no statement is uploaded', () => {
        const onOpenStatements = vi.fn();
        render(<RoyaltyStatementSummary earningsSummary={null} loading={false} onOpenStatements={onOpenStatements} />);

        expect(screen.getByTestId('royalty-statements-empty')).toBeInTheDocument();
        expect(screen.getByText('Nothing on this screen is estimated.', { exact: false })).toBeInTheDocument();
        expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
        expect(screen.queryByText(/streams/i, { selector: 'td' })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Upload a statement' }));
        expect(onOpenStatements).toHaveBeenCalledTimes(1);
    });

    it('treats an all-zero summary as empty rather than charting zeros', () => {
        render(<RoyaltyStatementSummary earningsSummary={summary()} loading={false} />);

        expect(screen.getByTestId('royalty-statements-empty')).toBeInTheDocument();
    });

    it('shows totals and a per-stream rate that come from the statements', () => {
        render(<RoyaltyStatementSummary earningsSummary={WITH_DATA} loading={false} />);

        expect(screen.getByText('$150.00')).toBeInTheDocument();
        expect(screen.getByText('50,000')).toBeInTheDocument();
        // 150 / 50,000 = 0.003, not the fixed 0.004 the old view assumed.
        expect(screen.getByText('$0.0030')).toBeInTheDocument();
        expect(screen.queryByText(/0\.004/)).not.toBeInTheDocument();
        expect(screen.getByText('Statement period: 2026-01-01 to 2026-03-31')).toBeInTheDocument();
    });

    it('lists each release with its own rate, highest earning first', () => {
        render(<RoyaltyStatementSummary earningsSummary={WITH_DATA} loading={false} />);

        const rows = screen.getAllByRole('row').slice(1);
        expect(within(rows[0]!).getByText('Night Drive')).toBeInTheDocument();
        expect(within(rows[0]!).getByText('$0.0025')).toBeInTheDocument();
        expect(within(rows[1]!).getByText('Slow Burn')).toBeInTheDocument();
        expect(within(rows[1]!).getByText('$0.0050')).toBeInTheDocument();
    });

    it('says no forecast is shown', () => {
        render(<RoyaltyStatementSummary earningsSummary={WITH_DATA} loading={false} />);

        expect(screen.getByText(/No forecast is shown/)).toBeInTheDocument();
        expect(screen.queryByText(/forecast at/i)).not.toBeInTheDocument();
    });

    it('shows a loading line while statement totals load', () => {
        render(<RoyaltyStatementSummary earningsSummary={null} loading />);

        expect(screen.getByRole('status')).toHaveTextContent('Loading your statement totals');
    });
});
