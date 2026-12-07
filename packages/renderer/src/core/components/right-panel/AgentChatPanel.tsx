import React from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { ChevronRight, ChevronDown, ChevronUp, Sparkles, MessageSquare } from 'lucide-react';
import { motion } from 'motion/react';
import { PromptArea } from '@/core/components/command-bar/PromptArea';
import { ConversationHistoryList } from '@/core/components/ConversationHistoryList';
import { MessageItem } from '@/core/components/chat/ChatMessage';
import AssetSpotlight from '@/modules/dashboard/components/AssetSpotlight';
import { BatchingStatus } from '@/core/components/agent/BatchingStatus';
import { cn } from '@/lib/utils';
import { TextEffect } from '@/components/motion-primitives/text-effect';
import { AgentSwitcherStrip } from '@/core/components/AgentSwitcherStrip';
import { AgentCanvasToggle } from '@/core/components/AgentCanvasToggle';

interface AgentChatPanelProps {
    /** Owned by RightPanel so the choice survives switching to another tab and back. */
    isCreationsCollapsed: boolean;
    setIsCreationsCollapsed: React.Dispatch<React.SetStateAction<boolean>>;
    /** Shared with the creations button on RightPanel's rail. */
    shouldPulseCreations: boolean;
    acknowledgeCreationsAffordance: () => void;
}

/**
 * The "Omni Agent" tab of the right panel: the conversation, its prompt box,
 * the archives and the creations strip.
 *
 * It lives apart from RightPanel so that the chat renderer, the prompt box and
 * the agent runtime they import are downloaded when the tab is first shown,
 * not with the application shell (ISSUE-1780). RightPanel mounts it only while
 * the panel is open on this tab.
 */
