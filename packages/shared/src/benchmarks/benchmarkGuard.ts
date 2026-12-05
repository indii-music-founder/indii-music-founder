/**
 * Benchmarks across artists (BOS plan §6.2): instrument now, publish later.
 *
 * Only artists who opted in contribute, and a figure is shown only when the
 * sample protects every contributor: at least `minArtists` distinct artists
 * (never fewer than 20) and no single artist above 30% of the observations.
 * Otherwise the answer is "not enough data". There are no synthetic or seeded
 * observations; percentiles are nearest-rank on integers, so no figure is
 * interpolated between two artists' values.
 */

export const BENCHMARK_CONSENT_VERSION = '2026-12-04';
/** The plan's floor for k; configuration may raise it, never lower it. */
export const BENCHMARK_MIN_ARTISTS_FLOOR = 20;
/** No single artist may make up more than this share of a sample, in basis units (1,000,000 = 100%). */
export const BENCHMARK_MAX_ARTIST_SHARE_BASIS_UNITS = 300_000;
const TOTAL_BASIS_UNITS = 1_000_000;

export interface BenchmarkObservation {
  /** A pseudonymous key for the contributing artist; never shown. */
  artistKey: string;
  /** A non-negative integer in the metric's unit (seconds, micros, a band index). */
  value: number;
}

export type BenchmarkWithheldReason = 'too_few_artists' | 'one_artist_dominates';

export type BenchmarkSummary =
  | { status: 'not_enough_data'; reason: BenchmarkWithheldReason; contributingArtists: number; observations: number; minArtists: number }
  | {
      status: 'published';
      contributingArtists: number;
      observations: number;
      minArtists: number;
      p25: number;
      median: number;
      p75: number;
    };

/** k for a metric: the configured value, raised to the floor; anything unusable falls back to the floor. */
export function benchmarkMinArtists(configured?: number): number {
  return Number.isSafeInteger(configured) && (configured as number) > BENCHMARK_MIN_ARTISTS_FLOOR
    ? configured as number
    : BENCHMARK_MIN_ARTISTS_FLOOR;
}

/** Nearest-rank percentile of sorted integers: the smallest value with at least p% of values at or below it. */
function nearestRank(sorted: readonly number[], percentBasisUnits: number): number {
  const rank = Math.max(1, Math.ceil((percentBasisUnits * sorted.length) / TOTAL_BASIS_UNITS));
  return sorted[rank - 1]!;
}

/**
 * Summarises one metric's observations behind the publish guard. Throws a
 * RangeError for an observation that is not a non-negative safe integer or
 * has no artist key, so a bad aggregation step cannot slip through as data.
 */
export function summarizeBenchmark(observations: readonly BenchmarkObservation[], configuredMinArtists?: number): BenchmarkSummary {
  const minArtists = benchmarkMinArtists(configuredMinArtists);
  const perArtist = new Map<string, number>();
  for (const observation of observations) {
    if (!observation.artistKey) throw new RangeError('Every benchmark observation needs an artist key.');
    if (!Number.isSafeInteger(observation.value) || observation.value < 0) {
      throw new RangeError(`Benchmark values must be non-negative safe integers; received ${observation.value}.`);
    }
    perArtist.set(observation.artistKey, (perArtist.get(observation.artistKey) ?? 0) + 1);
  }
  const contributingArtists = perArtist.size;
  const total = observations.length;
  const base = { contributingArtists, observations: total, minArtists };

  if (contributingArtists < minArtists) return { status: 'not_enough_data', reason: 'too_few_artists', ...base };
  const largest = Math.max(...perArtist.values());
  // largest / total > 30%  ⇔  largest × 1,000,000 > 300,000 × total, all in integers.
  if (largest * TOTAL_BASIS_UNITS > BENCHMARK_MAX_ARTIST_SHARE_BASIS_UNITS * total) {
    return { status: 'not_enough_data', reason: 'one_artist_dominates', ...base };
  }

  const sorted = observations.map(observation => observation.value).sort((a, b) => a - b);
  return {
    status: 'published',
    ...base,
    p25: nearestRank(sorted, 250_000),
    median: nearestRank(sorted, 500_000),
    p75: nearestRank(sorted, 750_000),
  };
}
