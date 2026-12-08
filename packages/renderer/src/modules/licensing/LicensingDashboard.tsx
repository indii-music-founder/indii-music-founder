import React, { useEffect } from 'react';
import { FileText, Clock, CheckCircle2, AlertCircle, ExternalLink, ShieldCheck, TrendingUp } from 'lucide-react';
import { licensingService } from '@/services/licensing/LicensingService';
import type { LicenseRequest, License } from '@/services/licensing/types';
import { motion, AnimatePresence } from 'motion/react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { useToast } from '@/core/context/ToastContext';

import { useLicensing } from '@/modules/licensing/hooks/useLicensing';
import { PromptDialog } from '@/components/ui/PromptDialog';
import { AlertDialog } from '@/components/ui/AlertDialog';
import { DealFlowChart } from '@/modules/licensing/components/LicensingWidgets';
import { EmptyActionState } from '@/modules/licensing/components/EmptyActionState';
import { SkeletonStat, SkeletonList } from '@/components/shared/SkeletonLoader';
import { CatalogSearchTab } from '@/modules/licensing/components/CatalogSearchTab';
import { SyncBriefMatcher } from '@/modules/licensing/components/SyncBriefMatcher';
import { MicroLicensingPortal } from '@/modules/licensing/components/MicroLicensingPortal';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ModuleErrorBoundary } from '@/core/components/ModuleErrorBoundary';
import { ThreePanelDashboard } from '@/components/layout/ThreePanelDashboard';
import { DepartmentJourneyBar } from '@/components/layout/DepartmentJourneyBar';
import { logger } from '@/utils/logger';
/* ================================================================== */
/*  Licensing Dashboard — Three-Panel Layout                            */
/*                                                                     */
/*  ┌──────────┬───────────────────────────┬──────────────┐            */
/*  │  LEFT    │    CENTER                 │   RIGHT      │            */
/*  │  Deal    │    Pending Clearances     │   Deal Flow  │            */
/*  │  Health  │    Active Portfolio       │   Templates  │            */
/*  │  Actions │    (expanded)             │   Compliance │            */
/*  └──────────┴───────────────────────────┴──────────────┘            */
/* ================================================================== */

/** A list that failed to load is not an empty list: say so and offer a retry. */
function LoadFailedNotice({ message, onRetry }: { message: string; onRetry: () => void }) {
    return (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-100">
            <span className="flex items-center gap-2 min-w-0">
                <AlertCircle size={16} className="shrink-0 text-red-300" aria-hidden="true" />
                {message}
            </span>
            <button
                type="button"
                onClick={onRetry}
                className="shrink-0 rounded-md border border-white/15 px-3 py-1.5 text-xs font-medium text-white hover:bg-white/10"
            >
                Try again
            </button>
        </div>
    );
}

