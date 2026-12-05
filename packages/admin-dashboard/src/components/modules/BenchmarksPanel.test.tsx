import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';

const { getBenchmarkReport } = vi.hoisted(() => ({ getBenchmarkReport: vi.fn() }));
vi.mock('../../lib/benchmarkAdmin', () => ({ getBenchmarkReport }));

import { BenchmarksPanel } from './BenchmarksPanel';
import { formatBenchmarkValue, sampleSizeLabel } from '../../lib/benchmarkFormat';

const DAY = 86_400;
const report = {
  asOf: '2026-12-04T12:00:00.000Z',
  consentVersion: '2026-12-04',
  minArtists: 20,
  consentingArtists: 22,
  truncated: false,
  metrics: [
    { metric: 'release_lead_time', unit: 'seconds', summary: { status: 'published', contributingArtists: 21, observations: 30, minArtists: 20, p25: 5 * DAY, median: 10 * DAY, p75: 15 * DAY } },
    { metric: 'time_to_fully_signed', unit: 'seconds', summary: { status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 12, observations: 14, minArtists: 20 } },
    { metric: 'ad_spend_committed_per_release', unit: 'cents', summary: { status: 'not_enough_data', reason: 'one_artist_dominates', contributingArtists: 20, observations: 39, minArtists: 20 } },
    { metric: 'ad_outcome_band', unit: 'band', summary: { status: 'published', contributingArtists: 20, observations: 20, minArtists: 20, p25: 1, median: 2, p75: 3 } },
  ],
  notYetMeasured: ['Ad outcome bands leave out campaigns and earnings statements recorded before their events carried ISRCs (2026-12-04).'],
};

describe('BenchmarksPanel', () => {
  beforeEach(() => getBenchmarkReport.mockReset());

  it('shows the sample size beside every metric, published or withheld', async () => {
    getBenchmarkReport.mockResolvedValue(report);
    render(<BenchmarksPanel />);

    const lead = await screen.findByRole('region', { name: 'Release lead time' });
    expect(within(lead).getByText('10.0 days')).toBeDefined();
    expect(within(lead).getByText('n = 21 artists · 30 observations')).toBeDefined();

    const signed = screen.getByRole('region', { name: 'Time to fully signed split sheet' });
    expect(within(signed).getByText('Not enough data')).toBeDefined();
    expect(within(signed).getByText('Not enough data: 12 of 20 artists needed · 14 observations')).toBeDefined();

    const spend = screen.getByRole('region', { name: 'Ad spend committed per release' });
    expect(within(spend).getByText('Not enough data: one artist is over 30% of 39 observations (20 artists)')).toBeDefined();
    expect(within(spend).queryByText(/\$/)).toBeNull();

    // Outcome bands read as band names, never as a ratio or amount.
    const outcome = screen.getByRole('region', { name: 'Ad spend against outcome' });
    expect(within(outcome).getByText('Half to all of the spend back')).toBeDefined();
    expect(within(outcome).getByText('Under half the spend back')).toBeDefined();
    expect(within(outcome).getByText('One to two times the spend')).toBeDefined();
    expect(within(outcome).getByText('n = 20 artists · 20 observations')).toBeDefined();
    expect(within(outcome).queryByText(/\$/)).toBeNull();

    expect(screen.getByText(/22 opted-in artists/)).toBeDefined();
    expect(screen.getByText(/before their events carried ISRCs/)).toBeDefined();
  });

  it('says when a read limit cut the data short', async () => {
    getBenchmarkReport.mockResolvedValue({ ...report, truncated: true });
    render(<BenchmarksPanel />);
    expect(await screen.findByText(/read limit was reached/)).toBeDefined();
  });

  it('explains an administrator refusal and can try again', async () => {
    getBenchmarkReport.mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'functions/permission-denied' }));
    render(<BenchmarksPanel />);
    expect((await screen.findByRole('alert')).textContent).toContain('verified @indii.music administrator');

    getBenchmarkReport.mockResolvedValueOnce(report);
    fireEvent.click(screen.getByRole('button', { name: /Refresh/ }));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    expect(getBenchmarkReport).toHaveBeenCalledTimes(2);
  });

  it('formats durations, cents and outcome bands', () => {
    expect(formatBenchmarkValue(2 * DAY, 'seconds')).toBe('2.0 days');
    expect(formatBenchmarkValue(5_400, 'seconds')).toBe('1.5 hours');
    expect(formatBenchmarkValue(600, 'seconds')).toBe('10 min');
    expect(formatBenchmarkValue(123_456, 'cents')).toBe('$1,234.56');
    expect(formatBenchmarkValue(0, 'band')).toBe('Nothing earned yet');
    expect(formatBenchmarkValue(4, 'band')).toBe('Two times the spend or more');
    expect(sampleSizeLabel({ status: 'published', contributingArtists: 1, observations: 1, minArtists: 20, p25: 0, median: 0, p75: 0 })).toBe('n = 1 artist · 1 observation');
  });
});
