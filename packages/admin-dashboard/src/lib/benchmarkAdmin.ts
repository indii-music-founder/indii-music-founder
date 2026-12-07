import { httpsCallable } from 'firebase/functions';
import { functions } from '../firebase';

/**
 * Client for the guarded benchmark report (BOS plan §6.2). The server owns
 * consent, the k threshold and the 30% dominance guard; this checks only that
 * every metric carries its sample size before the panel shows it. Shapes
 * mirror `packages/shared/src/benchmarks/benchmarkReport.ts`.
 */

export type BenchmarkMetricId = 'release_lead_time' | 'time_to_fully_signed' | 'ad_spend_committed_per_release' | 'ad_outcome_band';

export type BenchmarkSummary =
  | { status: 'not_enough_data'; reason: 'too_few_artists' | 'one_artist_dominates'; contributingArtists: number; observations: number; minArtists: number }
  | { status: 'published'; contributingArtists: number; observations: number; minArtists: number; p25: number; median: number; p75: number };

export interface BenchmarkMetric {
  metric: BenchmarkMetricId;
  /** `band` values index `AD_OUTCOME_BAND_LABELS`. */
  unit: 'seconds' | 'cents' | 'band';
  summary: BenchmarkSummary;
}

export interface BenchmarkReport {
  asOf: string;
  consentVersion: string;
  minArtists: number;
  consentingArtists: number;
  truncated: boolean;
  metrics: BenchmarkMetric[];
  notYetMeasured: string[];
}

const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;

function isSummary(value: unknown): value is BenchmarkSummary {
  if (!value || typeof value !== 'object') return false;
  const summary = value as Record<string, unknown>;
  if (!isCount(summary.contributingArtists) || !isCount(summary.observations) || !isCount(summary.minArtists)) return false;
  if (summary.status === 'published') return isCount(summary.p25) && isCount(summary.median) && isCount(summary.p75);
  return summary.status === 'not_enough_data' && (summary.reason === 'too_few_artists' || summary.reason === 'one_artist_dominates');
}

export function isBenchmarkReport(value: unknown): value is BenchmarkReport {
  if (!value || typeof value !== 'object') return false;
  const report = value as Record<string, unknown>;
  return typeof report.asOf === 'string'
    && typeof report.consentVersion === 'string'
    && isCount(report.minArtists)
    && isCount(report.consentingArtists)
    && typeof report.truncated === 'boolean'
    && Array.isArray(report.notYetMeasured) && report.notYetMeasured.every((item) => typeof item === 'string')
    && Array.isArray(report.metrics) && report.metrics.length > 0
    && report.metrics.every((metric) => {
      const entry = metric as Record<string, unknown>;
      return typeof entry?.metric === 'string' && (entry.unit === 'seconds' || entry.unit === 'cents' || entry.unit === 'band') && isSummary(entry.summary);
    });
}

export async function getBenchmarkReport(): Promise<BenchmarkReport> {
  const callable = httpsCallable<Record<string, never>, unknown>(functions, 'getBenchmarkReport');
  const { data } = await callable({});
  if (!isBenchmarkReport(data)) throw new Error('The benchmark report came back in an unexpected shape.');
  return data;
}