export default function LicensingDashboard() {
    const [activeTab, setActiveTab] = React.useState<string>('overview');
    const { licenses, requests, projectedValue, loading: isLoading, licensesError, requestsError, retry, initiateDrafting } = useLicensing();
    const { userProfile } = useStore(useShallow(state => ({
        userProfile: state.userProfile,
    })));
    const toast = useToast();

    useEffect(() => {
        if (import.meta.env.DEV) {
            const win = window as unknown as Window & { licensingService: typeof licensingService };
            win.licensingService = licensingService;
        }
    }, []);

    const handleDraftAction = async (request: LicenseRequest) => {
        await initiateDrafting(request);
    };

    const handleCreateDeal = async () => {
        const title = await PromptDialog.call({
            title: 'Draft New Deal',
            message: 'Enter the track or composition title for this licensing deal:',
            placeholder: 'e.g. Midnight Horizon',
            confirmText: 'Next',
        });
        if (!title || !title.trim()) return;

        const usage = await PromptDialog.call({
            title: 'Deal Usage / License Type',
            message: `Specify the intended usage for "${title.trim()}":`,
            placeholder: 'e.g. Sync TV/Film, Podcast Intro, Commercial Advertisement',
            defaultValue: 'Sync Placement',
            confirmText: 'Create Deal Draft',
        });
        if (!usage || !usage.trim()) return;

        try {
            await licensingService.createRequest({
                title: title.trim(),
                artist: userProfile?.displayName || 'Independent Artist',
                usage: usage.trim(),
                status: 'checking',
            });
            toast.success(`Draft deal created for "${title.trim()}".`);
        } catch (err: unknown) {
            logger.error('Failed to create licensing deal:', err);
            await AlertDialog.call({
                title: 'Unable to Create Deal',
                message: err instanceof Error ? err.message : 'Failed to draft new deal.',
            });
        }
    };

    if (isLoading) {
        return (
            <ModuleErrorBoundary moduleName="Licensing">
                <div className="absolute inset-0 flex p-4 gap-4" data-testid="loading-spinner" role="status"><span className="sr-only">Loading licensing data</span>
                    <div className="w-64 xl:w-72 space-y-3">
                        <SkeletonStat />
                        <SkeletonStat />
                        <SkeletonStat />
                    </div>
                    <div className="flex-1 space-y-3">
                        <div className="grid grid-cols-3 gap-3">
                            <SkeletonStat /><SkeletonStat /><SkeletonStat />
                        </div>
                        <SkeletonList rows={6} />
                    </div>
                </div>
            </ModuleErrorBoundary>
        );
    }

    return (
        <ThreePanelDashboard
            moduleName="Licensing"
            headerIcon={<ShieldCheck size={18} className="text-white" />}
            title="Licensing"
            subtitle="REAL-TIME RIGHTS & CLEARANCES"
            bgBlobClass="bg-emerald-500/8"
            iconBgClass="bg-linear-to-br from-emerald-500 to-emerald-400"
            iconShadowClass="shadow-emerald-500/20"
            actions={
                <DepartmentJourneyBar
                    department="licensing"
                    activeTab={activeTab}
                    onSelectTab={setActiveTab}
                    itemCount={licenses.length}
                    pendingCount={requests.length}
                    accentColorClass="text-emerald-300 border-emerald-400/25 bg-emerald-400/10 hover:bg-emerald-400/20"
                />
            }
            leftPanel={
                <>
                    <DealHealthPanel
                        activeLicenses={licenses.length}
                        pendingRequests={requests.length}
                        projectedValue={projectedValue}
                    />
                    <RecentClearancesPanel requests={requests} onDraft={handleDraftAction} />
                </>
            }
            rightPanel={
                <>
                    <DealFlowWidget />
                    <LicensingTemplatesPanel />
                    <ComplianceChecklistPanel licenses={licenses} />
                </>
            }
        >
            {/* Scrollable Content */}
            <div className="flex-1 overflow-y-auto custom-scrollbar p-0">
                <Tabs value={activeTab} onValueChange={setActiveTab} className="h-full flex flex-col pt-4 md:pt-6">
                    <div className="px-4 md:px-6 mb-4">
                        <TabsList className="bg-white/5 border border-white/10">
                            <TabsTrigger value="overview" className="data-[state=active]:bg-emerald-500 data-[state=active]:text-white">
                                Licensing Overview
                            </TabsTrigger>
                            <TabsTrigger value="catalog" className="data-[state=active]:bg-emerald-500 data-[state=active]:text-white">
                                Sync Catalog Search
                            </TabsTrigger>
                            <TabsTrigger value="briefs" className="data-[state=active]:bg-emerald-500 data-[state=active]:text-white">
                                Brief Matcher
                            </TabsTrigger>
                            <TabsTrigger value="micro" className="data-[state=active]:bg-emerald-500 data-[state=active]:text-white">
                                Micro-Licensing
                            </TabsTrigger>
                        </TabsList>
                    </div>

                    <TabsContent value="overview" className="flex-1 flex flex-col gap-5 px-4 md:px-6 m-0 border-none p-0 data-[state=inactive]:hidden">
                        {/* Pending Clearances */}
                        <section className="space-y-4">
                            <h2 className="text-lg font-bold text-white flex items-center gap-2">
                                <Clock className="w-5 h-5 text-yellow-500" />
                                Pending Clearances
                            </h2>
                            <AnimatePresence mode="popLayout">
                                {requestsError ? (
                                    <LoadFailedNotice message={requestsError} onRetry={retry} />
                                ) : requests.length === 0 ? (
                                    <EmptyActionState
                                        icon={Clock}
                                        title="No Pending Clearances"
                                        description="Start a new licensing deal to track its progress here. All drafted agreements will appear in this timeline."
                                        actionLabel="Draft New Deal"
                                        onAction={handleCreateDeal}
                                        gradient="from-yellow-500/20 to-orange-500/20"
                                    />
                                ) : (
                                    requests.map((request, idx) => (
                                        <motion.div
                                            key={request.id}
                                            initial={{ opacity: 0, x: -20 }}
                                            animate={{ opacity: 1, x: 0 }}
                                            transition={{ delay: idx * 0.05 }}
                                            className="group relative bg-white/[0.02] p-5 rounded-xl border border-white/5 hover:border-emerald-500/30 transition-all"
                                        >
                                            <div className="flex justify-between items-start gap-4">
                                                <div className="space-y-1">
                                                    <h3 className="text-lg font-bold text-white group-hover:text-emerald-400 transition-colors uppercase tracking-tight">{request.title}</h3>
                                                    <p className="text-sm font-medium text-gray-400">{request.artist}</p>
                                                    <div className="flex items-center gap-3 pt-2">
                                                        <span className="text-[10px] px-2 py-0.5 rounded-md bg-yellow-500/10 text-yellow-500 border border-yellow-500/20 font-bold tracking-wider uppercase">
                                                            {request.status}
                                                        </span>
                                                        <span className="text-[10px] px-2 py-0.5 rounded-md bg-white/5 text-gray-400 border border-white/5 font-bold tracking-wider uppercase">
                                                            {request.usage}
                                                        </span>
                                                    </div>
                                                </div>
                                                <div className="flex flex-col items-end gap-3">
                                                    <button
                                                        onClick={() => handleDraftAction(request)}
                                                        className="inline-flex items-center gap-2 bg-white hover:bg-gray-200 text-black text-[11px] font-bold px-4 py-2 rounded-xl border border-emerald-400/20 shadow-lg shadow-emerald-600/10 transition-all scale-95 group-hover:scale-100"
                                                    >
                                                        <FileText size={14} />
                                                        DRAFT AGREEMENT
                                                    </button>
                                                    <span className="text-[10px] font-medium text-gray-600">
                                                        Requested • {request.requestedAt ? (request.requestedAt instanceof Date ? request.requestedAt.toLocaleDateString('en-US') : request.requestedAt.toDate().toLocaleDateString('en-US')) : 'N/A'}
                                                    </span>
                                                </div>
                                            </div>
                                        </motion.div>
                                    ))
                                )}
                            </AnimatePresence>
                        </section>

                        {/* Active Portfolio */}
                        <section className="space-y-4">
                            <h2 className="text-lg font-bold text-white flex items-center gap-2">
                                <CheckCircle2 className="w-5 h-5 text-emerald-500" />
                                Active Portfolio
                            </h2>
                            <AnimatePresence mode="popLayout">
                                {licensesError ? (
                                    <LoadFailedNotice message={licensesError} onRetry={retry} />
                                ) : licenses.length === 0 ? (
                                    <EmptyActionState
                                        icon={ShieldCheck}
                                        title="No active licenses yet"
                                        description="A license appears here once a deal is paid and its terms are signed. In the meantime, find sync-ready tracks in your catalog or match them to a brief."
                                        actionLabel="Search your catalog"
                                        onAction={() => setActiveTab('catalog')}
                                        secondaryLabel="Match a sync brief"
                                        onSecondary={() => setActiveTab('briefs')}
                                        gradient="from-emerald-500/20 to-teal-500/20"
                                    />
                                ) : (
                                    licenses.map((license, idx) => (
                                        <motion.div
                                            key={license.id}
                                            initial={{ opacity: 0, scale: 0.95 }}
                                            animate={{ opacity: 1, scale: 1 }}
                                            transition={{ delay: idx * 0.05 }}
                                            className="relative bg-white/[0.02] p-5 rounded-xl border border-white/5 overflow-hidden group hover:border-emerald-500/30 transition-all"
                                        >
                                            <div className="absolute top-0 right-0 p-3 text-emerald-500/10">
                                                <ShieldCheck size={32} />
                                            </div>
                                            <div className="relative z-10 flex justify-between items-start">
                                                <div className="space-y-1">
                                                    <h3 className="text-lg font-bold text-white group-hover:text-emerald-400 transition-colors uppercase tracking-tight">{license.title}</h3>
                                                    <p className="text-sm font-medium text-gray-400">{license.artist}</p>
                                                    <div className="flex items-center gap-4 pt-3">
                                                        <div className="flex items-center gap-1.5 px-2 py-0.5 rounded-md bg-emerald-500/10 text-emerald-500 border border-emerald-500/20 font-bold text-[10px] tracking-widest">
                                                            <CheckCircle2 size={10} />
                                                            SECURED
                                                        </div>
                                                        <span className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">{license.licenseType}</span>
                                                    </div>
                                                </div>
                                                {license.agreementUrl && (
                                                    <a
                                                        href={license.agreementUrl}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        className="w-10 h-10 flex items-center justify-center rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-gray-400 hover:text-white transition-all"
                                                    >
                                                        <ExternalLink size={18} />
                                                    </a>
                                                )}
                                            </div>
                                        </motion.div>
                                    ))
                                )}
                            </AnimatePresence>
                        </section>

                        {/* Footer */}
                        <footer className="flex items-center justify-between p-4 bg-emerald-500/5 rounded-xl border border-emerald-500/10">
                            <div className="flex items-center gap-3 text-xs text-emerald-300/60 font-medium">
                                <AlertCircle size={14} />
                                <span>Automated licensing tools active. All drafts MUST be reviewed by legal counsel.</span>
                            </div>
                            <div className="text-[10px] font-bold text-emerald-400 tracking-widest uppercase">
                                Security: High
                            </div>
                        </footer>
                    </TabsContent>

                    <TabsContent value="catalog" className="flex-1 px-4 md:px-6 m-0 border-none p-0 h-full data-[state=inactive]:hidden">
                        <CatalogSearchTab />
                    </TabsContent>

                    <TabsContent value="briefs" className="flex-1 px-4 md:px-6 m-0 border-none p-0 h-full overflow-y-auto pb-6 data-[state=inactive]:hidden">
                        <SyncBriefMatcher />
                    </TabsContent>
                    <TabsContent value="micro" className="flex-1 px-4 md:px-6 m-0 border-none p-0 h-full overflow-y-auto pb-6 data-[state=inactive]:hidden">
                        <MicroLicensingPortal />
                    </TabsContent>
                </Tabs>
            </div>
        </ThreePanelDashboard>
    );
}