export default function AgentChatPanel({
    isCreationsCollapsed,
    setIsCreationsCollapsed,
    shouldPulseCreations,
    acknowledgeCreationsAffordance,
}: AgentChatPanelProps) {
    const {
        toggleRightPanel,
        agentHistory,
        userProfile,
        isAgentProcessing,
        rightPanelView: view,
        setRightPanelView: setView,
        generatedHistory,
        activeSessionId,
        activeDepartmentId,
        directTargetAgentId,
        conversationMode,
    } = useStore(
        useShallow(state => ({
            toggleRightPanel: state.toggleRightPanel,
            agentHistory: state.agentHistory,
            userProfile: state.userProfile,
            isAgentProcessing: state.isAgentProcessing,
            rightPanelView: state.rightPanelView,
            setRightPanelView: state.setRightPanelView,
            generatedHistory: state.generatedHistory,
            activeSessionId: state.activeSessionId,
            activeDepartmentId: state.activeDepartmentId,
            directTargetAgentId: state.directTargetAgentId,
            conversationMode: state.conversationMode,
        }))
    );

    const chatScrollRef = React.useRef<HTMLDivElement>(null);
    const shouldFollowChatRef = React.useRef(true);
    const previousMessageCountRef = React.useRef(0);
    const currentContextKey = `${activeSessionId || ''}:${activeDepartmentId || ''}:${directTargetAgentId || ''}:${conversationMode || ''}`;
    const previousContextKeyRef = React.useRef<string>('');

    const latestMessage = agentHistory[agentHistory.length - 1];
    const latestMessageSignature = latestMessage
        ? `${latestMessage.id}:${latestMessage.text?.length || 0}:${latestMessage.isStreaming ? 1 : 0}:${latestMessage.thoughts?.length || 0}`
        : 'empty';

    React.useLayoutEffect(() => {
        if (view !== 'messages') {
            shouldFollowChatRef.current = true;
            previousMessageCountRef.current = agentHistory.length;
            return;
        }

        const contextSwitched = previousContextKeyRef.current !== currentContextKey;
        if (contextSwitched) {
            previousContextKeyRef.current = currentContextKey;
            shouldFollowChatRef.current = true;
        }

        if (agentHistory.length > previousMessageCountRef.current) {
            shouldFollowChatRef.current = true;
        }
        previousMessageCountRef.current = agentHistory.length;

        const scrollContainer = chatScrollRef.current;
        if (scrollContainer && shouldFollowChatRef.current) {
            scrollContainer.scrollTo({
                top: scrollContainer.scrollHeight,
                behavior: 'auto',
            });
            if (typeof requestAnimationFrame === 'function') {
                requestAnimationFrame(() => {
                    if (chatScrollRef.current && shouldFollowChatRef.current) {
                        chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
                    }
                });
            }
        }
    }, [
        agentHistory.length,
        latestMessageSignature,
        view,
        currentContextKey,
    ]);

    const handleChatScroll = React.useCallback(() => {
        const scrollContainer = chatScrollRef.current;
        if (!scrollContainer) return;

        const distanceFromBottom =
            scrollContainer.scrollHeight - scrollContainer.scrollTop - scrollContainer.clientHeight;
        shouldFollowChatRef.current = distanceFromBottom <= 80;
    }, []);

    return (
        <div className="flex flex-col h-full bg-card border-l border-border relative overflow-hidden">
            <div className="flex items-center justify-between p-4 border-b border-border shrink-0">
                <div className="flex bg-black/20 p-1 rounded-lg border border-white/5 relative w-[180px]">
                    <motion.div
                        className="absolute inset-y-1 rounded-md bg-white/10 shadow-sm"
                        initial={false}
                        animate={{
                            left: view === 'messages' ? 4 : '50%',
                            width: 'calc(50% - 4px)'
                        }}
                        transition={{ type: "spring", stiffness: 300, damping: 30 }}
                    />
                    <button
                        onClick={() => setView('messages')}
                        className={cn(
                            "flex-1 text-[10px] font-bold uppercase tracking-wider py-1.5 px-3 rounded-md transition-colors relative z-10 outline-none",
                            view === 'messages' ? "text-white" : "text-gray-500 hover:text-gray-300"
                        )}
                        aria-label="View Messages"
                    >
                        Messages
                    </button>
                    <button
                        onClick={() => setView('archives')}
                        className={cn(
                            "flex-1 text-[10px] font-bold uppercase tracking-wider py-1.5 px-3 rounded-md transition-colors relative z-10 outline-none",
                            view === 'archives' ? "text-white" : "text-gray-500 hover:text-gray-300"
                        )}
                        aria-label="View Chat Archives"
                    >
                        Archives
                    </button>
                </div>
                <div className="flex items-center gap-2">
                    <AgentCanvasToggle variant="compact" />
                    <AgentSwitcherStrip />
                    <button
                        onClick={toggleRightPanel}
                        className="p-1.5 hover:bg-white/10 rounded-lg text-gray-400 hover:text-white transition-colors"
                        aria-label="Close Panel"
                    >
                        <ChevronRight size={16} />
                    </button>
                </div>
            </div>

            <div className="flex-1 overflow-hidden relative flex flex-col">
                {view === 'archives' ? (
                    <ConversationHistoryList
                        onClose={() => setView('messages')}
                        className="w-full border-none bg-transparent"
                    />
                ) : (
                    <div className="flex-1 flex flex-col min-h-0">
                        {/* Messages List */}
                        <div
                            ref={chatScrollRef}
                            onScroll={handleChatScroll}
                            data-testid="right-panel-message-scroll"
                            className="flex-1 overflow-y-auto p-4 custom-scrollbar"
                        >
                            {agentHistory.length === 0 ? (
                                <div className="h-full flex flex-col items-center justify-center text-center p-8 opacity-40">
                                    <MessageSquare size={32} className="mb-4 text-green-400" />
                                    <TextEffect preset="fade" className="text-sm font-medium">No messages yet</TextEffect>
                                    <TextEffect preset="fade" delay={0.5} className="text-xs mt-1">Start a conversation with indii to see it here.</TextEffect>
                                </div>
                            ) : (
                                <div className="space-y-6">
                                    {agentHistory.map((msg) => (
                                        <MessageItem
                                            key={msg.id}
                                            msg={msg}
                                            avatarUrl={msg.role === 'user' ? (userProfile?.photoURL ?? undefined) : undefined}
                                            variant="compact"
                                        />
                                    ))}
                                    {isAgentProcessing && (
                                        <div className="flex items-center gap-2 px-3 py-2 text-gray-500 text-xs">
                                            <Sparkles size={12} className="animate-pulse text-green-400" />
                                            indii is thinking…
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>

                        {/* Inline PromptArea for Right Panel */}
                        <div className="p-4 border-t border-border bg-black/20 shrink-0">
                            <PromptArea isDocked className="static! translate-x-0! w-full! max-w-none! shadow-none border-none bg-transparent" />
                        </div>

                        {/* Maestro Batching Status */}
                        <BatchingStatus />

                        {/* Asset Spotlight integration — collapsible */}
                        <div className="border-t border-green-500/25 bg-gradient-to-r from-green-500/10 via-green-500/5 to-transparent shrink-0">
                            <button
                                onClick={() => {
                                    setIsCreationsCollapsed(prev => !prev);
                                    acknowledgeCreationsAffordance();
                                }}
                                className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-green-500/10 transition-colors group"
                                aria-label={isCreationsCollapsed ? 'Expand Your Creations' : 'Collapse Your Creations'}
                                aria-expanded={!isCreationsCollapsed}
                                data-testid="toggle-creations-btn"
                            >
                                <h4 className="text-[10px] uppercase tracking-wider text-green-300/90 font-bold flex items-center gap-2 group-hover:text-green-200 transition-colors">
                                    <Sparkles size={11} className={isCreationsCollapsed && shouldPulseCreations ? "text-green-400 animate-pulse" : "text-green-400"} />
                                    Your Creations
                                    {generatedHistory.length > 0 && (
                                        <span className="ml-auto mr-2 px-1.5 py-0.5 text-[8px] font-mono bg-green-400/20 text-green-300 rounded border border-green-400/40">
                                            {generatedHistory.length}
                                        </span>
                                    )}
                                </h4>
                                {isCreationsCollapsed ? (
                                    <ChevronUp size={12} className="text-green-400/70 group-hover:text-green-300 transition-colors" />
                                ) : (
                                    <ChevronDown size={12} className="text-green-400/70 group-hover:text-green-300 transition-colors" />
                                )}
                            </button>
                            <motion.div
                                initial={false}
                                animate={{
                                    height: isCreationsCollapsed ? 0 : 'auto',
                                    opacity: isCreationsCollapsed ? 0 : 1
                                }}
                                transition={{ duration: 0.25, ease: 'easeInOut' }}
                                className="overflow-hidden"
                            >
                                <div className="px-4 pb-4 max-h-[40vh] overflow-y-auto overscroll-contain">
                                    <AssetSpotlight />
                                </div>
                            </motion.div>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
