import { CheckCircle2, Clock, FileText, History, Mail, MailCheck, ShieldAlert } from 'lucide-react';
import { FOLLOW_UP_STATUSES, type ProspectAssessment } from './prospectsModel';

interface ProspectsRosterTableProps {
  /** The prospects that pass the current search and filters. */
  filteredProspects: ProspectAssessment[];
  openDetailDrawer: (prospect: ProspectAssessment) => Promise<void>;
  openComposeModal: (prospect: ProspectAssessment, templateId?: string) => void;
}

/** The prospect assessment roster: one row per assessment with its answers, follow-up status and actions. */
export function ProspectsRosterTable({ filteredProspects, openDetailDrawer, openComposeModal }: ProspectsRosterTableProps) {
  return (
    <div className="overflow-hidden rounded-3xl border border-white/5 bg-[#0d0d0d]">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-b border-white/5 bg-white/[0.02]">
              <th className="px-5 py-3.5 text-[10px] font-bold uppercase tracking-wider text-white/40">Artist & Contact</th>
              <th className="px-5 py-3.5 text-[10px] font-bold uppercase tracking-wider text-white/40">Profile & Genre</th>
              <th className="px-5 py-3.5 text-[10px] font-bold uppercase tracking-wider text-white/40">Royalties & Rights</th>
              <th className="px-5 py-3.5 text-[10px] font-bold uppercase tracking-wider text-white/40">Distributor & Release</th>
              <th className="px-5 py-3.5 text-[10px] font-bold uppercase tracking-wider text-white/40">Account Claim</th>
              <th className="px-5 py-3.5 text-[10px] font-bold uppercase tracking-wider text-white/40">Follow-Up</th>
              <th className="px-5 py-3.5 text-[10px] font-bold uppercase tracking-wider text-white/40 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {filteredProspects.map((p) => {
              const statusObj =
                FOLLOW_UP_STATUSES.find((s) => s.id === (p.followUpStatus || 'not_contacted')) ||
                FOLLOW_UP_STATUSES[0];

              return (
                <tr key={p.id} className="transition-colors hover:bg-white/[0.02]">
                  {/* Artist & Email */}
                  <td className="px-5 py-4">
                    <div className="flex flex-col gap-1">
                      <div className="font-semibold text-sm text-white/90">
                        {p.artistName || <span className="text-white/40 italic">Anonymous Artist</span>}
                      </div>
                      {p.email ? (
                        <div className="flex items-center gap-1.5 text-xs text-[#4bd5ee]">
                          <Mail className="w-3 h-3 shrink-0" />
                          <span className="font-mono">{p.email}</span>
                        </div>
                      ) : (
                        <div className="text-[11px] text-white/30 italic">No email provided</div>
                      )}

                      <div className="flex flex-wrap items-center gap-1 mt-0.5">
                        {p.assessmentConsent && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[9px] font-bold bg-amber-400/10 text-amber-300 border border-amber-400/30">
                            <MailCheck className="w-2.5 h-2.5" />
                            Copy Requested
                          </span>
                        )}
                        {p.marketingConsent && (
                          <span className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-purple-400/10 text-purple-300 border border-purple-400/30">
                            Opt-in
                          </span>
                        )}
                        <span className="text-[10px] text-white/30 flex items-center gap-1 ml-1">
                          <Clock className="w-2.5 h-2.5" />
                          {p.createdAt ? new Date(p.createdAt).toLocaleDateString() : 'Recent'}
                        </span>
                      </div>

                      {p.notes && (
                        <div
                          className="mt-1 flex items-center gap-1 text-[11px] text-white/40 truncate max-w-xs"
                          title={p.notes}
                        >
                          <FileText className="w-3 h-3 text-[#ffb800] shrink-0" />
                          <span className="truncate">{p.notes}</span>
                        </div>
                      )}
                    </div>
                  </td>

                  {/* Profile & Genre */}
                  <td className="px-5 py-4">
                    <div className="flex flex-col gap-1">
                      <span className="text-xs font-semibold text-white/80">{p.genre}</span>
                      <span className="text-[10px] text-white/40 uppercase tracking-wider font-mono">
                        Stage: {p.careerStage}
                      </span>
                      {p.goals && p.goals.length > 0 && (
                        <div className="text-[10px] text-white/50 truncate max-w-[180px]" title={p.goals.join(', ')}>
                          🎯 {p.goals.join(', ')}
                        </div>
                      )}
                    </div>
                  </td>

                  {/* Royalties & Rights Status */}
                  <td className="px-5 py-4">
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-white/40 text-[10px]">PRO:</span>
                        <span className={`font-semibold ${p.proAffiliation === 'None' || p.proAffiliation === 'Unsure' ? 'text-amber-400' : 'text-white/80'}`}>
                          {p.proAffiliation}
                        </span>
                      </div>
                      <div className="flex items-center gap-2 text-xs">
                        <span className="text-white/40 text-[10px]">MLC:</span>
                        <span className={`font-semibold ${p.mlcRegistered === 'No' || p.mlcRegistered === 'Unsure' ? 'text-rose-400' : 'text-white/80'}`}>
                          {p.mlcRegistered === 'Yes' ? 'Registered' : 'Not Registered'}
                        </span>
                      </div>

                      {p.rightsGaps.length > 0 && (
                        <div className="mt-1 flex items-center gap-1 text-[10px] font-bold text-rose-400 bg-rose-500/10 px-1.5 py-0.5 rounded border border-rose-500/20 w-fit">
                          <ShieldAlert className="w-3 h-3" />
                          <span>{p.rightsGaps.length} Rights Gap{p.rightsGaps.length === 1 ? '' : 's'}</span>
                        </div>
                      )}
                    </div>
                  </td>

                  {/* Distributor & Release Window */}
                  <td className="px-5 py-4">
                    <div className="flex flex-col gap-1 text-xs">
                      <div className="text-white/80 font-medium">
                        {p.distributor === 'None' ? (
                          <span className="text-white/40 italic">None active</span>
                        ) : (
                          p.distributor
                        )}
                      </div>
                      <div className="text-[10px] text-white/40">
                        Release: {p.releaseStatus}
                      </div>
                    </div>
                  </td>

                  {/* Account Claim Status */}
                  <td className="px-5 py-4">
                    {p.claimedByUid ? (
                      <div className="flex flex-col gap-0.5">
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 w-fit">
                          <CheckCircle2 className="w-3 h-3" />
                          Claimed Member
                        </span>
                        <span className="font-mono text-[9px] text-white/30 truncate max-w-[120px]" title={p.claimedByUid}>
                          UID: {p.claimedByUid}
                        </span>
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-[10px] font-bold bg-white/5 text-white/40 border border-white/10 w-fit">
                        Unclaimed Lead
                      </span>
                    )}
                  </td>

                  {/* Follow-up status */}
                  <td className="px-5 py-4">
                    <div className="flex flex-col gap-1">
                      <span className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[10px] font-semibold w-fit ${statusObj.color}`}>
                        <span className="h-1.5 w-1.5 rounded-full bg-current" />
                        {statusObj.label}
                      </span>
                      {p.contactCount > 0 && (
                        <span className="text-[10px] text-white/40">
                          {p.contactCount} contact{p.contactCount === 1 ? '' : 's'}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* Actions */}
                  <td className="px-5 py-4 text-right">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => void openDetailDrawer(p)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-white/5 px-2.5 py-1 text-xs font-medium text-white/80 transition hover:border-[#ffb800]/50 hover:bg-[#ffb800]/10 hover:text-[#ffb800]"
                        title="View diagnostic details & private CRM notes"
                      >
                        <History className="h-3 w-3 text-[#ffb800]" />
                        CRM
                      </button>
                      {p.email ? (
                        <button
                          type="button"
                          onClick={() => openComposeModal(p)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#4bd5ee]/30 bg-[#4bd5ee]/10 px-2.5 py-1 text-xs font-medium text-[#4bd5ee] transition hover:bg-[#4bd5ee]/20"
                          title={`Direct email to ${p.email}`}
                        >
                          <Mail className="h-3 w-3" />
                          Email
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled
                          className="inline-flex items-center gap-1.5 rounded-lg border border-white/5 bg-white/[0.02] px-2.5 py-1 text-xs font-medium text-white/20 cursor-not-allowed"
                          title="No email address was provided by this visitor"
                        >
                          <Mail className="h-3 w-3" />
                          No Email
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
