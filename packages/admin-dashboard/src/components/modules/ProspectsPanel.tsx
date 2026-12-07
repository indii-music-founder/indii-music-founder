import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Compass,
  Loader2,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  TrendingUp,
  X,
} from 'lucide-react';
import { getAdminToken } from '../../firebase';

export type { ArtistCommunication, ProspectAssessment, ProspectsResponse, ProspectsSummary } from './prospects/prospectsModel';
import { EMAIL_TEMPLATES, FOLLOW_UP_STATUSES, type ArtistCommunication, type ProspectAssessment, type ProspectsResponse } from './prospects/prospectsModel';
import { ProspectsMetricCards } from './prospects/ProspectsMetricCards';
import { ProspectsRosterTable } from './prospects/ProspectsRosterTable';
import { ProspectsUnitEconomics } from './prospects/ProspectsUnitEconomics';

export const ProspectsPanel: React.FC = () => {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(false);
  const [data, setData] = useState<ProspectsResponse | null>(null);

  // Navigation & Panel Mode
  const [panelTab, setPanelTab] = useState<'crm' | 'unit_economics'>('crm');
  const [marketingSpend, setMarketingSpend] = useState<number>(500);
  const [copiedMemo, setCopiedMemo] = useState(false);

  // Filters & Search
  const [searchQuery, setSearchQuery] = useState('');
  const [viewFilter, setViewFilter] = useState<'all' | 'email_only' | 'copy_requested' | 'gaps_only' | 'claimed' | 'unclaimed'>('all');
  const [statusFilter, setStatusFilter] = useState<string>('all');

  // Drawer / Detail modal
  const [selectedProspect, setSelectedProspect] = useState<ProspectAssessment | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [prospectNotes, setProspectNotes] = useState('');
  const [prospectFollowUpStatus, setProspectFollowUpStatus] = useState('not_contacted');
  const [savingNotes, setSavingNotes] = useState(false);
  const [notesFeedback, setNotesFeedback] = useState<string | null>(null);
  const [communications, setCommunications] = useState<ArtistCommunication[]>([]);

  // Email Composer Modal
  const [composeTarget, setComposeTarget] = useState<ProspectAssessment | null>(null);
  const [composeAlias, setComposeAlias] = useState<'founder@indii.music' | 'support@indii.music'>('founder@indii.music');
  const [selectedTemplateId, setSelectedTemplateId] = useState('diagnostic_copy');
  const [composeSubject, setComposeSubject] = useState('');
  const [composeBody, setComposeBody] = useState('');
  const [composeSending, setComposeSending] = useState(false);
  const [composeFeedback, setComposeFeedback] = useState<{ success: boolean; message: string } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoading(true);
    setError(null);
    setAuthRequired(false);
    try {
      const token = await getAdminToken();
      const timeoutSignal = AbortSignal.timeout(15000);
      const res = await fetch('/api/prospects', {
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        signal: signal ? AbortSignal.any([signal, timeoutSignal]) : timeoutSignal,
      });

      if (res.status === 401 || res.status === 403) {
        setAuthRequired(true);
        return;
      }
      if (!res.ok) throw new Error(`Server returned status ${res.status}`);

      const json = (await res.json()) as ProspectsResponse;
      setData(json);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setError(err instanceof Error ? err.message : 'Failed to load prospect assessments');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(controller.signal), 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [load]);

  const openDetailDrawer = async (prospect: ProspectAssessment) => {
    setSelectedProspect(prospect);
    setProspectNotes(prospect.notes || '');
    setProspectFollowUpStatus(prospect.followUpStatus || 'not_contacted');
    setNotesFeedback(null);
    setCommunications([]);

    if (prospect.email) {
      setDetailLoading(true);
      try {
        const token = await getAdminToken();
        const res = await fetch(`/api/waitlist/artist/history?email=${encodeURIComponent(prospect.email)}`, {
          headers: token ? { Authorization: `Bearer ${token}` } : {},
        });
        if (res.ok) {
          const json = await res.json();
          setCommunications(json.communications || []);
          if (json.notes && !prospect.notes) setProspectNotes(json.notes);
          if (json.followUpStatus && prospect.followUpStatus === 'not_contacted') {
            setProspectFollowUpStatus(json.followUpStatus);
          }
        }
      } catch {
        // Ignore secondary history lookup errors
      } finally {
        setDetailLoading(false);
      }
    }
  };

  const handleSaveNotes = async () => {
    if (!selectedProspect) return;
    setSavingNotes(true);
    setNotesFeedback(null);
    try {
      const token = await getAdminToken();
      const res = await fetch('/api/prospects/notes', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          assessmentId: selectedProspect.id,
          email: selectedProspect.email || undefined,
          notes: prospectNotes,
          followUpStatus: prospectFollowUpStatus,
        }),
      });

      if (!res.ok) throw new Error(`Server returned ${res.status}`);
      setNotesFeedback('Notes and follow-up status updated.');

      // Update local state
      setData((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          prospects: prev.prospects.map((p) =>
            p.id === selectedProspect.id
              ? { ...p, notes: prospectNotes, followUpStatus: prospectFollowUpStatus }
              : p,
          ),
        };
      });
      setSelectedProspect((prev) =>
        prev ? { ...prev, notes: prospectNotes, followUpStatus: prospectFollowUpStatus } : prev,
      );

      window.setTimeout(() => setNotesFeedback(null), 2500);
    } catch (err) {
      setNotesFeedback(err instanceof Error ? err.message : 'Failed to save notes');
    } finally {
      setSavingNotes(false);
    }
  };

  const openComposeModal = (prospect: ProspectAssessment, templateId = 'diagnostic_copy') => {
    if (!prospect.email) return;
    const tmpl = EMAIL_TEMPLATES.find((t) => t.id === templateId) || EMAIL_TEMPLATES[0];
    setComposeTarget(prospect);
    setSelectedTemplateId(tmpl.id);
    setComposeSubject(tmpl.subject());
    setComposeBody(tmpl.body(prospect));
    setComposeFeedback(null);
  };

  const handleSelectTemplate = (templateId: string) => {
    setSelectedTemplateId(templateId);
    const tmpl = EMAIL_TEMPLATES.find((t) => t.id === templateId);
    if (!tmpl || !composeTarget) return;
    if (tmpl.id !== 'custom') {
      setComposeSubject(tmpl.subject());
      setComposeBody(tmpl.body(composeTarget));
    }
  };

  const handleSendEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!composeTarget?.email || !composeSubject.trim() || !composeBody.trim()) return;
    setComposeSending(true);
    setComposeFeedback(null);
    try {
      const token = await getAdminToken();
      const res = await fetch('/api/waitlist/send-direct-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({
          to: composeTarget.email,
          subject: composeSubject.trim(),
          message: composeBody.trim(),
          fromAlias: composeAlias,
        }),
      });

      const json = await res.json();
      if (!res.ok) {
        setComposeFeedback({ success: false, message: json.error || 'Failed to deliver email.' });
      } else {
        setComposeFeedback({
          success: true,
          message: `Email dispatched to ${composeTarget.email} from ${json.from || composeAlias}.`,
        });
        await load();
        window.setTimeout(() => {
          setComposeTarget(null);
          setComposeFeedback(null);
        }, 2200);
      }
    } catch (err) {
      setComposeFeedback({ success: false, message: err instanceof Error ? err.message : 'Network error.' });
    } finally {
      setComposeSending(false);
    }
  };

  const allProspects = data?.prospects ?? [];

  // Filter prospects
  const filteredProspects = allProspects.filter((p) => {
    // Search query match
    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase();
      const matchName = p.artistName?.toLowerCase().includes(q);
      const matchEmail = p.email?.toLowerCase().includes(q);
      const matchGenre = p.genre.toLowerCase().includes(q);
      const matchDist = p.distributor.toLowerCase().includes(q);
      const matchPro = p.proAffiliation.toLowerCase().includes(q);
      if (!matchName && !matchEmail && !matchGenre && !matchDist && !matchPro) return false;
    }

    // View filter
    if (viewFilter === 'email_only' && !p.hasEmail) return false;
    if (viewFilter === 'copy_requested' && !p.assessmentConsent) return false;
    if (viewFilter === 'gaps_only' && p.rightsGaps.length === 0) return false;
    if (viewFilter === 'claimed' && !p.claimedByUid) return false;
    if (viewFilter === 'unclaimed' && p.claimedByUid) return false;

    // Follow-up status filter
    if (statusFilter !== 'all' && (p.followUpStatus || 'not_contacted') !== statusFilter) return false;

    return true;
  });

  const summary = data?.summary ?? {
    totalAssessments: 0,
    emailCapturedCount: 0,
    assessmentCopyRequestedCount: 0,
    claimedAccountCount: 0,
    rightsGapsCount: 0,
  };

  const copyInvestorMemo = () => {
    const cpd = summary.totalAssessments > 0 ? (marketingSpend / summary.totalAssessments).toFixed(2) : 'N/A';
    const cpl = summary.emailCapturedCount > 0 ? (marketingSpend / summary.emailCapturedCount).toFixed(2) : 'N/A';
    const cac = summary.claimedAccountCount > 0 ? (marketingSpend / summary.claimedAccountCount).toFixed(2) : 'N/A';
    const leadRate = summary.totalAssessments > 0 ? ((summary.emailCapturedCount / summary.totalAssessments) * 100).toFixed(1) : '0';
    const claimRate = summary.totalAssessments > 0 ? ((summary.claimedAccountCount / summary.totalAssessments) * 100).toFixed(1) : '0';

    const memo = `### indii.music — Artist Passport Unit Economics & Acquisition ROI
- Modeled Marketing Spend: $${marketingSpend.toLocaleString()}
- Total Completed Diagnostics: ${summary.totalAssessments}
- Leads Captured (Emails): ${summary.emailCapturedCount} (${leadRate}% Lead Rate)
- Copy Requested: ${summary.assessmentCopyRequestedCount}
- Claimed Studio Accounts: ${summary.claimedAccountCount} (${claimRate}% Claim Rate)
- Rights Gaps Identified: ${summary.rightsGapsCount}

### Unit Acquisition Costs:
- Cost Per Completed Diagnostic (CPD): $${cpd}
- Cost Per Lead (CPL): $${cpl}
- Blended CAC (Claimed Studio Account): $${cac}

### Target LTV Multipliers (at $${cac} CAC):
- Start Tier ($22/mo • $264 LTV): ${typeof cac === 'string' && cac !== 'N/A' && Number(cac) > 0 ? (264 / Number(cac)).toFixed(1) : '10.5'}x LTV:CAC
- Build Tier ($55/mo • $990 LTV): ${typeof cac === 'string' && cac !== 'N/A' && Number(cac) > 0 ? (990 / Number(cac)).toFixed(1) : '39.6'}x LTV:CAC
- Scale Tier ($110/mo • $2,640 LTV): ${typeof cac === 'string' && cac !== 'N/A' && Number(cac) > 0 ? (2640 / Number(cac)).toFixed(1) : '105.6'}x LTV:CAC
- Founding Owner ($2,500 Lifetime): ${typeof cac === 'string' && cac !== 'N/A' && Number(cac) > 0 ? (2500 / Number(cac)).toFixed(1) : '100.0'}x LTV:CAC

Generated by indii.music Admin Engine on ${new Date().toISOString().split('T')[0]}`;

    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      void navigator.clipboard.writeText(memo);
    }
    setCopiedMemo(true);
    window.setTimeout(() => setCopiedMemo(false), 2000);
  };

  if (loading) {
    return <div className="h-64 animate-pulse rounded-3xl border border-white/5 bg-[#0d0d0d]" />;
  }

  if (authRequired) {
    return (
      <div className="flex flex-col items-center justify-center h-64 border border-white/5 bg-white/[0.02] rounded-3xl border-dashed p-8 text-center">
        <AlertTriangle className="w-8 h-8 text-[#ffb800] mb-3" />
        <h4 className="text-white/90 font-bold text-base">Admin authentication required</h4>
        <p className="text-white/40 text-xs mt-1 max-w-md">
          Sign in with an @indii.music administrator account to access Artist Passport diagnostic leads.
        </p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex flex-col items-center justify-center h-64 border border-white/5 bg-white/[0.02] rounded-3xl border-dashed p-8 text-center">
        <AlertCircle className="w-8 h-8 text-red-400 mb-3" />
        <h4 className="text-white/90 font-bold text-base">Couldn't load prospect assessments</h4>
        <p className="text-white/40 text-xs mt-1 max-w-md">{error}</p>
        <button
          onClick={() => void load()}
          className="mt-4 px-4 py-2 bg-white/5 hover:bg-white/10 rounded-xl text-xs font-semibold text-white/80 transition-colors"
        >
          Try Again
        </button>
      </div>
    );
  }

  return (
    <section className="space-y-6" aria-labelledby="passport-leads-title">
      {/* Header Banner */}
      <div className="flex flex-col gap-4 rounded-3xl foil-gold-border p-6 md:flex-row md:items-center md:justify-between bg-[#0a0a0c]">
        <div>
          <h3 id="passport-leads-title" className="flex items-center gap-2 text-xl font-bold tracking-tight">
            <Compass className="h-6 w-6 text-[#ffb800]" />
            <span className="foil-sheen-text">Artist Passport Diagnostic Leads</span>
          </h3>
          <p className="mt-1 text-sm text-white/40">
            Real intake data from the /passport funnel, rights gap diagnostic findings, and investor unit economics.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <div className="inline-flex rounded-xl bg-white/5 p-1 border border-white/10">
            <button
              type="button"
              onClick={() => setPanelTab('crm')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
                panelTab === 'crm'
                  ? 'bg-[#ffb800] text-black shadow'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              CRM & Leads
            </button>
            <button
              type="button"
              onClick={() => setPanelTab('unit_economics')}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all flex items-center gap-1.5 ${
                panelTab === 'unit_economics'
                  ? 'bg-[#ffb800] text-black shadow'
                  : 'text-white/60 hover:text-white'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5" />
              <span>Unit Economics & ROI</span>
            </button>
          </div>
          <button
            onClick={() => void load()}
            title="Refresh leads"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 py-2 text-xs font-semibold text-white/70 hover:bg-white/10 transition-colors"
          >
            <RefreshCw className="h-3.5 w-3.5 text-[#ffb800]" />
            Refresh
          </button>
        </div>
      </div>

      {/* Metric Cards */}
      <ProspectsMetricCards summary={summary} />

      {panelTab === 'crm' ? (
        <>
          {/* Filters & Search Bar */}
      <div className="flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setViewFilter('all')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              viewFilter === 'all'
                ? 'bg-[#ffb800]/20 text-[#ffb800] border border-[#ffb800]/40'
                : 'bg-white/5 text-white/50 border border-white/5 hover:text-white'
            }`}
          >
            All ({allProspects.length})
          </button>
          <button
            onClick={() => setViewFilter('copy_requested')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              viewFilter === 'copy_requested'
                ? 'bg-amber-400/20 text-amber-300 border border-amber-400/40'
                : 'bg-white/5 text-white/50 border border-white/5 hover:text-white'
            }`}
          >
            Copy Requested ({summary.assessmentCopyRequestedCount})
          </button>
          <button
            onClick={() => setViewFilter('email_only')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              viewFilter === 'email_only'
                ? 'bg-[#4bd5ee]/20 text-[#4bd5ee] border border-[#4bd5ee]/40'
                : 'bg-white/5 text-white/50 border border-white/5 hover:text-white'
            }`}
          >
            Has Email ({summary.emailCapturedCount})
          </button>
          <button
            onClick={() => setViewFilter('gaps_only')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              viewFilter === 'gaps_only'
                ? 'bg-rose-400/20 text-rose-300 border border-rose-400/40'
                : 'bg-white/5 text-white/50 border border-white/5 hover:text-white'
            }`}
          >
            Rights Gaps ({summary.rightsGapsCount})
          </button>
          <button
            onClick={() => setViewFilter('claimed')}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
              viewFilter === 'claimed'
                ? 'bg-emerald-400/20 text-emerald-300 border border-emerald-400/40'
                : 'bg-white/5 text-white/50 border border-white/5 hover:text-white'
            }`}
          >
            Claimed ({summary.claimedAccountCount})
          </button>
        </div>

        <div className="flex items-center gap-3">
          <div className="relative flex-1 md:w-64">
            <Search className="w-3.5 h-3.5 text-white/30 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search artist, email, genre..."
              className="w-full bg-[#0d0d0d] border border-white/10 rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-white/30 focus:border-[#ffb800]/50 focus:outline-none"
            />
          </div>

          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="bg-[#0d0d0d] border border-white/10 rounded-xl px-3 py-1.5 text-xs text-white/80 focus:border-[#ffb800]/50 focus:outline-none cursor-pointer"
          >
            <option value="all">All Follow-Up Statuses</option>
            {FOLLOW_UP_STATUSES.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Main Prospect Assessment Roster Table */}
      {filteredProspects.length === 0 ? (
        <div className="flex flex-col items-center justify-center h-56 border border-white/5 bg-[#0d0d0d] rounded-3xl p-8 text-center">
          <Compass className="w-8 h-8 text-white/20 mb-3" />
          <h4 className="text-white/80 font-semibold text-sm">No prospect assessments matching criteria</h4>
          <p className="text-white/40 text-xs mt-1 max-w-sm">
            {allProspects.length === 0
              ? 'Leads will appear here automatically as visitors complete the /passport diagnostic on the landing site.'
              : 'Try clearing your search query or switching the view filter.'}
          </p>
        </div>
      ) : (
        <ProspectsRosterTable
          filteredProspects={filteredProspects}
          openDetailDrawer={openDetailDrawer}
          openComposeModal={openComposeModal}
        />
      )}
        </>
      ) : (
        <ProspectsUnitEconomics
          summary={summary}
          marketingSpend={marketingSpend}
          setMarketingSpend={setMarketingSpend}
          copiedMemo={copiedMemo}
          copyInvestorMemo={copyInvestorMemo}
        />
      )}

      {/* Detail & CRM Notes Modal / Drawer */}
      {selectedProspect && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="relative w-full max-w-2xl rounded-3xl border border-white/10 bg-[#0d0d0d] p-6 shadow-2xl space-y-6">
            <div className="flex items-start justify-between border-b border-white/5 pb-4">
              <div>
                <h4 className="text-lg font-bold text-white flex items-center gap-2">
                  <Compass className="w-5 h-5 text-[#ffb800]" />
                  {selectedProspect.artistName || 'Anonymous Prospect'}
                </h4>
                <p className="text-xs text-white/40 mt-0.5">
                  Assessment ID: <span className="font-mono">{selectedProspect.id}</span>
                </p>
              </div>
              <button
                onClick={() => setSelectedProspect(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-white/40 hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Diagnostic Answers Matrix */}
            <div className="space-y-3">
              <h5 className="text-[11px] font-bold uppercase tracking-wider text-white/40">Diagnostic Profile</h5>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                  <div className="text-[10px] text-white/40">Career Stage</div>
                  <div className="text-xs font-semibold text-white/90 mt-0.5 capitalize">{selectedProspect.careerStage}</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                  <div className="text-[10px] text-white/40">Primary Genre</div>
                  <div className="text-xs font-semibold text-white/90 mt-0.5">{selectedProspect.genre}</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                  <div className="text-[10px] text-white/40">Distribution</div>
                  <div className="text-xs font-semibold text-white/90 mt-0.5">{selectedProspect.distributor}</div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                  <div className="text-[10px] text-white/40">PRO Affiliation</div>
                  <div className={`text-xs font-semibold mt-0.5 ${selectedProspect.proAffiliation === 'None' ? 'text-amber-300' : 'text-white/90'}`}>
                    {selectedProspect.proAffiliation}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                  <div className="text-[10px] text-white/40">The MLC Registered</div>
                  <div className={`text-xs font-semibold mt-0.5 ${selectedProspect.mlcRegistered === 'Yes' ? 'text-emerald-400' : 'text-rose-300'}`}>
                    {selectedProspect.mlcRegistered}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-white/[0.02] border border-white/5">
                  <div className="text-[10px] text-white/40">Release Timeline</div>
                  <div className="text-xs font-semibold text-white/90 mt-0.5">{selectedProspect.releaseStatus}</div>
                </div>
              </div>

              {selectedProspect.rightsGaps.length > 0 && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/20 text-xs text-rose-300 flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5" />
                  <div>
                    <span className="font-bold">Identified Rights Gaps: </span>
                    {selectedProspect.rightsGaps.join(', ')}.
                    <span className="block text-[11px] text-rose-300/80 mt-0.5">
                      Prime candidate for indii direct distribution & publishing collection.
                    </span>
                  </div>
                </div>
              )}
            </div>

            {/* Private Notes & CRM Management */}
            <div className="space-y-3 pt-3 border-t border-white/5">
              <div className="flex items-center justify-between">
                <h5 className="text-[11px] font-bold uppercase tracking-wider text-white/40">Founder Notes & Follow-Up Status</h5>
                <select
                  value={prospectFollowUpStatus}
                  onChange={(e) => setProspectFollowUpStatus(e.target.value)}
                  className="bg-black border border-white/10 rounded-lg px-2.5 py-1 text-xs text-white/90 focus:border-[#ffb800]/50 focus:outline-none cursor-pointer"
                >
                  {FOLLOW_UP_STATUSES.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </div>

              <textarea
                value={prospectNotes}
                onChange={(e) => setProspectNotes(e.target.value)}
                rows={4}
                placeholder="Write private founder observations, outreach history, or release plans..."
                className="w-full bg-black/40 border border-white/10 rounded-xl p-3 text-xs text-white placeholder-white/30 focus:border-[#ffb800]/50 focus:outline-none resize-none"
              />

              <div className="flex items-center justify-between">
                {notesFeedback ? (
                  <span className="text-xs font-medium text-emerald-400">{notesFeedback}</span>
                ) : (
                  <span className="text-[11px] text-white/30">Visible only to @indii.music administrators</span>
                )}
                <div className="flex items-center gap-2">
                  {selectedProspect.email && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedProspect;
                        setSelectedProspect(null);
                        openComposeModal(target);
                      }}
                      className="px-3 py-1.5 rounded-lg border border-[#4bd5ee]/30 bg-[#4bd5ee]/10 text-xs font-bold text-[#4bd5ee] hover:bg-[#4bd5ee]/20 transition-colors"
                    >
                      Compose Email
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => void handleSaveNotes()}
                    disabled={savingNotes}
                    className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#ffb800] text-black font-bold text-xs hover:bg-[#ffb800]/90 transition-colors disabled:opacity-50"
                  >
                    {savingNotes && <Loader2 className="w-3 h-3 animate-spin" />}
                    Save Notes
                  </button>
                </div>
              </div>
            </div>

            {/* Past Communications Timeline */}
            {selectedProspect.email && (
              <div className="space-y-3 pt-3 border-t border-white/5">
                <h5 className="text-[11px] font-bold uppercase tracking-wider text-white/40">Communication Log</h5>
                {detailLoading ? (
                  <div className="h-16 animate-pulse bg-white/[0.02] rounded-xl" />
                ) : communications.length === 0 ? (
                  <p className="text-xs text-white/30 italic">No emails dispatched to this artist yet.</p>
                ) : (
                  <div className="space-y-2 max-h-48 overflow-y-auto">
                    {communications.map((c) => (
                      <div key={c.id} className="p-3 rounded-xl bg-white/[0.02] border border-white/5 text-xs">
                        <div className="flex items-center justify-between text-white/40 text-[10px]">
                          <span>From: {c.from}</span>
                          <span>{new Date(c.sentAt).toLocaleString()}</span>
                        </div>
                        <div className="font-semibold text-white/90 mt-1">{c.subject}</div>
                        <p className="text-white/60 text-[11px] mt-0.5 line-clamp-2">{c.message}</p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Direct Email Outreach Modal */}
      {composeTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="relative w-full max-w-xl rounded-3xl border border-white/10 bg-[#0d0d0d] p-6 shadow-2xl space-y-5">
            <div className="flex items-start justify-between border-b border-white/5 pb-3">
              <div>
                <h4 className="text-base font-bold text-white flex items-center gap-2">
                  <Send className="w-4 h-4 text-[#4bd5ee]" />
                  Direct Email Outreach
                </h4>
                <p className="text-xs text-white/40 mt-0.5">
                  Sending to <span className="text-[#4bd5ee] font-mono">{composeTarget.email}</span>
                </p>
              </div>
              <button
                onClick={() => setComposeTarget(null)}
                className="p-1 rounded-lg hover:bg-white/10 text-white/40 hover:text-white transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSendEmail} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/40 mb-1">
                    Sender Alias
                  </label>
                  <select
                    value={composeAlias}
                    onChange={(e) => setComposeAlias(e.target.value as typeof composeAlias)}
                    className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:border-[#4bd5ee]/50 focus:outline-none cursor-pointer"
                  >
                    <option value="founder@indii.music">founder@indii.music</option>
                    <option value="support@indii.music">support@indii.music</option>
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-white/40 mb-1">
                    Template
                  </label>
                  <select
                    value={selectedTemplateId}
                    onChange={(e) => handleSelectTemplate(e.target.value)}
                    className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:border-[#4bd5ee]/50 focus:outline-none cursor-pointer"
                  >
                    {EMAIL_TEMPLATES.map((tmpl) => (
                      <option key={tmpl.id} value={tmpl.id}>
                        {tmpl.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-white/40 mb-1">
                  Subject Line
                </label>
                <input
                  type="text"
                  value={composeSubject}
                  onChange={(e) => setComposeSubject(e.target.value)}
                  placeholder="Subject line..."
                  required
                  className="w-full bg-black border border-white/10 rounded-xl px-3 py-2 text-xs text-white focus:border-[#4bd5ee]/50 focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-[10px] font-bold uppercase tracking-wider text-white/40 mb-1">
                  Message Body
                </label>
                <textarea
                  value={composeBody}
                  onChange={(e) => setComposeBody(e.target.value)}
                  rows={8}
                  placeholder="Write your email message..."
                  required
                  className="w-full bg-black border border-white/10 rounded-xl p-3 text-xs text-white font-sans leading-relaxed focus:border-[#4bd5ee]/50 focus:outline-none resize-y"
                />
              </div>

              {composeFeedback && (
                <div
                  className={`p-3 rounded-xl text-xs flex items-center gap-2 ${
                    composeFeedback.success
                      ? 'bg-emerald-500/10 border border-emerald-500/20 text-emerald-300'
                      : 'bg-rose-500/10 border border-rose-500/20 text-rose-300'
                  }`}
                >
                  {composeFeedback.success ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <AlertCircle className="w-4 h-4 shrink-0" />}
                  <span>{composeFeedback.message}</span>
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setComposeTarget(null)}
                  className="px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-xs font-semibold text-white/70 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={composeSending || !composeSubject.trim() || !composeBody.trim()}
                  className="inline-flex items-center gap-2 px-5 py-2 rounded-xl bg-[#4bd5ee] text-black font-bold text-xs hover:bg-[#4bd5ee]/90 transition-colors disabled:opacity-50"
                >
                  {composeSending ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                  Send Email
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
};
