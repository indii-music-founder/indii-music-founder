import { BarChart3, Calculator, Check, Compass, Copy, TrendingUp } from 'lucide-react';
import type { ProspectsSummary } from './prospectsModel';

interface ProspectsUnitEconomicsProps {
  summary: ProspectsSummary;
  /** Marketing spend in dollars that the CAC and ROI figures divide. */
  marketingSpend: number;
  setMarketingSpend: (spend: number) => void;
  /** The investor memo was just copied (shows the check mark). */
  copiedMemo: boolean;
  copyInvestorMemo: () => void;
}

/** Artist Passport unit economics: the spend controls, CAC and ROI figures, tier LTV:CAC matrix and attribution tables. */
export function ProspectsUnitEconomics({ summary, marketingSpend, setMarketingSpend, copiedMemo, copyInvestorMemo }: ProspectsUnitEconomicsProps) {
  return (
    <div className="space-y-6">
      {/* Interactive CAC & ROI Controls Card */}
      <div className="rounded-3xl border border-white/10 bg-[#0d0d0d] p-6 space-y-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between border-b border-white/5 pb-5">
          <div>
            <div className="flex items-center gap-2">
              <Calculator className="w-5 h-5 text-[#ffb800]" />
              <h4 className="text-lg font-bold text-white">Customer Acquisition Cost (CAC) & Unit Economics Simulator</h4>
            </div>
            <p className="text-xs text-white/40 mt-1">
              Modeled returns computed from real <code className="text-[#ffb800] font-mono text-[11px]">/prospect_assessments</code> intake telemetry and actual conversion ratios.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={copyInvestorMemo}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-[#ffb800] text-black font-bold text-xs hover:bg-[#ffb800]/90 transition-all shadow-md"
            >
              {copiedMemo ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              <span>{copiedMemo ? 'Memo Copied to Clipboard!' : 'Copy Investor Memo'}</span>
            </button>
          </div>
        </div>

        {/* Spend Slider & Presets */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div className="lg:col-span-5 space-y-3">
            <div className="flex items-center justify-between">
              <label htmlFor="spend-input" className="text-xs font-semibold text-white/70">
                Modeled Ad Spend / Budget
              </label>
              <span className="text-base font-bold text-[#ffb800] font-mono">
                ${marketingSpend.toLocaleString()}
              </span>
            </div>
            <input
              id="spend-input"
              type="range"
              min="50"
              max="10000"
              step="50"
              value={marketingSpend}
              onChange={(e) => setMarketingSpend(Number(e.target.value))}
              className="w-full accent-[#ffb800] cursor-pointer"
            />
            <div className="flex items-center gap-2 pt-1">
              {[250, 500, 1000, 2500, 5000].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setMarketingSpend(preset)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-all ${
                    marketingSpend === preset
                      ? 'bg-[#ffb800]/20 text-[#ffb800] border border-[#ffb800]/40'
                      : 'bg-white/5 text-white/50 border border-white/5 hover:text-white'
                  }`}
                >
                  ${preset >= 1000 ? `${preset / 1000}k` : preset}
                </button>
              ))}
            </div>
          </div>

          {/* Real-time Computed Unit Acquisition Metrics */}
          <div className="lg:col-span-7 grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/5">
              <div className="text-[10px] font-semibold text-white/40 uppercase tracking-wider">Cost / Diagnostic</div>
              <div className="text-xl font-bold text-white mt-1">
                ${summary.totalAssessments > 0 ? (marketingSpend / summary.totalAssessments).toFixed(2) : '0.00'}
              </div>
              <div className="text-[10px] text-white/30 mt-0.5">Per finished intake</div>
            </div>

            <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/5">
              <div className="text-[10px] font-semibold text-[#4bd5ee] uppercase tracking-wider">Cost / Lead (CPL)</div>
              <div className="text-xl font-bold text-[#4bd5ee] mt-1">
                ${summary.emailCapturedCount > 0 ? (marketingSpend / summary.emailCapturedCount).toFixed(2) : '0.00'}
              </div>
              <div className="text-[10px] text-white/30 mt-0.5">Per verified email</div>
            </div>

            <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/5">
              <div className="text-[10px] font-semibold text-emerald-400 uppercase tracking-wider">Blended CAC</div>
              <div className="text-xl font-bold text-emerald-400 mt-1">
                ${summary.claimedAccountCount > 0 ? (marketingSpend / summary.claimedAccountCount).toFixed(2) : '0.00'}
              </div>
              <div className="text-[10px] text-white/30 mt-0.5">Per claimed account</div>
            </div>

            <div className="p-3.5 rounded-2xl bg-white/[0.02] border border-white/5">
              <div className="text-[10px] font-semibold text-amber-300 uppercase tracking-wider">Paid CAC (5% Up)</div>
              <div className="text-xl font-bold text-amber-300 mt-1">
                ${summary.claimedAccountCount > 0 ? (marketingSpend / (summary.claimedAccountCount * 0.05)).toFixed(2) : '0.00'}
              </div>
              <div className="text-[10px] text-white/30 mt-0.5">5% upgrade model</div>
            </div>
          </div>
        </div>
      </div>

      {/* Target LTV:CAC Multiplier Matrix across indii Tiers */}
      <div className="rounded-3xl border border-white/10 bg-[#0d0d0d] p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 border-b border-white/5 pb-3">
          <div>
            <h4 className="text-base font-bold text-white flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-[#ffb800]" />
              <span>indii Pricing Tiers & Return on Investment (LTV:CAC)</span>
            </h4>
            <p className="text-xs text-white/40 mt-0.5">
              SaaS Benchmark: &gt;3:1 is healthy, &gt;5:1 is exceptional. Multipliers evaluated against claimed member CAC.
            </p>
          </div>
          <span className="text-[11px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-1 rounded-full w-fit">
            Zero Revenue Churn Target
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Start Tier */}
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Start Tier</span>
              <span className="text-[11px] font-semibold text-[#ffb800]">$22 / mo</span>
            </div>
            <div className="text-[11px] text-white/40">12-Mo LTV: $264</div>
            <div className="pt-2 border-t border-white/5 flex items-baseline justify-between">
              <span className="text-[10px] uppercase font-semibold text-white/40">LTV:CAC Ratio</span>
              <span className="text-lg font-bold text-emerald-400">
                {summary.claimedAccountCount > 0
                  ? `${(264 / (marketingSpend / summary.claimedAccountCount)).toFixed(1)}x`
                  : '—'}
              </span>
            </div>
          </div>

          {/* Build Tier */}
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Build Tier</span>
              <span className="text-[11px] font-semibold text-[#ffb800]">$55 / mo</span>
            </div>
            <div className="text-[11px] text-white/40">18-Mo LTV: $990</div>
            <div className="pt-2 border-t border-white/5 flex items-baseline justify-between">
              <span className="text-[10px] uppercase font-semibold text-white/40">LTV:CAC Ratio</span>
              <span className="text-lg font-bold text-emerald-400">
                {summary.claimedAccountCount > 0
                  ? `${(990 / (marketingSpend / summary.claimedAccountCount)).toFixed(1)}x`
                  : '—'}
              </span>
            </div>
          </div>

          {/* Scale Tier */}
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white">Scale Tier</span>
              <span className="text-[11px] font-semibold text-[#ffb800]">$110 / mo</span>
            </div>
            <div className="text-[11px] text-white/40">24-Mo LTV: $2,640</div>
            <div className="pt-2 border-t border-white/5 flex items-baseline justify-between">
              <span className="text-[10px] uppercase font-semibold text-white/40">LTV:CAC Ratio</span>
              <span className="text-lg font-bold text-emerald-400">
                {summary.claimedAccountCount > 0
                  ? `${(2640 / (marketingSpend / summary.claimedAccountCount)).toFixed(1)}x`
                  : '—'}
              </span>
            </div>
          </div>

          {/* Founding Owner */}
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-[#ffb800]/20 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#ffb800]">Founding Owner</span>
              <span className="text-[11px] font-semibold text-[#ffb800]">$2,500 Once</span>
            </div>
            <div className="text-[11px] text-white/40">Immediate Cash Inflow</div>
            <div className="pt-2 border-t border-white/5 flex items-baseline justify-between">
              <span className="text-[10px] uppercase font-semibold text-white/40">LTV:CAC Ratio</span>
              <span className="text-lg font-bold text-[#ffb800]">
                {summary.claimedAccountCount > 0
                  ? `${(2500 / (marketingSpend / summary.claimedAccountCount)).toFixed(1)}x`
                  : '—'}
              </span>
            </div>
          </div>
        </div>

        {/* Explanatory Advantage Callout */}
        <div className="p-4 rounded-2xl bg-gradient-to-r from-amber-500/10 via-black to-transparent border border-[#ffb800]/20 text-xs text-white/80 leading-relaxed">
          <span className="font-bold text-[#ffb800]">The Diagnostic Wedge Advantage: </span>
          Traditional music tech B2C apps spend $40–$80 per raw app install with only ~1.5% conversion to paid ($2,600+ true paid CAC).
          indii flips the model: artists complete the Artist Passport diagnostic to inspect their catalog, identify missing PRO/MLC royalties,
          and receive personalized career blueprints. The friction is high value, capturing high-intent leads at a fraction of industry acquisition costs.
        </div>
      </div>

      {/* Funnel Conversion Waterfall */}
      <div className="rounded-3xl border border-white/10 bg-[#0d0d0d] p-6 space-y-4">
        <h4 className="text-base font-bold text-white flex items-center gap-2">
          <BarChart3 className="w-4 h-4 text-[#4bd5ee]" />
          <span>Funnel Drop-Off & Conversion Waterfall</span>
        </h4>

        <div className="grid grid-cols-1 md:grid-cols-5 gap-3">
          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="text-[10px] font-semibold text-white/40 uppercase">1. Completed Funnels</div>
            <div className="text-2xl font-bold text-white">{summary.totalAssessments}</div>
            <div className="text-xs text-white/60">100% of diagnostic intake</div>
            <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
              <div className="bg-white h-full w-full" />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="text-[10px] font-semibold text-[#4bd5ee] uppercase">2. Emails Captured</div>
            <div className="text-2xl font-bold text-[#4bd5ee]">{summary.emailCapturedCount}</div>
            <div className="text-xs text-[#4bd5ee]/80">
              {summary.conversionRates?.emailCaptureRate ?? (summary.totalAssessments > 0 ? Math.round((summary.emailCapturedCount / summary.totalAssessments) * 100) : 0)}% conversion
            </div>
            <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-[#4bd5ee] h-full"
                style={{
                  width: `${summary.conversionRates?.emailCaptureRate ?? (summary.totalAssessments > 0 ? Math.round((summary.emailCapturedCount / summary.totalAssessments) * 100) : 0)}%`,
                }}
              />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="text-[10px] font-semibold text-amber-300 uppercase">3. Copy Requested</div>
            <div className="text-2xl font-bold text-amber-300">{summary.assessmentCopyRequestedCount}</div>
            <div className="text-xs text-amber-300/80">
              {summary.conversionRates?.copyRequestRate ?? (summary.totalAssessments > 0 ? Math.round((summary.assessmentCopyRequestedCount / summary.totalAssessments) * 100) : 0)}% conversion
            </div>
            <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-amber-300 h-full"
                style={{
                  width: `${summary.conversionRates?.copyRequestRate ?? (summary.totalAssessments > 0 ? Math.round((summary.assessmentCopyRequestedCount / summary.totalAssessments) * 100) : 0)}%`,
                }}
              />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="text-[10px] font-semibold text-emerald-400 uppercase">4. Claimed Accounts</div>
            <div className="text-2xl font-bold text-emerald-400">{summary.claimedAccountCount}</div>
            <div className="text-xs text-emerald-400/80">
              {summary.conversionRates?.accountClaimRate ?? (summary.totalAssessments > 0 ? Math.round((summary.claimedAccountCount / summary.totalAssessments) * 100) : 0)}% conversion
            </div>
            <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-emerald-400 h-full"
                style={{
                  width: `${summary.conversionRates?.accountClaimRate ?? (summary.totalAssessments > 0 ? Math.round((summary.claimedAccountCount / summary.totalAssessments) * 100) : 0)}%`,
                }}
              />
            </div>
          </div>

          <div className="p-4 rounded-2xl bg-white/[0.02] border border-white/5 space-y-2">
            <div className="text-[10px] font-semibold text-rose-400 uppercase">5. Rights Gaps Identified</div>
            <div className="text-2xl font-bold text-rose-400">{summary.rightsGapsCount}</div>
            <div className="text-xs text-rose-400/80">
              {summary.conversionRates?.rightsGapRate ?? (summary.totalAssessments > 0 ? Math.round((summary.rightsGapsCount / summary.totalAssessments) * 100) : 0)}% of prospects
            </div>
            <div className="w-full bg-white/10 h-1.5 rounded-full overflow-hidden">
              <div
                className="bg-rose-400 h-full"
                style={{
                  width: `${summary.conversionRates?.rightsGapRate ?? (summary.totalAssessments > 0 ? Math.round((summary.rightsGapsCount / summary.totalAssessments) * 100) : 0)}%`,
                }}
              />
            </div>
          </div>
        </div>
      </div>

      <section className="rounded-xl border border-white/10 p-5" aria-label="Now what campaign performance">
        <h3 className="font-bold text-[#ffb800]">Now what? — situation performance</h3>
        <p className="mt-2 text-xs text-white/50">Assessment counts and claimed accounts. Claimed accounts do not establish verified email or Studio activation.</p>
        <div className="overflow-x-auto"><table className="mt-4 w-full text-left text-sm">
          <thead><tr><th>Situation</th><th>Assessments</th><th>Emails</th><th>Report requests</th><th>Claims</th></tr></thead>
          <tbody>{Object.entries(summary.campaignAttribution || {}).map(([entry, stats]) => <tr key={entry}><td className="py-2">{entry}</td><td>{stats.total}</td><td>{stats.emails}</td><td>{stats.copyRequested}</td><td>{stats.claimed}</td></tr>)}</tbody>
        </table></div>
        {!Object.keys(summary.campaignAttribution || {}).length && <p className="mt-3 text-sm text-white/50">No campaign assessments recorded yet.</p>}
      </section>

      {/* Acquisition Channel Attribution Breakdown */}
      <div className="rounded-3xl border border-white/10 bg-[#0d0d0d] p-6 space-y-4">
        <h4 className="text-base font-bold text-white flex items-center gap-2">
          <Compass className="w-4 h-4 text-[#ffb800]" />
          <span>Channel Attribution & Intake Source Performance</span>
        </h4>

        {(!summary.channelAttribution || Object.keys(summary.channelAttribution).length === 0) ? (
          <p className="text-xs text-white/40 italic">No attribution sources recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-white/5 text-[10px] font-bold uppercase tracking-wider text-white/40">
                <tr>
                  <th className="py-2.5 px-3">Acquisition Channel</th>
                  <th className="py-2.5 px-3">Total Visitors</th>
                  <th className="py-2.5 px-3">Emails Captured</th>
                  <th className="py-2.5 px-3">Copy Requested</th>
                  <th className="py-2.5 px-3">Claimed Accounts</th>
                  <th className="py-2.5 px-3">Rights Gaps</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {Object.entries(summary.channelAttribution).map(([source, stats]) => {
                  const emailPct = stats.total > 0 ? Math.round((stats.emails / stats.total) * 100) : 0;
                  const claimPct = stats.total > 0 ? Math.round((stats.claimed / stats.total) * 100) : 0;
                  return (
                    <tr key={source} className="hover:bg-white/[0.02]">
                      <td className="py-3 px-3 font-semibold text-white/90">
                        <span className="font-mono text-[#ffb800]">{source}</span>
                      </td>
                      <td className="py-3 px-3 text-white/70">{stats.total}</td>
                      <td className="py-3 px-3 text-[#4bd5ee]">
                        {stats.emails} <span className="text-[10px] text-white/40">({emailPct}%)</span>
                      </td>
                      <td className="py-3 px-3 text-amber-300">{stats.copyRequested}</td>
                      <td className="py-3 px-3 text-emerald-400">
                        {stats.claimed} <span className="text-[10px] text-white/40">({claimPct}%)</span>
                      </td>
                      <td className="py-3 px-3 text-rose-300">{stats.rightsGaps}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
