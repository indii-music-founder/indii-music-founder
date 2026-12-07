// Part 2 of 2 of CustomDashboardWidgets.tsx, split by scripts/codemods/split-module.mjs.
// Import it through CustomDashboardWidgets, not directly.
import { approvalRecordingWarning } from '@/services/agent/governance/ApprovalResultReceipt';
import React, { useState, useEffect, useRef } from 'react';
import { Logger } from '@/core/logger/Logger';
import { DollarSign, Calendar, TrendingUp, ShoppingBag, MapPin, ShieldAlert, ShieldCheck, Check, X, ChevronRight } from 'lucide-react';
import { motion } from 'motion/react';
import { revenueService, type RevenueStats } from '@/services/RevenueService';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { AnalyticsService } from '@/services/dashboard/AnalyticsService';
import { MODEL_PRICING } from '@/core/config/intelligence-models';
import { WidgetEmptyState } from '@/modules/dashboard/components/WidgetEmptyState';
import type { WidgetType } from '@/modules/dashboard/components/dashboardWidgetDefinitions';
import RecentProjects from '@/modules/dashboard/components/RecentProjects';
import StatsRibbon from '@/modules/dashboard/components/StatsRibbon';
import DataStorageManager from '@/modules/dashboard/components/DataStorageManager';
import { KnowledgeBaseList } from '@/modules/dashboard/components/KnowledgeBaseList';
import { timelineOrchestrator } from '@/services/timeline/TimelineOrchestratorService';
import type { Timeline } from '@/services/timeline/TimelineTypes';
import { toolApprovalService, type PendingToolApproval } from '@/services/agent/governance/ToolApprovalService';
import { useToast } from '@/core/context/ToastContext';
import type { DashboardRevenueStats, DashboardMerchSales, DashboardTourStatus } from '@/services/dashboard/schema';
import { ActiveCampaignsWidget, AgentActivityWidget, AudienceGrowthWidget, BrandIdentityWidget, CountUp, formatCurrency, NextReleaseWidget, PendingTasksWidget, SocialEngagementWidget, StreamsTodayWidget, TopTrackWidget, useAuthenticatedUserId } from '@/modules/dashboard/components/CustomDashboardWidgets/part1';

