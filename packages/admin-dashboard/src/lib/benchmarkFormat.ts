import type { BenchmarkMetric, BenchmarkSummary } from './benchmarkAdmin';

/** Display helpers for the benchmark panel; every figure is shown with its sample size. */

const usd = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });

export function formatBenchmarkValue(value: number, unit: BenchmarkMetric['unit']): string {
  if (unit === 'cents') return usd.format(value / 100);
  if (value >= 86_400) return `${(value / 86_400).toFixed(1)} days`;
  if (value >= 3_600) return `${(value / 3_600).toFixed(1)} hours`;
  return `${Math.round(value / 60)} min`;
}

export function sampleSizeLabel(summary: BenchmarkSummary): string {
  const artists = `${summary.contributingArtists} ${summary.contributingArtists === 1 ? 'artist' : 'artists'}`;
  const observations = `${summary.observations} ${summary.observations === 1 ? 'observation' : 'observations'}`;
  if (summary.status === 'published') return `n = ${artists} · ${observations}`;
  if (summary.reason === 'one_artist_dominates') return `Not enough data: one artist is over 30% of ${observations} (${artists})`;
  return `Not enough data: ${summary.contributingArtists} of ${summary.minArtists} artists needed · ${observations}`;
}
