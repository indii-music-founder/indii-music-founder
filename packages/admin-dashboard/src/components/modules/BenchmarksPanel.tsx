import React, { useCallback, useEffect, useState } from 'react';
import { AlertTriangle, BarChart3, RefreshCw } from 'lucide-react';
import {
  getBenchmarkReport,
  type BenchmarkMetricId,
  type BenchmarkReport,
} from '../../lib/benchmarkAdmin';
import { formatBenchmarkValue, sampleSizeLabel } from '../../lib/benchmarkFormat';

/**
 * Benchmarks across artists (BOS plan §6.2–6.3). Figures come only from
 * artists who opted in, and only when the server's guard allows them; the
 * sample size sits beside every metric, published or not.
 */

const METRIC_LABELS: Record<BenchmarkMetricId, { title: string; detail: string }> = {
  release_lead_time: { title: 'Release lead time', detail: 'Ingested to distribution-ready, per master' },
  time_to_fully_signed: { title: 'Time to fully signed split sheet', detail: 'First signature request to last signature, per agreement' },
  ad_spend_committed_per_release: { title: 'Ad spend committed per release', detail: 'Total committed in US dollars, per release with spend' },
  ad_outcome_band: {
    title: 'Ad spend against outcome',
    detail: 'Net earnings on the promoted recording since the campaign, against budget committed, by band; campaigns 90+ days old. What followed the spend, not proof the ads caused it.',
  },
};

function errorMessage(error: unknown): string {
  const code = (error as { code?: unknown })?.code;
  if (code === 'functions/permission-denied' || code === 'functions/unauthenticated') {
    return 'Sign in with a verified @indii.music administrator account to see benchmarks.';
  }
  return error instanceof Error ? error.message : 'Could not load benchmarks.';
}

export const BenchmarksPanel: React.FC = () => {
  const [report, setReport] = useState<BenchmarkReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getBenchmarkReport()
      .then((value) => { if (!cancelled) { setReport(value); setError(null); } })
      .catch((cause: unknown) => { if (!cancelled) setError(errorMessage(cause)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [attempt]);

  const refresh = useCallback(() => {
    setLoading(true);
    setAttempt((value) => value + 1);
  }, []);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-3xl border border-white/5 bg-[#0d0d0d] p-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h4 className="flex items-center gap-2 text-sm font-bold text-white/90">
            <BarChart3 className="h-4 w-4 text-[#4bd5ee]" />
            Artist benchmarks
          </h4>
          <p className="mt-1 text-xs text-white/40">
            {report
              ? `${report.consentingArtists} opted-in ${report.consentingArtists === 1 ? 'artist' : 'artists'} · consent version ${report.consentVersion} · shown at ${report.minArtists}+ artists, no artist over 30% · as of ${new Date(report.asOf).toLocaleString()}`
              : 'Opted-in artists only. Shown at 20+ artists, no artist over 30%.'}
          </p>
        </div>
        <button
          type="button"
          onClick={refresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 self-start rounded-xl border border-white/10 bg-white/5 px-3 py-1.5 text-xs font-semibold text-white/70 transition-colors hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error ? (
        <div role="alert" className="flex items-start gap-3 rounded-3xl border border-red-400/20 bg-red-400/5 p-6 text-sm text-red-200">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </div>
      ) : !report ? (
        <div className="h-48 animate-pulse rounded-3xl border border-white/5 bg-[#0d0d0d]" />
      ) : (
        <>
          {report.truncated && (
            <p className="rounded-2xl border border-amber-400/20 bg-amber-400/5 px-4 py-3 text-xs text-amber-200">
              A read limit was reached, so these figures cover part of the opted-in data.
            </p>
          )}
          <div className="grid gap-4 md:grid-cols-3">
            {report.metrics.map((entry) => {
              const label = METRIC_LABELS[entry.metric] ?? { title: entry.metric, detail: '' };
              const { summary } = entry;
              return (
                <section key={entry.metric} aria-label={label.title} className="rounded-2xl border border-white/5 bg-[#1f222a] p-5">
                  <h5 className="text-sm font-bold text-white/80">{label.title}</h5>
                  <p className="mt-0.5 text-[11px] text-white/40">{label.detail}</p>
                  {summary.status === 'published' ? (
                    <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
                      {([['25th', summary.p25], ['Median', summary.median], ['75th', summary.p75]] as const).map(([name, value]) => (
                        <div key={name}>
                          <dt className="text-[10px] uppercase tracking-widest text-white/40">{name}</dt>
                          <dd className="mt-1 text-sm font-semibold text-white">{formatBenchmarkValue(value, entry.unit)}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : (
                    <p className="mt-4 text-sm font-semibold text-white/60">Not enough data</p>
                  )}
                  <p className="mt-4 border-t border-white/5 pt-3 text-xs text-white/50">{sampleSizeLabel(summary)}</p>
                </section>
              );
            })}
          </div>
          {report.notYetMeasured.length > 0 && (
            <div className="rounded-2xl border border-white/5 bg-white/[0.02] px-4 py-3 text-xs text-white/50">
              <p className="font-semibold text-white/60">Not yet measured</p>
              <ul className="mt-1 list-disc space-y-1 pl-4">
                {report.notYetMeasured.map((item) => <li key={item}>{item}</li>)}
              </ul>
            </div>
          )}
        </>
      )}
    </div>
  );
};