function MerchSalesWidget() {
    const userId = useAuthenticatedUserId();
    const setModule = useStore(useShallow((s) => s.setModule));
    const [data, setData] = useState<DashboardMerchSales | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        if (!userId) return;
        const unsub = AnalyticsService.subscribeToMerchSales(
            userId,
            (d) => { setData(d); setIsLoading(false); },
            () => { setData(AnalyticsService.getMerchSalesZeroState()); setIsLoading(false); },
        );
        return () => unsub();
    }, [userId]);

    return (
        <div className="flex flex-col h-full justify-between group/widget">
            <div>
                <div className="flex items-center gap-3 mb-4">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/20 flex items-center justify-center border border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.2)] group-hover/widget:bg-emerald-500 group-hover/widget:text-black transition-all duration-500">
                        <ShoppingBag size={18} className="group-hover/widget:scale-110 transition-transform" />
                    </div>
                    <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">Inventory Yield</span>
                </div>
                
                <div className="space-y-1">
                    <p className={`text-2xl font-black text-white tracking-tighter ${isLoading ? 'animate-pulse opacity-50' : ''}`}>
                        {data?.weeklyRevenue.formatted || '$0'}
                    </p>
                    <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Total Merch Sales</p>
                </div>
            </div>

            <div className="mt-6">
                {data?.topProduct ? (
                    <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center text-[10px] font-black">
                            📦
                        </div>
                        <div className="min-w-0">
                            <p className="text-[10px] font-black text-white/80 uppercase truncate">{data.topProduct.name}</p>
                            <p className="text-[8px] font-bold text-emerald-400 uppercase tracking-widest">{data.topProduct.unitsSold} UNITS SOLD</p>
                        </div>
                    </div>
                ) : (
                    <button
                        onClick={() => setModule('merch')}
                        className="w-full py-2 rounded-xl border border-dashed border-white/10 text-[8px] font-black text-white/20 uppercase tracking-[0.2em] hover:bg-white/5 transition-colors">
                        Connect Storefront
                    </button>
                )}
            </div>
        </div>
    );
}

 
function TourStatusWidget() {
    const userId = useAuthenticatedUserId();
    const [data, setData] = useState<DashboardTourStatus | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        if (!userId) return;
        const unsub = AnalyticsService.subscribeToTourStatus(
            userId,
            (d) => { setData(d); setIsLoading(false); },
            () => { setData(AnalyticsService.getTourStatusZeroState()); setIsLoading(false); },
        );
        return () => unsub();
    }, [userId]);

    return (
        <div className="flex flex-col h-full justify-between group/widget">
            <div>
                <div className="flex items-center gap-3 mb-4">
                    <div className="w-10 h-10 rounded-xl bg-rose-500/20 flex items-center justify-center border border-rose-500/30 shadow-[0_0_15px_rgba(244,63,94,0.2)] group-hover/widget:bg-rose-500 group-hover/widget:text-black transition-all duration-500">
                        <MapPin size={18} className="group-hover/widget:bounce transition-transform" />
                    </div>
                    <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">Physical Node</span>
                </div>
                
                <div className="space-y-1">
                    <p className={`text-2xl font-black text-white tracking-tighter ${isLoading ? 'animate-pulse opacity-50' : ''}`}>
                        {data?.upcomingShows ?? 0}
                    </p>
                    <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Scheduled Appearances</p>
                </div>
            </div>

            <div className="mt-6 flex items-center gap-3">
                <div className="flex-1 h-1.5 bg-white/5 rounded-full overflow-hidden">
                    <motion.div 
                        initial={{ width: 0 }}
                        animate={{ width: '65%' }}
                        className="h-full bg-rose-500" 
                    />
                </div>
                <span className="text-[9px] font-black text-white/40 uppercase tracking-widest">65% ROUTED</span>
            </div>
        </div>
    );
}

 
function ConsolidatedRevenueWidget({ initialMode = 'aggregate' }: { initialMode?: 'aggregate' | 'mtd' }) {
    const userId = useAuthenticatedUserId();
    const setModule = useStore(useShallow((s) => s.setModule));
    const [mode, setMode] = useState<'aggregate' | 'mtd'>(initialMode);

    // Aggregated stats
    const [stats, setStats] = useState<RevenueStats | null>(null);
    const [isLoadingAgg, setIsLoadingAgg] = useState(true);

    // MTD stats
    const [revenueData, setRevenueData] = useState<DashboardRevenueStats | null>(null);
    const [isLoadingMtd, setIsLoadingMtd] = useState(true);

    useEffect(() => {
        if (!userId) return;
        let isMounted = true;

        if (mode === 'aggregate') {
            const fetchStats = async () => {
                try {
                    const data = await revenueService.getUserRevenueStats(userId, '30d');
                    if (isMounted) setStats(data);
                } catch (error) {
                    Logger.error('CustomDashboardWidgets', 'Error fetching revenue stats', error);
                } finally {
                    if (isMounted) setIsLoadingAgg(false);
                }
            };
            fetchStats();
        } else {
            const unsubscribe = AnalyticsService.subscribeToDashboardRevenue(
                userId,
                (data) => {
                    if (isMounted) {
                        setRevenueData(data);
                        setIsLoadingMtd(false);
                    }
                },
                () => {
                    if (isMounted) {
                        setRevenueData(AnalyticsService.getRevenueZeroState());
                        setIsLoadingMtd(false);
                    }
                }
            );
            return () => {
                isMounted = false;
                unsubscribe();
            };
        }
    }, [userId, mode]);

    const isLoading = mode === 'aggregate' ? isLoadingAgg : isLoadingMtd;
    const now = new Date();
    const monthName = now.toLocaleString('default', { month: 'long' });
    const mtdDisplay = revenueData?.mtdRevenue.formatted || '$0';

    if (!isLoading && mode === 'aggregate' && (stats?.totalRevenue ?? 0) === 0) {
        return (
            <WidgetEmptyState
                icon={TrendingUp}
                label="Revenue & Royalties"
                promise="Streaming, merch, sync and licensing income roll up here as it arrives."
                ctaLabel="Set up revenue tracking"
                ctaModule="finance"
                accentClass="text-dept-royalties"
            />
        );
    }

    return (
        <div
            className="flex flex-col h-full justify-between group/widget cursor-pointer"
            onClick={() => setModule('finance')}
            data-testid="revenue-consolidated-widget"
        >
            <div>
                <div className="flex items-center justify-between mb-4">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-green-500/20 flex items-center justify-center border border-green-500/30 shadow-[0_0_15px_rgba(34,197,94,0.2)] group-hover/widget:bg-green-500 group-hover/widget:text-black transition-all duration-500">
                            {mode === 'aggregate' ? (
                                <TrendingUp size={18} className="group-hover/widget:scale-110 transition-transform" />
                            ) : (
                                <DollarSign size={20} className="group-hover/widget:rotate-12 transition-transform" />
                            )}
                        </div>
                        <div>
                            <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em] block">Revenue & Royalties</span>
                            <span className="text-[8px] font-bold text-gray-500 uppercase tracking-widest">
                                {mode === 'aggregate' ? 'Total Gross All Sources' : `${monthName} Earnings`}
                            </span>
                        </div>
                    </div>

                    {/* Mode Toggle Pills */}
                    <div
                        className="flex items-center bg-black/40 border border-white/10 rounded-lg p-0.5"
                        onClick={(e) => e.stopPropagation()}
                    >
                        <button
                            type="button"
                            onClick={() => setMode('aggregate')}
                            className={`px-2 py-0.5 text-[8px] font-black uppercase tracking-wider rounded transition-all ${
                                mode === 'aggregate'
                                    ? 'bg-emerald-500 text-black shadow-sm'
                                    : 'text-gray-400 hover:text-white'
                            }`}
                        >
                            Aggregate
                        </button>
                        <button
                            type="button"
                            onClick={() => setMode('mtd')}
                            className={`px-2 py-0.5 text-[8px] font-black uppercase tracking-wider rounded transition-all ${
                                mode === 'mtd'
                                    ? 'bg-emerald-500 text-black shadow-sm'
                                    : 'text-gray-400 hover:text-white'
                            }`}
                        >
                            MTD
                        </button>
                    </div>
                </div>

                <div className="space-y-1">
                    {mode === 'aggregate' ? (
                        <>
                            <p className={`text-2xl font-black text-white tracking-tighter ${isLoadingAgg ? 'animate-pulse opacity-50' : ''}`}>
                                ${stats?.totalRevenue.toLocaleString('en-US') || '0'}
                            </p>
                            <div className="flex items-center gap-2">
                                <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Total Gross Revenue</p>
                                {stats && stats.revenueChange !== 0 && (
                                    <span className={`text-[10px] font-black ${stats.revenueChange >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                                        {stats.revenueChange >= 0 ? '+' : ''}{stats.revenueChange.toFixed(1)}%
                                    </span>
                                )}
                            </div>
                        </>
                    ) : (
                        <>
                            <p className={`text-2xl font-black text-white tracking-tighter ${isLoadingMtd ? 'animate-pulse opacity-50' : ''}`}>
                                {isLoadingMtd ? mtdDisplay : <CountUp value={parseFloat(mtdDisplay.replace(/[^0-9.]/g, '')) || 0} formatter={formatCurrency} />}
                            </p>
                            <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">{monthName} MTD Earnings</p>
                        </>
                    )}
                </div>
            </div>

            <div className="mt-6">
                {mode === 'aggregate' && stats && (
                    <div>
                        <div className="flex gap-1 h-1.5 bg-white/5 rounded-full overflow-hidden">
                            {Object.entries(stats.sources).map(([key, value]) => {
                                const percentage = stats.totalRevenue > 0 ? (value / stats.totalRevenue) * 100 : 0;
                                const colors: Record<string, string> = {
                                    streaming: 'bg-blue-500',
                                    merch: 'bg-green-500',
                                    licensing: 'bg-emerald-500',
                                    social: 'bg-pink-500',
                                };
                                if (percentage === 0) return null;
                                return (
                                    <motion.div
                                        key={key}
                                        initial={{ width: 0 }}
                                        animate={{ width: `${percentage}%` }}
                                        transition={{ duration: 0.6 }}
                                        className={`h-full ${colors[key] || 'bg-gray-500'}`}
                                        title={`${key}: ${formatCurrency(value)}`}
                                    />
                                );
                            })}
                        </div>
                        <div className="flex justify-between items-center mt-2 text-[9px] text-gray-400">
                            <span>Streaming, Merch, Licensing & Social</span>
                            <span className="text-emerald-400 font-bold uppercase tracking-wider">Open Finance →</span>
                        </div>
                    </div>
                )}
                {mode === 'mtd' && (
                    <div className="pt-2 border-t border-white/5 flex items-center justify-between">
                        <div className="flex flex-col">
                            <span className="text-[8px] font-black text-white/20 uppercase tracking-widest">Next Payout</span>
                            <span className="text-xs font-bold text-white/60">Not scheduled</span>
                        </div>
                        <div className="w-12 h-6 rounded-md bg-white/5 border border-white/10 flex items-center justify-center overflow-hidden">
                            <div className="w-full h-full bg-linear-to-r from-green-500/20 to-emerald-500/40 animate-pulse" />
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}

 
function ProjectTimelineWidget() {
    const userId = useAuthenticatedUserId();
    const setModule = useStore(useShallow((s) => s.setModule));
    const [timeline, setTimeline] = useState<Timeline | null>(null);
    const [isLoading, setIsLoading] = useState(true);

    useEffect(() => {
        if (!userId) return;
        let isMounted = true;

        async function loadTimeline() {
            try {
                const active = await timelineOrchestrator.getActiveTimelines(userId);
                if (!isMounted) return;
                if (active && active.length > 0) {
                    setTimeline(active[0]);
                } else {
                    const all = await timelineOrchestrator.getAllTimelines(userId);
                    if (isMounted && all && all.length > 0) {
                        setTimeline(all[0]);
                    }
                }
            } catch (err) {
                Logger.error('ProjectTimelineWidget', 'Failed to load timeline', err);
            } finally {
                if (isMounted) setIsLoading(false);
            }
        }
        loadTimeline();

        return () => {
            isMounted = false;
        };
    }, [userId]);

    const activePhase = timeline?.phases?.find((p) => p.order === timeline?.currentPhaseOrder) || timeline?.phases?.[0];
    const nextMilestone = timeline?.milestones?.find((m) => m.status === 'pending');
    const completedCount = timeline?.completedCount ?? 0;
    const totalCount = timeline?.totalCount || (timeline?.milestones?.length ?? 1);
    const percent = Math.min(100, Math.round((completedCount / Math.max(1, totalCount)) * 100));

    if (!isLoading && !timeline) {
        return (
            <div className="flex flex-col h-full justify-between group/widget" data-testid="project-timeline-widget">
                <div>
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-xl bg-blue-500/20 flex items-center justify-center border border-blue-500/30 shadow-[0_0_15px_rgba(59,130,246,0.2)] group-hover/widget:bg-blue-500 group-hover/widget:text-black transition-all duration-500">
                                <Calendar size={18} className="group-hover/widget:scale-110 transition-transform" />
                            </div>
                            <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">Project Timeline</span>
                        </div>
                        <span className="text-[9px] font-black text-blue-400 uppercase tracking-widest bg-blue-400/10 px-2 py-1 rounded-lg border border-blue-400/20">
                            Roadmap
                        </span>
                    </div>

                    <div className="space-y-1">
                        <p className="text-xl font-bold text-white tracking-tight">No Active Rollout</p>
                        <p className="text-[10px] text-gray-400 leading-relaxed mt-1">
                            Build an autonomous progressive timeline with phased releases, escalating cadence, and review checkpoints.
                        </p>
                    </div>
                </div>

                <div className="mt-4">
                    <button
                        onClick={() => setModule('marketing')}
                        className="w-full py-2.5 px-3 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 border border-blue-500/30 text-blue-300 hover:text-white text-xs font-bold uppercase tracking-wider flex items-center justify-center gap-2 transition-all shadow-sm"
                    >
                        <Calendar size={14} />
                        Plan Release Timeline
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div
            className="flex flex-col h-full justify-between group/widget cursor-pointer"
            onClick={() => setModule('marketing')}
            data-testid="project-timeline-widget"
        >
            <div>
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-xl bg-blue-500/20 flex items-center justify-center border border-blue-500/30 shadow-[0_0_15px_rgba(59,130,246,0.2)] group-hover/widget:bg-blue-500 group-hover/widget:text-black transition-all duration-500">
                            <Calendar size={18} className="group-hover/widget:scale-110 transition-transform" />
                        </div>
                        <div>
                            <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em] block">Project Timeline</span>
                            <span className="text-xs font-bold text-white tracking-tight truncate max-w-[140px] block">{timeline?.title || 'Active Campaign'}</span>
                        </div>
                    </div>
                    {activePhase && (
                        <div className="flex flex-col items-end">
                            <span className="text-[9px] font-black text-blue-400 uppercase tracking-widest bg-blue-400/10 px-2 py-0.5 rounded border border-blue-400/20">
                                {activePhase.name}
                            </span>
                            <span className="text-[8px] font-mono text-gray-500 uppercase mt-0.5">
                                {activePhase.cadence} cadence
                            </span>
                        </div>
                    )}
                </div>

                <div className="mt-3 space-y-1">
                    <div className="flex justify-between items-center text-[10px]">
                        <span className="text-gray-400 font-medium">Milestone Progress</span>
                        <span className="text-blue-400 font-bold">{percent}%</span>
                    </div>
                    <div className="h-1.5 w-full bg-white/5 rounded-full overflow-hidden">
                        <motion.div
                            initial={{ width: 0 }}
                            animate={{ width: `${percent}%` }}
                            transition={{ duration: 0.8, ease: 'easeOut' }}
                            className="h-full bg-linear-to-r from-blue-500 to-emerald-400"
                        />
                    </div>
                    <p className="text-[9px] text-gray-500">{completedCount} of {totalCount} milestones completed</p>
                </div>

                {nextMilestone && (
                    <div className="mt-3 p-2.5 rounded-xl bg-white/[0.03] border border-white/5 space-y-1">
                        <div className="flex items-center justify-between">
                            <span className="text-[8px] font-black uppercase tracking-wider text-emerald-400">Up Next</span>
                            <span className="text-[8px] font-mono text-gray-400">
                                {(() => {
                                    if (!nextMilestone.scheduledAt) return 'Upcoming';
                                    const d = new Date(nextMilestone.scheduledAt);
                                    return isNaN(d.getTime()) ? 'Upcoming' : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
                                })()}
                            </span>
                        </div>
                        <p className="text-[11px] font-semibold text-white truncate">{nextMilestone.instruction}</p>
                        {nextMilestone.platform && (
                            <span className="text-[8px] px-1.5 py-0.5 rounded bg-white/5 text-gray-400 uppercase font-mono">
                                {nextMilestone.platform}
                            </span>
                        )}
                    </div>
                )}
            </div>

            <div className="mt-4 pt-3 border-t border-white/5 flex items-center justify-between text-[10px] text-gray-400">
                <span className="text-white/60">Status: <strong className="text-emerald-400 capitalize">{timeline?.status ?? 'Active'}</strong></span>
                <span className="text-blue-400 font-bold hover:underline flex items-center gap-1">
                    Timeline Details <ChevronRight size={12} />
                </span>
            </div>
        </div>
    );
}

 
function ApprovalGatesWidget() {
    const [approvals, setApprovals] = useState<(PendingToolApproval & { id: string })[]>([]);
    const [busyId, setBusyId] = useState<string | null>(null);
    const dispatchBusy = useRef(false);
    const toast = useToast();

    useEffect(() => {
        const unsubscribe = toolApprovalService.onPendingApprovals(setApprovals);
        return () => {
            if (typeof unsubscribe === 'function') unsubscribe();
        };
    }, []);

    const handleApprove = async (id: string, e?: React.MouseEvent) => {
        e?.stopPropagation();
        if (dispatchBusy.current) return;
        dispatchBusy.current = true;
        setBusyId(id);
        try {
            const result = await toolApprovalService.approve(id);
            const warning = approvalRecordingWarning(result);
            if (warning) {
                toast.warning(warning);
            } else if (result.success) {
                if (toast?.success) {
                    toast.success('Gate approved & executed');
                } else {
                    Logger.info('ApprovalGates', 'Approved');
                }
            } else {
                if (toast?.error) {
                    toast.error(result.error || 'Gate execution failed');
                } else {
                    Logger.error('ApprovalGates', result.error);
                }
            }
        } catch (err) {
            Logger.error('ApprovalGatesWidget', 'Approve error', err);
            toast?.error?.('Failed to approve');
        } finally {
            dispatchBusy.current = false;
            setBusyId(null);
        }
    };

    const handleDeny = async (id: string, e?: React.MouseEvent) => {
        e?.stopPropagation();
        if (dispatchBusy.current) return;
        dispatchBusy.current = true;
        setBusyId(id);
        try {
            await toolApprovalService.deny(id, 'Denied from Quick-Action Approval Gate');
            if (toast?.success) {
                toast.success('Gate denied');
            } else {
                Logger.info('ApprovalGates', 'Denied');
            }
        } catch (err) {
            Logger.error('ApprovalGatesWidget', 'Deny error', err);
            toast?.error?.('Failed to deny');
        } finally {
            dispatchBusy.current = false;
            setBusyId(null);
        }
    };

    const hasPending = approvals.length > 0;

    return (
        <div className="flex flex-col h-full justify-between group/widget" data-testid="approval-gates-widget">
            <div>
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-3">
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center border transition-all duration-500 ${
                            hasPending
                                ? 'bg-amber-500/20 border-amber-500/40 text-amber-400 shadow-[0_0_15px_rgba(245,158,11,0.3)] animate-pulse'
                                : 'bg-emerald-500/20 border-emerald-500/30 text-emerald-400 shadow-[0_0_15px_rgba(16,185,129,0.2)]'
                        }`}>
                            {hasPending ? <ShieldAlert size={18} /> : <ShieldCheck size={18} />}
                        </div>
                        <div>
                            <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em] block">Approval Gates</span>
                            <span className="text-xs font-bold text-white tracking-tight">
                                {hasPending ? `${approvals.length} Gate${approvals.length > 1 ? 's' : ''} Pending` : 'No pending approvals'}
                            </span>
                        </div>
                    </div>

                    <span className={`text-[8px] font-black uppercase tracking-widest px-2 py-0.5 rounded border ${
                        hasPending
                            ? 'bg-amber-500/20 text-amber-400 border-amber-500/40'
                            : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                    }`}>
                        {hasPending ? 'Action Required' : 'Approval queue'}
                    </span>
                </div>

                {hasPending ? (
                    <div className="space-y-2 max-h-[130px] overflow-y-auto custom-scrollbar pr-1">
                        {approvals.slice(0, 2).map((item) => {
                            const isBusy = busyId !== null;
                            const canApprove = toolApprovalService.canApproveInThisSession(item);
                            const riskColor = item.riskTier === 'destructive'
                                ? 'bg-red-500/20 text-red-400 border-red-500/30'
                                : item.riskTier === 'write'
                                ? 'bg-amber-500/20 text-amber-400 border-amber-500/30'
                                : 'bg-blue-500/20 text-blue-400 border-blue-500/30';

                            return (
                                <div
                                    key={item.id}
                                    className="p-2.5 rounded-xl bg-black/40 border border-white/5 space-y-2 hover:border-white/10 transition-colors"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <div className="min-w-0 flex-1">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                                <span className="text-[11px] font-bold text-white truncate">{item.toolName}</span>
                                                <span className={`text-[7px] font-black uppercase px-1 py-0.2 rounded border ${riskColor}`}>
                                                    {item.riskTier}
                                                </span>
                                            </div>
                                            <p className="text-[9px] text-gray-400 truncate mt-0.5">{item.description || 'Action awaiting authorization'}</p>
                                            {item.toolName === 'report_bug' && typeof item.args?.title === 'string' && (
                                                <p className="text-[9px] text-gray-300 truncate mt-0.5">Report: {item.args.title}</p>
                                            )}
                                        </div>
                                    </div>

                                    {!canApprove && <p className="text-[10px] text-amber-300">Requested in another session. Approve it there, or deny it here and request it again.</p>}
                                    {/* Quick Actions: Approve / Deny */}
                                    <div className="flex items-center gap-1.5 pt-1">
                                        <button
                                            type="button"
                                            disabled={isBusy || !canApprove}
                                            onClick={(e) => handleApprove(item.id, e)}
                                            data-testid={`gate-approve-${item.id}`}
                                            className="flex-1 py-1 px-2 rounded-lg bg-emerald-500/20 hover:bg-emerald-500 text-emerald-300 hover:text-black font-bold text-[9px] uppercase tracking-wider flex items-center justify-center gap-1 transition-all disabled:opacity-50"
                                        >
                                            <Check size={10} />
                                            {isBusy ? '...' : 'Approve'}
                                        </button>
                                        <button
                                            type="button"
                                            disabled={isBusy}
                                            onClick={(e) => handleDeny(item.id, e)}
                                            data-testid={`gate-deny-${item.id}`}
                                            className="py-1 px-2 rounded-lg bg-red-500/15 hover:bg-red-500 text-red-400 hover:text-black font-bold text-[9px] uppercase tracking-wider flex items-center justify-center gap-1 transition-all disabled:opacity-50"
                                        >
                                            <X size={10} />
                                            Deny
                                        </button>
                                    </div>
                                </div>
                            );
                        })}
                        {approvals.length > 2 && (
                            <div className="text-center pt-1">
                                <span className="text-[8px] text-amber-400/80 font-bold uppercase tracking-wider">
                                    +{approvals.length - 2} more gate{approvals.length - 2 > 1 ? 's' : ''} in Quick-Action Banner
                                </span>
                            </div>
                        )}
                    </div>
                ) : (
                    <div className="space-y-1.5 py-1">
                        <p className="text-xs font-semibold text-gray-300">No approvals are waiting in this queue</p>
                        <p className="text-[10px] text-gray-500 leading-relaxed">
                            Requests sent to this approval queue appear here for review. An empty queue does not verify release readiness or operation safety.
                        </p>
                    </div>
                )}
            </div>

            <div className="mt-3 pt-2 border-t border-white/5 flex items-center justify-between text-[9px] text-gray-400">
                <span>Governance: <strong>Strict Gate</strong></span>
                <span className="text-gray-400">Review each action</span>
            </div>
        </div>
    );
}

export const WIDGET_RENDERERS: Record<WidgetType, () => React.ReactElement> = {
    streams_today: () => <StreamsTodayWidget />,
    revenue_consolidated: () => <ConsolidatedRevenueWidget initialMode="aggregate" />,
    project_timeline: () => <ProjectTimelineWidget />,
    approval_gates: () => <ApprovalGatesWidget />,
    next_release: () => <NextReleaseWidget />,
    top_track: () => <TopTrackWidget />,
    agent_activity: () => <AgentActivityWidget />,
    audience_growth: () => <AudienceGrowthWidget />,
    active_campaigns: () => <ActiveCampaignsWidget />,
    pending_tasks: () => <PendingTasksWidget />,
    social_engagement: () => <SocialEngagementWidget />,
    brand_identity: () => <BrandIdentityWidget />,
    merch_sales: () => <MerchSalesWidget />,
    tour_status: () => <TourStatusWidget />,
    cost_estimator: () => <CostEstimatorWidget />,
    recent_projects: () => <RecentProjects />,
    workspace_stats: () => <StatsRibbon />,
    storage_usage: () => <DataStorageManager />,
    knowledge_base: () => <KnowledgeBaseList />,
};



// eslint-disable-next-line react-refresh/only-export-components
export function formatEstimatedRunCost(cost: number): string {
    const safeCost = Number.isFinite(cost) ? Math.max(0, cost) : 0;
    return new Intl.NumberFormat('en-US', {
        style: 'currency',
        currency: 'USD',
        minimumFractionDigits: 2,
        maximumFractionDigits: safeCost > 0 && safeCost < 0.01 ? 4 : 2,
    }).format(safeCost);
}

export function CostEstimatorWidget() {
    const [mediaType, setMediaType] = useState<'video' | 'image'>('video');
    const [tier, setTier] = useState<'pro' | 'fast' | 'lite'>('pro');
    const [duration, setDuration] = useState<number>(8);
    const [count, setCount] = useState<number>(4);

    const videoCost = (() => {
        if (tier === 'pro') return duration * MODEL_PRICING['veo-3.1-generate-001'].perSecond;
        if (tier === 'fast') return duration * MODEL_PRICING['veo-3.1-fast-generate-001'].perSecond;
        return duration * MODEL_PRICING['veo-3.1-lite-generate-001'].perSecond;
    })();

    const imageCost = (() => {
        // Approximate image token sizes: ~13,400 tokens per 1K image
        // 13,400 / 1,000,000 = 0.0134 multiplier for output cost
        const TOKENS_PER_IMAGE = 13400;
        const perTokenCost = (modelId: keyof typeof MODEL_PRICING) =>
            // @ts-expect-error model pricing type indexing
            (MODEL_PRICING[modelId].output || 0) / 1000000;

        if (tier === 'pro') return count * TOKENS_PER_IMAGE * perTokenCost('gemini-3-pro-image');
        if (tier === 'fast') return count * TOKENS_PER_IMAGE * perTokenCost('gemini-3.1-flash-image');
        return count * TOKENS_PER_IMAGE * perTokenCost('imagen-4.0-fast-generate-001'); // fallback lite equivalent
    })();

    const activeCost = mediaType === 'video' ? videoCost : imageCost;
    const tierLabels = { pro: 'Pro', fast: 'Fast', lite: 'Lite' };

    return (
        <div className="flex flex-col h-full justify-between group/widget">
            <div>
                <div className="flex items-center gap-3 mb-4">
                    <div className="w-10 h-10 rounded-xl bg-emerald-500/20 flex items-center justify-center border border-emerald-500/30 shadow-[0_0_15px_rgba(16,185,129,0.2)] group-hover/widget:bg-emerald-500 group-hover/widget:text-black transition-all duration-500">
                        <DollarSign size={18} className="group-hover/widget:scale-110 transition-transform" />
                    </div>
                    <span className="text-[10px] font-black text-white/40 uppercase tracking-[0.2em]">Cost Estimator</span>
                </div>
                
                <div className="space-y-1">
                    <p data-testid="cost-estimator-value" className="text-2xl font-black text-white tracking-tighter">
                        {formatEstimatedRunCost(activeCost)}
                    </p>
                    <p className="text-[10px] text-gray-500 font-bold uppercase tracking-wider">Estimated Run Cost</p>
                </div>
            </div>

            <div className="mt-4 space-y-3">
                <div className="grid grid-cols-2 gap-2 bg-white/5 p-1 rounded-xl">
                    <button 
                        onClick={() => { setMediaType('video'); if (tier === 'lite') setTier('fast'); }}
                        className={`text-[9px] font-black uppercase tracking-widest py-1.5 rounded-lg transition-colors ${mediaType === 'video' ? 'bg-white/10 text-white shadow-sm' : 'text-white/40 hover:text-white/80'}`}
                    >
                        Video
                    </button>
                    <button 
                        onClick={() => { setMediaType('image'); if (tier === 'lite') setTier('fast'); }}
                        className={`text-[9px] font-black uppercase tracking-widest py-1.5 rounded-lg transition-colors ${mediaType === 'image' ? 'bg-white/10 text-white shadow-sm' : 'text-white/40 hover:text-white/80'}`}
                    >
                        Image
                    </button>
                </div>

                <div className="flex items-center justify-between">
                    <span className="text-[9px] font-black text-white/40 uppercase tracking-widest">Tier</span>
                    <div className="flex gap-1">
                        {(['pro', 'fast', 'lite'] as const).map(t => {
                            if (mediaType === 'image' && t === 'lite') return null;
                            return (
                                <button
                                    key={t}
                                    onClick={() => setTier(t)}
                                    className={`px-2 py-0.5 rounded text-[8px] font-black uppercase tracking-widest transition-colors ${tier === t ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' : 'bg-white/5 text-white/40 hover:bg-white/10'}`}
                                >
                                    {tierLabels[t]}
                                </button>
                            );
                        })}
                    </div>
                </div>

                <div className="flex items-center justify-between">
                    <span className="text-[9px] font-black text-white/40 uppercase tracking-widest">
                        {mediaType === 'video' ? 'Duration (s)' : 'Batch Size'}
                    </span>
                    <div className="flex items-center gap-2">
                        <button 
                            onClick={() => mediaType === 'video' ? setDuration(d => Math.max(1, d - 1)) : setCount(c => Math.max(1, c - 1))}
                            className="w-5 h-5 rounded bg-white/5 flex items-center justify-center text-white/60 hover:bg-white/10"
                        >
                            -
                        </button>
                        <span className="text-xs font-black w-4 text-center">{mediaType === 'video' ? duration : count}</span>
                        <button 
                            onClick={() => mediaType === 'video' ? setDuration(d => Math.min(60, d + 1)) : setCount(c => Math.min(100, c + 1))}
                            className="w-5 h-5 rounded bg-white/5 flex items-center justify-center text-white/60 hover:bg-white/10"
                        >
                            +
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
