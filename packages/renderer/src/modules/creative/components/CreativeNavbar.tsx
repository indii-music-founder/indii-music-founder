import React, { useState } from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { motion, AnimatePresence } from 'motion/react';

import { ScreenControl } from '@/services/screen/ScreenControlService';
import {
    Sparkles, Video, MonitorPlay, MessageSquare,
    Palette, Clock, Rocket, Cpu, ArrowLeft, ChevronLeft, ChevronRight
} from 'lucide-react';
import IntelligencePromptBuilder from '@/modules/creative/components/IntelligencePromptBuilder';
import { useToast } from '@/core/context/ToastContext';
import BrandAssetsDrawer from '@/modules/creative/components/BrandAssetsDrawer';
import HistoryDrawer from '@/modules/creative/components/HistoryDrawer';
import AgentCapabilityRegistry from '@/modules/creative/components/AgentCapabilityRegistry';
import CreativeJourney from '@/modules/creative/components/CreativeJourney';
import CanvasModePicker from '@/modules/creative/components/CanvasModePicker';

interface CreativeNavbarProps extends React.HTMLAttributes<HTMLDivElement> { embedded?: boolean }

export default function CreativeNavbar({ embedded = false, ...props }: CreativeNavbarProps) {
    const {
        creativePrompt,
        setCreativePrompt,
        generationMode,
        studioControls,
        enablePLPMode,
        disablePLPMode,
        showPromptBuilder,
        togglePromptBuilder,
        viewMode,
        viewModeBack,
        viewModeForward,
        _viewModeHistory,
        _viewModeIndex,
        goBackModule,
        currentModule,
        _navigationHistory,
        isOffline
    } = useStore(useShallow(state => ({
        creativePrompt: state.creativePrompt,
        setCreativePrompt: state.setCreativePrompt,
        generationMode: state.generationMode,
        studioControls: state.studioControls,
        enablePLPMode: state.enablePLPMode,
        disablePLPMode: state.disablePLPMode,
        showPromptBuilder: state.isPromptBuilderOpen,
        togglePromptBuilder: state.togglePromptBuilder,
        viewMode: state.viewMode,
        viewModeBack: state.viewModeBack,
        viewModeForward: state.viewModeForward,
        _viewModeHistory: state._viewModeHistory,
        _viewModeIndex: state._viewModeIndex,
        goBackModule: state.goBackModule,
        currentModule: state.currentModule,
        _navigationHistory: state._navigationHistory,
        isOffline: state.isOffline
    })));
    const toast = useToast();

    // ISSUE-1375: navigation state for Back/Forward controls.
    const canGoBackView = (_viewModeIndex ?? 0) > 0;
    const canGoForwardView = (_viewModeIndex ?? 0) < ((_viewModeHistory?.length ?? 1) - 1);
    const moduleHistory = _navigationHistory ?? [currentModule];
    const canGoBackModule = moduleHistory.lastIndexOf(currentModule) > 0;
    // Single active right-rail panel so they are mutually exclusive and can't
    // overlap/stack on top of each other (ISSUE-492).
    type RailPanel = 'brand' | 'history' | 'roster' | null;
    const [activePanel, setActivePanel] = useState<RailPanel>(null);
    const showBrandAssets = activePanel === 'brand';
    const showHistory = activePanel === 'history';
    const showRosterRegistry = activePanel === 'roster';
    const togglePanel = (p: Exclude<RailPanel, null>) => setActivePanel(prev => (prev === p ? null : p));

    return (
        <div {...props} className={`@container flex flex-col z-20 relative bg-[#060608]/90 backdrop-blur-xl border-b border-white/6 select-none ${props.className || ''}`}>
            {/* Header row. It shares the page with both side panels, so it sizes by
                its own width: labels give way to icons to keep one row, and only a
                header too narrow for the icons wraps. Groups never overlap. */}
            <div className={`flex items-center gap-2 px-3 py-2 flex-wrap ${embedded ? '' : 'min-h-12 justify-between md:px-4'}`}>
                {/* Left: Branding & Tabs */}
                <div className={`flex items-center gap-2 min-w-0 ${embedded ? 'basis-full flex-wrap' : 'max-w-full grow @3xl:gap-3'}`}>
                    {/* ISSUE-1375: Back/Forward navigation — one-click return
                        to the previous page (module) and previous view
                        (studio/canvas and every other creative view). */}
                    <div className="flex items-center gap-0.5 shrink-0 bg-white/[0.03] p-0.5 rounded-lg border border-white/5">
                        <button
                            hidden={embedded}
                            onClick={() => void goBackModule()}
                            disabled={!canGoBackModule}
                            title="Exit Module: Back to previous dashboard/module"
                            aria-label="Exit to previous module"
                            data-testid="creative-nav-back-module"
                            className="p-1.5 rounded-md text-gray-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                        >
                            <ArrowLeft size={14} />
                        </button>
                        <div hidden={embedded} className="h-3 w-px bg-white/10 mx-0.5" />
                        <button
                            onClick={() => viewModeBack()}
                            disabled={!canGoBackView}
                            title="Previous View Mode (e.g. canvas → studio)"
                            aria-label="Back to previous view"
                            data-testid="creative-nav-back-view"
                            className="p-1.5 rounded-md text-gray-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                        >
                            <ChevronLeft size={14} />
                        </button>
                        <button
                            onClick={() => viewModeForward()}
                            disabled={!canGoForwardView}
                            title="Next View Mode"
                            aria-label="Forward to next view"
                            data-testid="creative-nav-forward-view"
                            className="p-1.5 rounded-md text-gray-400 hover:text-white hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                        >
                            <ChevronRight size={14} />
                        </button>
                    </div>
                    <div className="flex items-center gap-2 text-gray-400 shrink-0">
                        {generationMode === 'video' ? (
                            <Video size={15} className="hidden text-blue-400 @3xl:block" />
                        ) : (
                            <Palette size={15} className="hidden text-green-400 @3xl:block" />
                        )}
                        <h1 className="text-xs font-bold text-gray-300 tracking-tight sr-only @3xl:not-sr-only">
                            {generationMode === 'video' ? 'Video Producer' : 'Studio'}
                        </h1>
                    </div>
                    <div className="hidden @3xl:flex items-center gap-1 text-[10px] text-gray-500 shrink-0">
                        {viewMode}
                    </div>

                    <div className="hidden h-3.5 w-px bg-white/8 mx-0.5 shrink-0 @3xl:block" />

                    {/* Journeys menu + Jev recommendation live in this row — no second bar. */}
                    <CreativeJourney />
                </div>

                <CanvasModePicker />

                <div className={`items-center gap-1.5 ${embedded ? 'flex flex-wrap' : 'ml-auto hidden md:flex flex-wrap justify-end'}`}>
                    <div className="flex items-center bg-white/4 p-0.5 rounded-lg border border-white/6">
                        <button
                            onClick={togglePromptBuilder}
                            data-testid="builder-btn"
                            aria-label="Builder"
                            title="Builder"
                            className={`flex items-center gap-1.5 px-1.5 @3xl:px-2.5 py-1 rounded-md transition-all text-[10px] font-bold uppercase tracking-wider
                                ${showPromptBuilder
                                    ? 'bg-green-500/15 text-green-300 shadow-[0_0_12px_rgba(168,85,247,0.1)]'
                                    : 'text-gray-500 hover:text-gray-300 hover:bg-white/4'}`}
                        >
                            <MessageSquare size={11} className={showPromptBuilder ? 'text-green-400' : ''} />
                            <span className="hidden @7xl:inline">Builder</span>
                        </button>
                        <button
                            onClick={() => togglePanel('brand')}
                            data-testid="brand-assets-btn"
                            aria-label="Brand"
                            title="Brand"
                            className={`flex items-center gap-1.5 px-1.5 @3xl:px-2.5 py-1 rounded-md transition-all text-[10px] font-bold uppercase tracking-wider
                                ${showBrandAssets
                                    ? 'bg-green-500/15 text-green-300 shadow-[0_0_12px_rgba(168,85,247,0.1)]'
                                    : 'text-gray-500 hover:text-gray-300 hover:bg-white/4'}`}
                        >
                            <Sparkles size={11} className={showBrandAssets ? 'text-green-400' : ''} />
                            <span className="hidden @7xl:inline">Brand</span>
                        </button>
                        <button
                            onClick={() => togglePanel('history')}
                            data-testid="history-btn"
                            aria-label="History"
                            title="Design history"
                            className={`flex items-center gap-1.5 px-1.5 @3xl:px-2.5 py-1 rounded-md transition-all text-[10px] font-bold uppercase tracking-wider
                                ${showHistory
                                    ? 'bg-green-500/15 text-green-300 shadow-[0_0_12px_rgba(168,85,247,0.1)]'
                                    : 'text-gray-500 hover:text-gray-300 hover:bg-white/4'}`}
                        >
                            <Clock size={11} className={showHistory ? 'text-green-400' : ''} />
                            <span className="hidden @7xl:inline">History</span>
                        </button>
                        <button
                            onClick={() => togglePanel('roster')}
                            aria-label="Roster"
                            title="Roster"
                            className={`flex items-center gap-1.5 px-1.5 @3xl:px-2.5 py-1 rounded-md transition-all text-[10px] font-bold uppercase tracking-wider
                                ${showRosterRegistry
                                    ? 'bg-green-500/15 text-green-300 shadow-[0_0_12px_rgba(168,85,247,0.1)]'
                                    : 'text-gray-500 hover:text-gray-300 hover:bg-white/4'}`}
                        >
                            <Cpu size={11} className={showRosterRegistry ? 'text-green-400' : ''} />
                            <span className="hidden @7xl:inline">Roster</span>
                        </button>
                    </div>


                    {/* PLP Mode Toggle */}
                    <button
                        onClick={() => {
                            if (studioControls.isPLPMode) {
                                disablePLPMode();
                                toast.success("PLP Mode deactivated");
                            } else {
                                enablePLPMode();
                                toast.success("PLP Mode activated: Ready to generate 15 ad variants");
                            }
                        }}
                        title={studioControls.isPLPMode ? "Disable PLP — Promote · Launch · Push" : "Enable PLP — Promote · Launch · Push (15 release-ready ad variants)"}
                        className={`flex items-center gap-1.5 px-1.5 @3xl:px-2.5 py-1 rounded-md border transition-all text-[10px] font-bold uppercase tracking-wider shrink-0
                            ${studioControls.isPLPMode
                                ? 'bg-indigo-600/30 border-indigo-500/50 text-indigo-300 shadow-[0_0_15px_rgba(99,102,241,0.3)] animate-pulse'
                                : 'bg-white/3 border-white/6 text-gray-500 hover:text-gray-300 hover:bg-white/6'}`}
                    >
                        <Rocket size={11} className={studioControls.isPLPMode ? "text-indigo-400" : ""} />
                        <span className="hidden @3xl:inline">PLP</span>
                    </button>

                    <div className="hidden h-3.5 w-px bg-white/8 mx-0.5 shrink-0 @3xl:block" />

                    {/* System Status */}
                    <div
                        className="flex items-center gap-1.5 px-1.5 py-0.5 bg-white/3 rounded-md border border-white/6 shrink-0"
                        title={isOffline ? 'Network Offline — Cloud sync paused' : 'Autonomous Systems Status: Online'}
                    >
                        <div
                            className={isOffline
                                ? 'w-1.5 h-1.5 rounded-full bg-amber-500 shadow-[0_0_6px_rgba(245,158,11,0.4)]'
                                : 'w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse shadow-[0_0_6px_rgba(16,185,129,0.4)]'}
                        />
                        <span className="text-[8px] font-mono text-white/40 uppercase tracking-widest hidden @7xl:block">
                            {isOffline ? 'OFFLINE' : 'ONLINE'}
                        </span>
                    </div>

                    {/* Projector */}
                    <button
                        onClick={async () => {
                            const granted = await ScreenControl.requestPermission();
                            if (granted) {
                                // ISSUE-1457: Open identifiable projector target instead of cloning default studio
                                const isVideo = generationMode === 'video' || viewMode === 'video_production';
                                const targetUrl = isVideo ? '/video-popout' : `${window.location.pathname}?projector=true`;
                                ScreenControl.openProjectorWindow(targetUrl);
                            } else {
                                toast.error('Screen Control API not supported or permission denied.');
                            }
                        }}
                        title="Open Projector"
                        aria-label="Open Projector"
                        className="p-1 text-gray-600 hover:text-blue-400 hover:bg-blue-500/10 rounded-md transition-colors shrink-0"
                    >
                        <MonitorPlay size={13} />
                    </button>
                </div>
            </div>

            {/* Prompt Builder — Full-width horizontal overlay below navbar */}
            <AnimatePresence>
                {showPromptBuilder && (
                    <motion.div
                        initial={{ opacity: 0, y: -8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -8 }}
                        transition={{ duration: 0.15, ease: 'easeOut' }}
                        className="relative z-50 bg-[#0a0a0c]/98 backdrop-blur-xl border-b border-white/10 shadow-xl"
                    >
                        <IntelligencePromptBuilder
                            onAddTag={(tag) => setCreativePrompt(creativePrompt ? `${creativePrompt}, ${tag}` : tag)}
                            currentPrompt={creativePrompt}
                            onSetPrompt={setCreativePrompt}
                        />
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Brand Assets Drawer */}
            {showBrandAssets && (
                <BrandAssetsDrawer onClose={() => setActivePanel(null)} />
            )}

            {/* Unified History Drawer (Versions + Prompts) — ISSUE-496 */}
            {showHistory && (
                <HistoryDrawer onClose={() => setActivePanel(null)} />
            )}

            {/* Roster Capability Registry */}
            <AnimatePresence>
                {showRosterRegistry && (
                    <AgentCapabilityRegistry onClose={() => setActivePanel(null)} />
                )}
            </AnimatePresence>

        </div>
    );
}
