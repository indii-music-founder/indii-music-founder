import * as React from 'react';
import { useState, useRef, useEffect } from 'react';
import { MapPin, Sparkles, Megaphone, ExternalLink, RefreshCw, Filter, Download } from 'lucide-react';
import { MarketingService } from '@/services/marketing/MarketingService';
import { CampaignAsset } from '@/modules/marketing/types';
import { VenueScoutService, ScoutEvent } from '@/modules/agent/services/VenueScoutService';
import { useAgentStore } from '@/modules/agent/store/AgentStore';
import { VenueCard } from '@/modules/agent/components/VenueCard';
import { ScoutMapVisualization } from '@/modules/agent/components/ScoutMapVisualization';
import { useMobile } from '@/hooks/useMobile';
import { AgentSidebar } from '@/modules/agent/components/AgentSidebar';
import { AgentToolbar } from '@/modules/agent/components/AgentToolbar';
import { ScoutControls } from '@/modules/agent/components/ScoutControls';
import { SpecialistSelector } from '@/modules/agent/components/SpecialistSelector';
import { TaskTracker } from '@/modules/agent/components/TaskTracker';
import { useToast } from '@/core/context/ToastContext';
import { RosterService } from '@/modules/agent/services/RosterService';
import { Venue } from '@/modules/agent/types';
import { logger } from '@/utils/logger';
import { ModuleErrorBoundary } from '@/core/components/ModuleErrorBoundary';
import { MessageItem } from '@/core/components/chat/ChatMessage';
import { PromptArea } from '@/core/components/command-bar/PromptArea';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { useTranslation } from 'react-i18next';
import { AgentLoopMonitor } from '@/modules/agent/components/AgentLoopMonitor';
import { isFirebaseE2EMockEnabled } from '@/utils/e2eMode';
import { getColorForModule } from '@/core/theme/moduleColors';
import { DepartmentJourneyBar } from '@/components/layout/DepartmentJourneyBar';

const InboxTabNew = React.lazy(() => import('@/modules/agent/components/InboxTab'));

const agentColor = getColorForModule('agent');

const STATUS_COLORS: Record<string, string> = {
    active: `${agentColor.bg} ${agentColor.text} border ${agentColor.border}/30`,
    scheduled: 'bg-blue-500/20 text-blue-400 border-blue-500/30',
    expired: 'bg-slate-700/50 text-slate-500 border-slate-700',
};

