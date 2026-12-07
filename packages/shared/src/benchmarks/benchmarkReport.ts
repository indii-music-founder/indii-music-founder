import { z } from 'zod';

/**
 * Wire shapes for benchmark consent and the admin benchmark report
 * (BOS plan §6.2). The guard itself lives in `benchmarkGuard.ts`.
 */

/** The caller's own benchmark choice. It counts only when `optedIn` and `consentVersion` is the current version. */
export const BenchmarkConsentStateSchema = z.object({
  optedIn: z.boolean(),
  /** The version the caller last agreed to, or null if they never opted in. */
  consentVersion: z.string().nullable(),
  /** The version in force now; an older opt-in does not count until renewed. */
  currentVersion: z.string(),
  /** True only when the stored choice counts toward benchmarks today. */
  counting: z.boolean(),
  updatedAt: z.string().nullable(),
}).strict();
export type BenchmarkConsentState = z.infer<typeof BenchmarkConsentStateSchema>;

export const GetBenchmarkConsentRequestSchema = z.object({}).strict();
export const SetBenchmarkConsentRequestSchema = z.object({ optIn: z.boolean() }).strict();
export type SetBenchmarkConsentRequest = z.infer<typeof SetBenchmarkConsentRequestSchema>;

export const BENCHMARK_METRIC_IDS = [
  'release_lead_time',
  'time_to_fully_signed',
  'ad_spend_committed_per_release',
  'ad_outcome_band',
] as const;
export const BenchmarkMetricIdSchema = z.enum(BENCHMARK_METRIC_IDS);
export type BenchmarkMetricId = z.infer<typeof BenchmarkMetricIdSchema>;

const count = z.number().int().nonnegative();

/**
 * Outcome bands for ad spend (BOS plan §6.2): what a promoted recording earned
 * on its ISRC in statements covering the campaign or later, per unit of ad
 * budget committed for it, in the same currency. Bands rather than ratios, so
 * no artist's exact return can be read back from a percentile. It is what
 * followed the spend, not proof that the ads caused it.
 */
export const AD_OUTCOME_BANDS = [
  'Nothing earned yet',
  'Under half the spend back',
  'Half to all of the spend back',
  'One to two times the spend',
  'Two times the spend or more',
] as const;
/** A campaign counts once its first commitment is this old, so statements have had time to arrive. */
export const AD_OUTCOME_MATURITY_DAYS = 90;

/** The band index for net earnings against committed spend, both in micros of one currency. */
export function adOutcomeBand(earnedMicros: bigint, committedMicros: bigint): number {
  if (committedMicros <= 0n) throw new RangeError('Committed spend must be positive to band an outcome.');
  if (earnedMicros <= 0n) return 0;
  if (earnedMicros * 2n < committedMicros) return 1;
  if (earnedMicros < committedMicros) return 2;
  if (earnedMicros < committedMicros * 2n) return 3;
  return 4;
}

export const BenchmarkSummarySchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('not_enough_data'),
    reason: z.enum(['too_few_artists', 'one_artist_dominates']),
    contributingArtists: count,
    observations: count,
    minArtists: count,
  }).strict(),
  z.object({
    status: z.literal('published'),
    contributingArtists: count,
    observations: count,
    minArtists: count,
    p25: count,
    median: count,
    p75: count,
  }).strict(),
]);

export const BenchmarkMetricSchema = z.object({
  metric: BenchmarkMetricIdSchema,
  /** `band` values index `AD_OUTCOME_BANDS`. */
  unit: z.enum(['seconds', 'cents', 'band']),
  summary: BenchmarkSummarySchema,
}).strict();
export type BenchmarkMetric = z.infer<typeof BenchmarkMetricSchema>;

export const BenchmarkReportSchema = z.object({
  asOf: z.string(),
  consentVersion: z.string(),
  minArtists: count,
  /** Artists whose current-version opt-in was read. */
  consentingArtists: count,
  /** True when a read cap was reached; the figures then cover part of the data. */
  truncated: z.boolean(),
  metrics: z.array(BenchmarkMetricSchema).length(BENCHMARK_METRIC_IDS.length),
  /** Plan items that the events cannot yet answer, stated rather than estimated. */
  notYetMeasured: z.array(z.string()),
}).strict();
export type BenchmarkReport = z.infer<typeof BenchmarkReportSchema>;

export const GetBenchmarkReportRequestSchema = z.object({}).strict();
