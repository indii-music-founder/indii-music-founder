import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  functions: { region: 'us-central1' },
  callable: vi.fn(),
  httpsCallable: vi.fn(),
}));

vi.mock('firebase/functions', () => ({ httpsCallable: mocks.httpsCallable }));
vi.mock('../firebase', () => ({ functions: mocks.functions }));

import { getBenchmarkReport, isBenchmarkReport } from './benchmarkAdmin';

const report = {
  asOf: '2026-12-04T12:00:00.000Z',
  consentVersion: '2026-12-04',
  minArtists: 20,
  consentingArtists: 20,
  truncated: false,
  metrics: [
    { metric: 'release_lead_time', unit: 'seconds', summary: { status: 'published', contributingArtists: 20, observations: 20, minArtists: 20, p25: 1, median: 2, p75: 3 } },
    { metric: 'time_to_fully_signed', unit: 'seconds', summary: { status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 3, observations: 4, minArtists: 20 } },
    { metric: 'ad_outcome_band', unit: 'band', summary: { status: 'published', contributingArtists: 20, observations: 20, minArtists: 20, p25: 0, median: 1, p75: 2 } },
  ],
  notYetMeasured: [],
};

describe('benchmark admin client', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.httpsCallable.mockReturnValue(mocks.callable);
  });

  it('calls the administrator-only report callable', async () => {
    mocks.callable.mockResolvedValue({ data: report });
    await expect(getBenchmarkReport()).resolves.toEqual(report);
    expect(mocks.httpsCallable).toHaveBeenCalledWith(mocks.functions, 'getBenchmarkReport');
    expect(mocks.callable).toHaveBeenCalledWith({});
  });

  it('refuses a report where a metric lacks its sample size', async () => {
    const withoutSample = { ...report, metrics: [{ ...report.metrics[0], summary: { status: 'published', p25: 1, median: 2, p75: 3 } }] };
    expect(isBenchmarkReport(withoutSample)).toBe(false);
    mocks.callable.mockResolvedValue({ data: withoutSample });
    await expect(getBenchmarkReport()).rejects.toThrow('unexpected shape');
  });
});