/* ================================================================== */
/*  Left Panel Widgets                                                  */
/* ================================================================== */

function DealHealthPanel({ activeLicenses, pendingRequests, projectedValue }: {
    activeLicenses: number; pendingRequests: number; projectedValue: number | null;
}) {
    const items = [
        { label: 'Active Licenses', value: activeLicenses.toString(), icon: ShieldCheck, color: 'text-emerald-400' },
        { label: 'Pending Clearances', value: pendingRequests.toString(), icon: Clock, color: 'text-yellow-400' },
        // ISSUE-1276: null means no license has recorded deal terms yet. Show an
        // honest dash rather than a synthesized dollar figure.
        {
            label: 'Projected Value',
            value: projectedValue === null ? '—' : `$${projectedValue.toLocaleString('en-US')}`,
            icon: TrendingUp,
            color: projectedValue === null ? 'text-gray-500' : 'text-emerald-400',
        },
    ];

    return (
        <div className="rounded-xl bg-white/[0.02] border border-white/5 p-3">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-3 px-1">Deal Health</h3>
            <div className="space-y-2">
                {items.map((s) => (
                    <div key={s.label} className="flex items-center gap-3 p-2.5 rounded-lg bg-white/[0.02] hover:bg-white/[0.04] transition-colors">
                        <div className="w-8 h-8 rounded-lg bg-white/5 flex items-center justify-center flex-shrink-0">
                            <s.icon size={14} className={s.color} />
                        </div>
                        <div className="flex-1 min-w-0">
                            <p className="text-xs font-bold text-white truncate">{s.value}</p>
                            <p className="text-[10px] text-gray-500">{s.label}</p>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

function RecentClearancesPanel({ requests, onDraft }: { requests: LicenseRequest[]; onDraft: (r: LicenseRequest) => void }) {
    const recent = requests.slice(0, 3);

    return (
        <div className="rounded-xl bg-white/[0.02] border border-white/5 p-3">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-3 px-1">Recent Requests</h3>
            {recent.length === 0 ? (
                <p className="text-xs text-gray-600 px-1">No pending requests.</p>
            ) : (
                <div className="space-y-1">
                    {recent.map((r) => (
                        <button
                            key={r.id}
                            onClick={() => onDraft(r)}
                            className="w-full flex items-center gap-2 py-2 px-2 rounded-lg hover:bg-white/[0.04] transition-colors text-left"
                        >
                            <div className="w-1.5 h-1.5 rounded-full bg-yellow-500 flex-shrink-0" />
                            <div className="min-w-0">
                                <p className="text-xs text-white truncate">{r.title}</p>
                                <p className="text-[10px] text-gray-600">{r.usage}</p>
                            </div>
                        </button>
                    ))}
                </div>
            )}
        </div>
    );
}

/* ================================================================== */
/*  Right Panel Widgets                                                 */
/* ================================================================== */

function DealFlowWidget() {
    return (
        <div className="rounded-xl bg-white/[0.02] border border-white/5 p-3">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-3 px-1">Deal Pipeline</h3>
            <DealFlowChart />
        </div>
    );
}

function LicensingTemplatesPanel() {
    // Templates should be loaded dynamically from the contract templates database
    return (
        <div className="rounded-xl bg-white/[0.02] border border-white/5 p-3">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-3 px-1">Templates</h3>
            <div className="flex flex-col items-center justify-center py-4 px-2 text-center">
                <FileText size={16} className="text-gray-600 mb-2 opacity-50" />
                <p className="text-[10px] text-gray-500">No custom templates</p>
                <p className="text-[9px] text-gray-600 mt-1">Add legal agreement templates in settings</p>
            </div>
        </div>
    );
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
function ComplianceChecklistPanel({ licenses }: { licenses: License[] }) {
    // Compliance checklist should be generated dynamically based on deal status
    return (
        <div className="rounded-xl bg-white/[0.02] border border-white/5 p-3">
            <h3 className="text-[10px] font-bold text-gray-500 uppercase tracking-widest mb-3 px-1">Compliance</h3>
            <div className="flex flex-col items-center justify-center py-4 px-2 text-center">
                <CheckCircle2 size={16} className="text-gray-600 mb-2 opacity-50" />
                <p className="text-[10px] text-gray-500">No active compliance tasks</p>
                <p className="text-[9px] text-gray-600 mt-1">Initiate a deal to see checklist</p>
            </div>
        </div>
    );
}
