import React from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { ChevronLeft, ChevronRight, Layers, Folder, Bot, Sparkles, SlidersHorizontal, FileText, ShieldAlert, Book } from 'lucide-react';
// Lazy-load subpanels to reduce the eager bundle footprint of RightPanel and the core entry chunk
const StudioControlsPanel = React.lazy(() => import('@/core/components/right-panel/StudioControlsPanel'));
const WorkflowPanel = React.lazy(() => import('@/core/components/right-panel/WorkflowPanel'));
const KnowledgePanel = React.lazy(() => import('@/core/components/right-panel/KnowledgePanel'));
const AssetsPanel = React.lazy(() => import('@/core/components/right-panel/AssetsPanel'));
const ArtifactsPanel = React.lazy(() => import('@/core/components/right-panel/ArtifactsPanel'));
const ToolApprovalsPanel = React.lazy(() => import('@/core/components/right-panel/ToolApprovalsPanel'));
const MarketingPanel = React.lazy(() => import('@/core/components/right-panel/MarketingPanel'));
// The chat tab imports the chat renderer, the prompt box and the agent runtime: load it when it is first shown.
const AgentChatPanel = React.lazy(() => import('@/core/components/right-panel/AgentChatPanel'));

const PanelSuspense = ({ children }: { children: React.ReactNode }) => (
    <React.Suspense fallback={
        <div className="flex flex-col items-center justify-center h-full p-8 space-y-4 animate-pulse">
            <div className="w-12 h-12 rounded-full bg-white/5" />
            <div className="h-4 w-32 bg-white/5 rounded animate-pulse" />
            <div className="h-3 w-48 bg-white/5 rounded animate-pulse" />
        </div>
    }>
        {children}
    </React.Suspense>
);
import { motion, AnimatePresence } from 'motion/react';
import { cn } from '@/lib/utils';
import { getRightPanelLayout, MIN_RIGHT_PANEL_WIDTH } from '@/core/layout/workspaceWidthBudget';
export default function RightPanel() {

    const {
        currentModule,

        isRightPanelOpen,
        toggleRightPanel,
        rightPanelTab,
        setRightPanelTab,
        generatedHistory,
        userProfileId,
        rightPanelWidth,
        setRightPanelWidth,
        isSidebarOpen,
    } = useStore(
        useShallow(state => ({
            currentModule: state.currentModule,

            isRightPanelOpen: state.isRightPanelOpen,
            toggleRightPanel: state.toggleRightPanel,
            rightPanelTab: state.rightPanelTab,
            setRightPanelTab: state.setRightPanelTab,
            generatedHistory: state.generatedHistory,
            userProfileId: state.userProfile?.id,
            rightPanelWidth: state.rightPanelWidth,
            setRightPanelWidth: state.setRightPanelWidth,
            isSidebarOpen: state.isSidebarOpen,
        }))
    );

    const [isCreationsCollapsed, setIsCreationsCollapsed] = React.useState(true);
    const [shouldPulseCreations, setShouldPulseCreations] = React.useState(false);

    React.useEffect(() => {
        if (generatedHistory.length === 0 || typeof window === 'undefined') return;
        const key = `indii:creations-affordance-seen:${userProfileId || 'anonymous'}`;
        setShouldPulseCreations(window.localStorage.getItem(key) !== 'true');
    }, [generatedHistory.length, userProfileId]);

    const acknowledgeCreationsAffordance = React.useCallback(() => {
        if (typeof window !== 'undefined') {
            window.localStorage.setItem(`indii:creations-affordance-seen:${userProfileId || 'anonymous'}`, 'true');
        }
        setShouldPulseCreations(false);
    }, [userProfileId]);
    const [viewportWidth, setViewportWidth] = React.useState(() =>
        typeof window === 'undefined' ? 1440 : window.innerWidth,
    );

    React.useEffect(() => {
        // rAF-coalesce resize: one state write per animation frame instead
        // of one per native resize event (drag-resizing fires many/sec).
        let frame: number | null = null;
        const onResize = () => {
            if (frame !== null) return;
            frame = requestAnimationFrame(() => {
                frame = null;
                setViewportWidth(window.innerWidth);
            });
        };
        window.addEventListener('resize', onResize);
        return () => {
            window.removeEventListener('resize', onResize);
            if (frame !== null) cancelAnimationFrame(frame);
        };
    }, []);

    const { maxPanelWidth, canOpenPanel, isPanelOpen, effectivePanelWidth } = getRightPanelLayout({
        viewportWidth,
        isSidebarOpen: Boolean(isSidebarOpen),
        isRightPanelOpen,
        preferredPanelWidth: rightPanelWidth,
    });
    // ISSUE-1712: publish the panel's width so full-screen dialogs can centre in
    // the space beside it instead of under it (the panel stays usable, e.g. to
    // pick a cover from Project Assets while Create Release is open).
    React.useEffect(() => {
        const root = document.documentElement;
        root.style.setProperty('--right-panel-width', `${Math.max(0, Math.round(effectivePanelWidth))}px`);
        return () => { root.style.removeProperty('--right-panel-width'); };
    }, [effectivePanelWidth]);
    React.useEffect(() => {
        const MODULES_WITH_CONTEXT = ['creative', 'video', 'workflow', 'knowledge', 'marketing'];
        if (isPanelOpen && rightPanelTab === 'context' && !MODULES_WITH_CONTEXT.includes(currentModule)) {
            setRightPanelTab('agent');
        }
    }, [isPanelOpen, rightPanelTab, currentModule, setRightPanelTab]);

    // Render content based on the active Omni-Panel tab
    const renderContent = () => {
        // TAB 3: AGENT
        if (rightPanelTab === 'agent') {
            return (
                <PanelSuspense>
                    <AgentChatPanel
                        isCreationsCollapsed={isCreationsCollapsed}
                        setIsCreationsCollapsed={setIsCreationsCollapsed}
                        shouldPulseCreations={shouldPulseCreations}
                        acknowledgeCreationsAffordance={acknowledgeCreationsAffordance}
                    />
                </PanelSuspense>
            );
        }

        // TAB 2: ASSETS
        if (rightPanelTab === 'assets') {
            return (
                <PanelSuspense>
                    <AssetsPanel toggleRightPanel={toggleRightPanel} />
                </PanelSuspense>
            );
        }

        // TAB: KNOWLEDGE BASE (Cross-department semantic grounding)
        if (rightPanelTab === 'knowledge') {
            return (
                <PanelSuspense>
                    <KnowledgePanel toggleRightPanel={toggleRightPanel} />
                </PanelSuspense>
            );
        }

        // TAB: ARTIFACTS
        if (rightPanelTab === 'artifacts') {
            return (
                <PanelSuspense>
                    <ArtifactsPanel toggleRightPanel={toggleRightPanel} />
                </PanelSuspense>
            );
        }

        // TAB: APPROVALS (ISSUE-1116) — pending requiresApproval:true tool calls
        if (rightPanelTab === 'approvals') {
            return (
                <PanelSuspense>
                    <ToolApprovalsPanel toggleRightPanel={toggleRightPanel} />
                </PanelSuspense>
            );
        }

        // TAB 1: CONTEXT
        switch (currentModule) {
            case 'creative':
                return (
                    <PanelSuspense>
                        <StudioControlsPanel toggleRightPanel={toggleRightPanel} />
                    </PanelSuspense>
                );
            case 'workflow':
                return (
                    <PanelSuspense>
                        <WorkflowPanel toggleRightPanel={toggleRightPanel} />
                    </PanelSuspense>
                );
            case 'knowledge':
                return (
                    <PanelSuspense>
                        <KnowledgePanel toggleRightPanel={toggleRightPanel} />
                    </PanelSuspense>
                );
            case 'marketing':
                return (
                    <PanelSuspense>
                        <MarketingPanel toggleRightPanel={toggleRightPanel} />
                    </PanelSuspense>
                );
            default:
                return (
                    <div className="flex flex-col h-full">
                        <div className="p-4 flex justify-end">
                            <button onClick={toggleRightPanel} className="p-1 hover:bg-white/10 rounded text-gray-400 hover:text-white transition-colors" aria-label="Close Panel">
                                <ChevronRight size={16} />
                            </button>
                        </div>
                        <div className="flex-1 p-8 flex flex-col items-center justify-center text-center space-y-4">
                            <motion.div
                                className="w-16 h-16 bg-white/5 rounded-full flex items-center justify-center"
                                animate={{
                                    scale: [1, 1.05, 1],
                                    opacity: [0.6, 1, 0.6],
                                    boxShadow: ['0 0 0px rgba(255,255,255,0)', '0 0 20px rgba(255,255,255,0.1)', '0 0 0px rgba(255,255,255,0)']
                                }}
                                transition={{
                                    duration: 4,
                                    repeat: Infinity,
                                    ease: "easeInOut"
                                }}
                            >
                                <Layers size={24} className="text-gray-500" />
                            </motion.div>
                            <div>
                                <h3 data-testid="no-tool-selected" className="text-sm font-medium text-gray-300">No Tool Selected</h3>
                                <p className="text-xs text-gray-500 mt-1 max-w-[200px] mx-auto">Select a tool from the sidebar to view its controls.</p>
                                <div className="mt-4 flex items-center justify-center text-[10px] text-gray-500 font-medium">
                                    <kbd className="px-1.5 py-px bg-white/5 border border-white/10 rounded font-mono mr-1">⌘</kbd>
                                    <kbd className="px-1.5 py-px bg-white/5 border border-white/10 rounded font-mono mr-2 text-gray-400">K</kbd>
                                    Quick Search / Commands
                                </div>
                            </div>
                        </div>
                    </div>
                );
        }
    };

    const tabs = [
        { id: 'context', icon: SlidersHorizontal, label: 'Context Controls' },
        { id: 'assets', icon: Folder, label: 'Project Assets' },
        { id: 'knowledge', icon: Book, label: 'Knowledge Base' },
        { id: 'artifacts', icon: FileText, label: 'Artifacts' },
        { id: 'approvals', icon: ShieldAlert, label: 'Approvals' },
        { id: 'agent', icon: Bot, label: 'Omni Agent' }
    ] as const;

    return (
        <motion.aside
            aria-label="Context panel"
            initial={false}
            animate={{ width: effectivePanelWidth }}
            transition={{ type: "spring", stiffness: 300, damping: 30 }}
            className="h-full border-l border-border bg-card/80 backdrop-blur-xl shrink-0 hidden lg:flex flex-row overflow-hidden z-20 shadow-2xl relative"
        >
            {isPanelOpen && (
                <div 
                    className="absolute left-0 top-0 bottom-0 w-1.5 cursor-col-resize hover:bg-white/10 active:bg-white/20 transition-colors z-50"
                    onPointerDown={(e) => {
                        const startX = e.clientX;
                        const startWidth = effectivePanelWidth;
                        
                        const onPointerMove = (moveEvent: PointerEvent) => {
                            const delta = startX - moveEvent.clientX;
                            const newWidth = Math.max(MIN_RIGHT_PANEL_WIDTH, Math.min(maxPanelWidth, startWidth + delta));
                            setRightPanelWidth(newWidth);
                        };
                        
                        const onPointerUp = () => {
                            window.removeEventListener('pointermove', onPointerMove);
                            window.removeEventListener('pointerup', onPointerUp);
                            document.body.style.cursor = '';
                        };
                        
                        document.body.style.cursor = 'col-resize';
                        window.addEventListener('pointermove', onPointerMove);
                        window.addEventListener('pointerup', onPointerUp);
                    }}
                />
            )}
            <AnimatePresence mode="wait">
                {isPanelOpen && (
                    <motion.div
                        key="expanded"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.2 }}
                        className="min-w-0 flex-1 overflow-hidden relative"
                    >
                        {renderContent()}
                    </motion.div>
                )}
            </AnimatePresence>

            <div
                className="w-12 shrink-0 flex flex-col items-center py-4 gap-4 border-l border-border/70 bg-card"
                data-testid="right-panel-rail"
            >
                <button
                    onClick={toggleRightPanel}
                    className="p-2 hover:bg-white/10 rounded-xl text-gray-400 hover:text-white transition-colors mb-4"
                    title={isPanelOpen ? 'Collapse Panel' : (canOpenPanel ? 'Expand Panel' : 'Widen the window or collapse the sidebar to open the panel')}
                    aria-label={isPanelOpen ? 'Collapse Panel' : (canOpenPanel ? 'Expand Panel' : 'Right panel unavailable at this width')}
                    disabled={!isPanelOpen && !canOpenPanel}
                >
                    {isPanelOpen ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
                </button>

                <div className="flex flex-col gap-4 w-full px-2 overflow-y-auto custom-scrollbar flex-1 pb-4">
                    {tabs.map(({ id, icon: Icon, label }) => {
                        const isActive = rightPanelTab === id;

                        return (
                            <button
                                key={id}
                                onClick={() => setRightPanelTab(id)}
                                className={cn(
                                    "p-2 rounded-xl transition-all flex items-center justify-center relative group shrink-0",
                                    isActive
                                        ? "bg-white/10 text-white shadow-[0_0_15px_rgba(255,255,255,0.1)]"
                                        : "text-gray-400 hover:text-white hover:bg-white/5"
                                )}
                                title={label}
                                aria-label={label}
                            >
                                <Icon size={20} />
                                {isActive && (
                                    <div className="absolute inset-0 rounded-xl bg-white/5 blur-sm" />
                                )}
                            </button>
                        );
                    })}

                    {currentModule !== 'notes' && generatedHistory.length > 0 && (
                        <button
                            onClick={() => {
                                acknowledgeCreationsAffordance();
                                setRightPanelTab('assets');
                            }}
                            className="relative mt-auto pt-4 group flex justify-center w-full"
                            title="View Recent Creations"
                            aria-label="View Recent Creations"
                        >
                            <div className={`absolute inset-0 top-4 bg-green-500/20 blur-xl rounded-full opacity-50 group-hover:opacity-100 transition-opacity ${shouldPulseCreations ? 'animate-pulse' : ''}`} />
                            <div className="relative w-8 h-8 rounded-lg overflow-hidden border-2 border-white/10 group-hover:border-green-400/50 transition-colors shadow-[0_0_15px_rgba(34,197,94,0.2)]">
                                {generatedHistory[0].type === 'image' && generatedHistory[0].url ? (
                                    <img src={generatedHistory[0].url} alt="Recent creation" className="w-full h-full object-cover" />
                                ) : (
                                    <div className="w-full h-full bg-white/5 flex items-center justify-center">
                                        <Sparkles size={14} className="text-green-400" />
                                    </div>
                                )}
                            </div>
                            <div className="absolute top-2.5 right-0 min-w-4 h-4 rounded-full bg-green-500 flex items-center justify-center text-[9px] font-bold text-white border-2 border-[#0d1117] px-1 shadow-sm">
                                {generatedHistory.length > 99 ? '99+' : generatedHistory.length}
                            </div>
                        </button>
                    )}
                </div>
            </div>
        </motion.aside>
    );
}
