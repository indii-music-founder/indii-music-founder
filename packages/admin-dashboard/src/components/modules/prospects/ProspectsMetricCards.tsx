import { FileSpreadsheet, Mail, MailCheck, ShieldAlert, ShieldCheck } from 'lucide-react';
import type { ProspectsSummary } from './prospectsModel';

interface ProspectsMetricCardsProps {
  summary: ProspectsSummary;
}

/** The five headline counts: assessments, emails captured, copies requested, rights gaps and claimed accounts. */
export function ProspectsMetricCards({ summary }: ProspectsMetricCardsProps) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
      <div className="p-5 rounded-2xl bg-[#0d0d0d] border border-white/5">
        <div className="flex items-center gap-2 text-white/40 text-xs font-semibold mb-1">
          <FileSpreadsheet className="w-3.5 h-3.5 text-[#ffb800]" />
          <span>Assessments</span>
        </div>
        <div className="text-2xl font-bold text-white">{summary.totalAssessments}</div>
        <div className="text-[11px] text-white/30 mt-0.5">Completed funnels</div>
      </div>

      <div className="p-5 rounded-2xl bg-[#0d0d0d] border border-white/5">
        <div className="flex items-center gap-2 text-white/40 text-xs font-semibold mb-1">
          <Mail className="w-3.5 h-3.5 text-[#4bd5ee]" />
          <span>Emails Captured</span>
        </div>
        <div className="text-2xl font-bold text-[#4bd5ee]">{summary.emailCapturedCount}</div>
        <div className="text-[11px] text-white/30 mt-0.5">
          {summary.totalAssessments > 0
            ? `${Math.round((summary.emailCapturedCount / summary.totalAssessments) * 100)}% lead capture`
            : '0% lead capture'}
        </div>
      </div>

      <div className="p-5 rounded-2xl bg-[#0d0d0d] border border-white/5">
        <div className="flex items-center gap-2 text-white/40 text-xs font-semibold mb-1">
          <MailCheck className="w-3.5 h-3.5 text-amber-400" />
          <span>Copy Requested</span>
        </div>
        <div className="text-2xl font-bold text-amber-300">{summary.assessmentCopyRequestedCount}</div>
        <div className="text-[11px] text-white/30 mt-0.5">Waiting for diagnostic</div>
      </div>

      <div className="p-5 rounded-2xl bg-[#0d0d0d] border border-white/5">
        <div className="flex items-center gap-2 text-white/40 text-xs font-semibold mb-1">
          <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
          <span>Rights Gaps</span>
        </div>
        <div className="text-2xl font-bold text-rose-300">{summary.rightsGapsCount}</div>
        <div className="text-[11px] text-white/30 mt-0.5">Missing PRO or MLC</div>
      </div>

      <div className="p-5 rounded-2xl bg-[#0d0d0d] border border-white/5 col-span-2 md:col-span-1">
        <div className="flex items-center gap-2 text-white/40 text-xs font-semibold mb-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          <span>Claimed UIDs</span>
        </div>
        <div className="text-2xl font-bold text-emerald-400">{summary.claimedAccountCount}</div>
        <div className="text-[11px] text-white/30 mt-0.5">Created member account</div>
      </div>
    </div>
  );
}
