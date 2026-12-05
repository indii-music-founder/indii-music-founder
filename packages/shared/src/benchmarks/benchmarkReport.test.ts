import { describe, expect, it } from 'vitest';
import { AD_OUTCOME_BANDS, BENCHMARK_METRIC_IDS, BenchmarkMetricSchema, adOutcomeBand } from './benchmarkReport.js';

describe('adOutcomeBand', () => {
  it('places net earnings against committed spend in one of the named bands, in integers', () => {
    const spend = 100_000_000n; // $100 in micros
    expect([-1n, 0n, 1n, 49_999_999n, 50_000_000n, 99_999_999n, 100_000_000n, 199_999_999n, 200_000_000n, 10n ** 18n]
      .map(earned => AD_OUTCOME_BANDS[adOutcomeBand(earned, spend)]))
      .toEqual([
        'Nothing earned yet', 'Nothing earned yet', 'Under half the spend back', 'Under half the spend back',
        'Half to all of the spend back', 'Half to all of the spend back', 'One to two times the spend',
        'One to two times the spend', 'Two times the spend or more', 'Two times the spend or more',
      ]);
  });

  it('refuses to band an outcome with no spend behind it', () => {
    expect(() => adOutcomeBand(5n, 0n)).toThrow(RangeError);
  });

  it('reports bands as their own unit', () => {
    expect(BENCHMARK_METRIC_IDS).toContain('ad_outcome_band');
    expect(BenchmarkMetricSchema.safeParse({
      metric: 'ad_outcome_band', unit: 'band',
      summary: { status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 0, observations: 0, minArtists: 20 },
    }).success).toBe(true);
  });
});