const CampaignsTab: React.FC = () => {
    const { t } = useTranslation();
    const setModule = useStore(state => state.setModule);
    const [campaigns, setCampaigns] = React.useState<CampaignAsset[]>([]);
    const [loading, setLoading] = React.useState(true);
    const moduleColor = getColorForModule('agent');

    const fetchCampaigns = React.useCallback(async () => {
        setLoading(true);
        try {
            const data = await MarketingService.getCampaigns();
            setCampaigns(data);
        } finally {
            setLoading(false);
        }
    }, []);

    React.useEffect(() => { fetchCampaigns(); }, [fetchCampaigns]);

    React.useEffect(() => {
        if (!import.meta.env.DEV && !isFirebaseE2EMockEnabled()) return;

        const handleTestSetCampaigns = (event: Event) => {
            const customEvent = event as CustomEvent<{ campaigns?: CampaignAsset[] }>;
            if (Array.isArray(customEvent.detail?.campaigns)) {
                setCampaigns(customEvent.detail.campaigns);
                setLoading(false);
            }
        };

        window.addEventListener('TEST_INJECT_AGENT_CAMPAIGNS', handleTestSetCampaigns);
        return () => window.removeEventListener('TEST_INJECT_AGENT_CAMPAIGNS', handleTestSetCampaigns);
    }, []);

    return (
        <div className="absolute inset-0 overflow-y-auto custom-scrollbar p-4 md:p-6 space-y-4">
            <div className="flex items-center justify-between">
                <h2 className="text-lg font-semibold text-white flex items-center gap-2">
                    <Megaphone size={18} className={moduleColor.text} /> {t('agent.tabs.campaigns')}
                </h2>
                <button
                    onClick={fetchCampaigns}
                    className="p-2 text-slate-400 hover:text-white transition-colors rounded-lg hover:bg-slate-800"
                    aria-label="Refresh campaigns"
                >
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
            </div>

            {loading ? (
                <div className="space-y-3">
                    {[1, 2, 3].map(i => (
                        <div key={i} className="h-20 bg-slate-900 rounded-xl animate-pulse border border-slate-800" />
                    ))}
                </div>
            ) : campaigns.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 text-slate-600 space-y-3">
                    <Megaphone size={20} className="opacity-30" />
                    <p className="text-sm">{t('agent.campaigns.noCampaigns')}</p>
                    <button
                        onClick={() => void setModule('marketing')}
                        className={`text-xs ${moduleColor.text} ${moduleColor.hoverText} flex items-center gap-1 transition-colors cursor-pointer bg-transparent border-none p-0`}
                    >
                        {t('agent.campaigns.goToMarketing')} <ExternalLink size={10} />
                    </button>
                </div>
            ) : (
                <div className="space-y-3">
                    {campaigns.map((c) => (
                        <div key={c.id ?? c.title} className="bg-slate-900 rounded-xl border border-slate-800 p-4 hover:border-slate-700 transition-colors">
                            <div className="flex items-start justify-between gap-3">
                                <div className="flex-1 min-w-0">
                                    <p className="text-sm font-medium text-white truncate">{c.title}</p>
                                    {c.description && (
                                        <p className="text-xs text-slate-500 mt-0.5 line-clamp-1">{c.description}</p>
                                    )}
                                    <p className="text-xs text-slate-600 mt-1">
                                        {c.startDate}{c.endDate ? ` → ${c.endDate}` : ''} · {c.durationDays}d · {c.posts.length} posts
                                    </p>
                                </div>
                                <span className={`text-xs px-2 py-0.5 rounded-full border capitalize flex-shrink-0 ${STATUS_COLORS[c.status] ?? STATUS_COLORS['expired']}`}>
                                    {c.status}
                                </span>
                            </div>
                            {c.budget !== undefined && (
                                <p className="text-xs text-slate-500 mt-2">{t('agent.campaigns.budget', { amount: '$' + c.budget.toLocaleString('en-US') })}</p>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
};

// No hardcoded inbox data — messages come from connected email integrations.

/** Messages rendered per page in the agent chat (ISSUE-1814). */
const AGENT_CHAT_MESSAGE_BATCH_SIZE = 40;

const AgentDashboard: React.FC = () => {
    const { t } = useTranslation();
    const moduleColor = getColorForModule('agent');
    // Hooks must be called unconditionally before early returns
    const [activeTab, setActiveTab] = useState<'scout' | 'campaigns' | 'inbox' | 'chat' | 'tasks' | 'loops'>('scout');
    const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null);
    const chatBottomRef = useRef<HTMLDivElement>(null);
    const { agentMessages } = useStore(useShallow(s => ({ agentMessages: s.agentHistory })));

    // ISSUE-1814: the chat rendered the whole history at once (~130,000 elements on a
    // long account) and then smooth-scrolled a million-pixel page, leaving the message
    // area blank. Render the newest messages and load older ones on request.
    const [visibleMessageCount, setVisibleMessageCount] = useState(AGENT_CHAT_MESSAGE_BATCH_SIZE);
    const firstVisibleMessageIndex = Math.max(0, agentMessages.length - visibleMessageCount);
    const visibleMessages = agentMessages.slice(firstVisibleMessageIndex);
    const hasScrolledChatRef = useRef(false);

    // Keep the newest message in view: jump on first open, glide for new messages.
    useEffect(() => {
        if (activeTab !== 'chat') {
            hasScrolledChatRef.current = false;
            return;
        }
        chatBottomRef.current?.scrollIntoView({ behavior: hasScrolledChatRef.current ? 'smooth' : 'auto' });
        hasScrolledChatRef.current = true;
    }, [agentMessages.length, activeTab]);
    const { venues, isScanning, setScanning, addVenue } = useAgentStore();
    const { showToast } = useToast();
    const [city, setCity] = useState('Nashville');
    const [genre, setGenre] = useState('Rock');
    const [scanStatus, setScanStatus] = useState<string>(t('agent.scout.ready'));

    // Reactive mobile detection via centralized hook
    const { isAnyPhone } = useMobile();

    // On mobile, default to 'chat' tab and hide desktop-only features
    const _defaultTab = isAnyPhone ? 'chat' : 'scout';
    // Set initial tab to appropriate default based on device
    useEffect(() => {
        if (isAnyPhone && activeTab === 'scout') {
            setActiveTab('chat');
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isAnyPhone]);

    const handleAddToRoster = async (venue: Venue) => {
        try {
            await RosterService.addToRoster(venue);
            showToast(`Added ${venue.name} to roster`, 'success');
        } catch (error: unknown) {
            logger.error('Failed to add to roster:', error);
            showToast('Failed to add venue to roster', 'error');
            throw error; // Let the card handle the loading state reset
        }
    };

    const handleScan = async () => {
        setScanning(true);
        setScanStatus(t('agent.scout.initializing'));

        try {
            const results = await VenueScoutService.searchVenues(
                city,
                genre,
                false,
                (event: ScoutEvent) => {
                    setScanStatus(event.message);
                }
            );

            // Dedup before adding
            let newCount = 0;
            results.forEach(v => {
                const exists = venues.find(existing => existing.id === v.id);
                if (!exists) {
                    addVenue(v as Venue);
                    newCount++;
                }
            });

            if (newCount === 0 && results.length > 0) {
                setScanStatus(t('agent.scout.scanCompleteNoNew', { count: results.length }));
            } else {
                setScanStatus(t('agent.scout.missionComplete', { count: newCount }));
            }

        } catch (e: unknown) {
            logger.error("Scan failed", e);
            setScanStatus(t('agent.scout.missionFailed'));
        } finally {
            setScanning(false);
        }
    };

    return (
        <ModuleErrorBoundary moduleName="Agent">
            <div className="flex h-full w-full bg-slate-950 text-white font-sans overflow-hidden">
                {/* Standardized Agent Sidebar — hidden on mobile */}
                {!isAnyPhone && <AgentSidebar activeTab={activeTab} setActiveTab={setActiveTab} />}

                {/* Main Content Area */}
                <div className="flex-1 flex flex-col min-w-0 bg-[--background]">
                    {/* Mobile Tab Strip — visible only on phones */}
                    {isAnyPhone && (
                        <div className="flex items-center gap-2 px-4 py-3 border-b border-slate-800 overflow-x-auto shrink-0 no-scrollbar">
                            {(['chat', 'tasks', 'campaigns', 'inbox', 'loops'] as const).map((tab) => (
                                <button
                                    key={tab}
                                    onClick={() => setActiveTab(tab)}
                                    className={`px-4 py-2.5 rounded-lg text-xs font-medium transition-all whitespace-nowrap ${activeTab === tab
                                        ? `${moduleColor.bg} ${moduleColor.text} border ${moduleColor.border}`
                                        : 'text-slate-400 hover:text-white hover:bg-slate-800'
                                        }`}
                                >
                                    {t(`agent.tabs.${tab}`)}
                                </button>
                            ))}
                        </div>
                    )}
                    {/* Top Toolbar — hide on mobile (tab strip replaces it) */}
                    {!isAnyPhone && (
                        <AgentToolbar
                            left={
                                <div className="flex items-center gap-3">
                                    <h2 className="font-bold text-lg text-white tracking-tight">{t('agent.title')}</h2>
                                    <span className="text-slate-600">/</span>
                                    <span className={`flex items-center gap-2 ${moduleColor.text} text-sm font-medium ${moduleColor.bg} px-2 py-0.5 rounded-full border ${moduleColor.border}`}>
                                        <Sparkles size={12} />
                                        {t(`agent.tabs.${activeTab}`)}
                                    </span>
                                </div>
                            }
                            right={
                                <div className="flex items-center gap-3">
                                    <DepartmentJourneyBar
                                        department="agent"
                                        activeTab={activeTab}
                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                        onSelectTab={(t) => setActiveTab(t as any)}
                                        itemCount={venues.length}
                                    />
                                    <span className="hidden xl:inline text-[11px] text-slate-500 font-mono">
                                        v2.4.0-alpha
                                    </span>
                                </div>
                            }
                        />
                    )}

                    {/* Workspace Content */}
                    <div className="flex-1 flex flex-col overflow-hidden relative">

                        {activeTab === 'scout' && (
                            <div data-testid="agent-content-scout" className="absolute inset-0 overflow-y-auto custom-scrollbar p-6">
                                <div className="max-w-7xl mx-auto space-y-6">

                                    {/* Hero Section */}
                                    <div className="space-y-6">
                                        <div className="space-y-2">
                                            <h1 className="text-xl font-bold text-white tracking-tight">{t('agent.scout.title')}</h1>
                                            <p className="text-base text-slate-400 max-w-2xl">
                                                {t('agent.scout.description')}
                                            </p>
                                        </div>

                                        {/* Control Bar - "Platinum Polish" */}
                                        <div className="max-w-4xl">
                                            <ScoutControls
                                                city={city}
                                                setCity={setCity}
                                                genre={genre}
                                                setGenre={setGenre}
                                                handleScan={handleScan}
                                                isScanning={isScanning}
                                            />
                                        </div>
                                    </div>

                                    {/* Visualization Area - conditionally rendered */}
                                    {isScanning && (
                                        <div className="rounded-2xl overflow-hidden border border-slate-700/50 shadow-2xl">
                                            <ScoutMapVisualization status={scanStatus} />
                                        </div>
                                    )}

                                    {/* Results Grid */}
                                    {!isScanning && (
                                        <div className="space-y-4">
                                            <div className="flex items-center justify-between">
                                                <h3 className="text-sm font-semibold text-slate-500 uppercase tracking-wider">
                                                    {t('agent.scout.scoutedVenues', { count: venues.length })}
                                                </h3>
                                            </div>

                                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
                                                {venues.map(venue => (
                                                    <VenueCard
                                                        key={venue.id}
                                                        venue={venue}
                                                        onAdd={handleAddToRoster}
                                                    />
                                                ))}
                                                {venues.length === 0 && (
                                                    <div className="col-span-full py-12 flex flex-col items-center justify-center text-slate-600 border border-dashed border-slate-800 rounded-2xl bg-slate-900/20">
                                                        <div className="w-10 h-10 bg-slate-900 rounded-full flex items-center justify-center mb-4 shadow-inner shadow-black/50">
                                                            <MapPin size={20} className="opacity-40" />
                                                        </div>
                                                        <p className="text-base font-medium text-slate-400">{t('agent.scout.noVenues')}</p>
                                                        <p className="text-sm">{t('agent.scout.configureParams')}</p>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {activeTab === 'chat' && (
                            <div data-testid="agent-content-chat" className="flex flex-col h-full overflow-hidden">
                                {/* Specialist selector toolbar */}
                                <div className="flex items-center gap-3 px-4 py-3 border-b border-slate-800 shrink-0">
                                    <span className="text-xs text-slate-500 font-medium">{t('agent.chat.routeTo')}</span>
                                    <SpecialistSelector
                                        selectedAgentId={selectedAgentId}
                                        onSelect={setSelectedAgentId}
                                    />
                                    {/* Item 405: Export Chat transcript */}
                                    {agentMessages.length > 0 && (
                                        <button
                                            onClick={() => {
                                                const lines = agentMessages.map(m =>
                                                    `[${new Date(m.timestamp ?? Date.now()).toISOString()}] ${m.role === 'user' ? 'You' : 'Agent'}: ${(m as { content?: string, text?: string }).content ?? m.text ?? ''}`
                                                );
                                                const blob = new Blob([lines.join('\n\n')], { type: 'text/plain' });
                                                const url = URL.createObjectURL(blob);
                                                const a = document.createElement('a');
                                                a.href = url;
                                                a.download = `agent-chat-${new Date().toISOString().slice(0, 10)}.txt`;
                                                a.click();
                                                URL.revokeObjectURL(url);
                                            }}
                                            className="ml-auto p-1.5 rounded-md hover:bg-slate-800 text-slate-500 hover:text-slate-300 transition-colors"
                                            title={t('agent.chat.exportTranscript')}
                                        >
                                            <Download size={14} />
                                        </button>
                                    )}
                                </div>

                                {/* Message history */}
                                <div className="flex-1 overflow-y-auto custom-scrollbar px-4 py-4 space-y-2">
                                    {agentMessages.length === 0 && (
                                        <div className="flex flex-col items-center justify-center h-full text-slate-600 space-y-3">
                                            <Sparkles size={28} className="opacity-40" />
                                            <p className="text-sm">{t('agent.chat.startConversation')}</p>
                                        </div>
                                    )}
                                    {firstVisibleMessageIndex > 0 && (
                                        <div className="flex justify-center pb-3">
                                            <button
                                                type="button"
                                                onClick={() => setVisibleMessageCount(count => count + AGENT_CHAT_MESSAGE_BATCH_SIZE)}
                                                className="rounded-full border border-white/10 bg-white/5 px-4 py-2 text-xs font-semibold text-white/60 transition-colors hover:bg-white/10 hover:text-white"
                                            >
                                                Show earlier messages ({firstVisibleMessageIndex} remaining)
                                            </button>
                                        </div>
                                    )}
                                    {visibleMessages.map((msg) => (
                                        <MessageItem key={msg.id} msg={msg} />
                                    ))}
                                    <div ref={chatBottomRef} />
                                </div>

                                {/* Inline prompt area */}
                                <div className="shrink-0 border-t border-slate-800 px-4 py-3">
                                    <PromptArea />
                                </div>
                            </div>
                        )}

                        {activeTab === 'tasks' && (
                            <div data-testid="agent-content-tasks" className="h-full overflow-hidden">
                                <TaskTracker />
                            </div>
                        )}
                        
                        {activeTab === 'loops' && (
                            <div data-testid="agent-content-loops" className="absolute inset-0 overflow-y-auto custom-scrollbar p-6 bg-[--background]">
                                <div className="max-w-4xl mx-auto space-y-6">
                                    <h1 className="text-xl font-bold text-white tracking-tight">Automated Loops</h1>
                                    <AgentLoopMonitor />
                                </div>
                            </div>
                        )}

                        {activeTab !== 'scout' && activeTab !== 'chat' && activeTab !== 'tasks' && activeTab !== 'campaigns' && activeTab !== 'inbox' && activeTab !== 'loops' && (
                            <div className="flex flex-col items-center justify-center h-full text-slate-500 space-y-4">
                                <div className="p-4 bg-slate-900 rounded-full border border-slate-800">
                                    <Filter size={20} className="opacity-50" />
                                </div>
                            </div>
                        )}

                        {activeTab === 'campaigns' && (
                            <div data-testid="agent-content-campaigns" className="h-full relative">
                                <CampaignsTab />
                            </div>
                        )}

                        {activeTab === 'inbox' && (
                            <div data-testid="agent-content-inbox" className="h-full relative">
                                <React.Suspense fallback={<div className="flex items-center justify-center h-full"><div className="text-sm text-slate-500">{t('agent.inbox.loading')}</div></div>}>
                                    <InboxTabNew />
                                </React.Suspense>
                            </div>
                        )}

                    </div>
                </div>
            </div>
        </ModuleErrorBoundary>
    );
};

export default AgentDashboard;
