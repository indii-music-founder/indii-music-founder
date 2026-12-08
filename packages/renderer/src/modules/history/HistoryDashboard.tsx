import React, { useMemo, useState } from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { formatSmartDate } from '@/lib/utils';
import { MessageSquare, Trash2, Clock, Search, Activity, FileText, Image as ImageIcon, Music, Video as VideoIcon, Bot } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { ConversationSession } from '@/core/store/slices/agent';
import { FilterItem } from '@/modules/history/components/FilterItem';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import type { FileNode } from '@/services/FileSystemService';

export default function HistoryDashboard() {
    const {
        sessions,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        activeSessionId,
        setActiveSession,
        deleteSession,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        updateSessionTitle,
        fileNodes
    } = useStore(
        useShallow(state => ({
            sessions: state.sessions,
            activeSessionId: state.activeSessionId,
            setActiveSession: state.setActiveSession,
            deleteSession: state.deleteSession,
            updateSessionTitle: state.updateSessionTitle,
            fileNodes: state.fileNodes,
        }))
    );

    const [searchQuery, setSearchQuery] = useState('');
    const [filterType, setFilterType] = useState<'all' | 'agent' | 'file'>('all');

    // Combine sessions and files into a single unified timeline
    const timelineItems = useMemo(() => {
        interface TimelineItem {
            type: 'agent' | 'file';
            id: string;
            title: string;
            timestamp: number | null;
            fileType?: string;
            messageCount?: number;
        }
        const items: TimelineItem[] = [];

        if (filterType === 'all' || filterType === 'agent') {
            Object.values(sessions).forEach(session => {
                items.push({
                    type: 'agent',
                    id: session.id,
                    title: session.title || 'Temporal Stream',
                    timestamp: Number.isFinite(session.updatedAt) ? session.updatedAt : null,
                    messageCount: session.messages?.length || 0,
                });
            });
        }

        if (filterType === 'all' || filterType === 'file') {
            fileNodes.forEach((file: FileNode) => {
                items.push({
                    type: 'file',
                    id: file.id,
                    title: file.name,
                    timestamp: Number.isFinite(file.createdAt) ? file.createdAt : null,
                    fileType: file.fileType,
                });
            });
        }

        // Sort descending
        return items
            .filter(item => item.title.toLowerCase().includes(searchQuery.toLowerCase()))
            .sort((a, b) => (b.timestamp ?? Number.NEGATIVE_INFINITY) - (a.timestamp ?? Number.NEGATIVE_INFINITY));
    }, [sessions, fileNodes, filterType, searchQuery]);

    const getFileIcon = (fileType: string) => {
        switch (fileType) {
            case 'image': return <ImageIcon size={16} className="text-blue-400" />;
            case 'video': return <VideoIcon size={16} className="text-pink-400" />;
            case 'audio': return <Music size={16} className="text-green-400" />;
            default: return <FileText size={16} className="text-gray-400" />;
        }
    };

    return (
        <div className="flex h-full bg-background overflow-hidden relative text-white">
            {/* Ambient Background Effect */}
            <div className="absolute top-[-20%] left-[-10%] w-[800px] h-[800px] bg-green-500/10 rounded-full blur-[150px] pointer-events-none" />

            {/* Left Sidebar (Filters) */}
            <div className="w-64 border-r border-white/5 bg-surface/30 backdrop-blur-xl flex flex-col z-10">
                <div className="p-6">
                    <h1 className="text-xl font-black tracking-tight text-transparent bg-clip-text bg-linear-to-r from-green-400 to-pink-600 flex items-center gap-2">
                        <Activity size={24} className="text-green-500" />
                        HISTORY
                    </h1>
                    <p className="text-[10px] text-muted-foreground font-bold uppercase tracking-widest mt-1">Unified Activity Feed</p>
                </div>

                <nav className="flex-1 px-4 space-y-2 mt-4">
                    <FilterItem
                        icon={Clock}
                        label="All Activity"
                        active={filterType === 'all'}
                        onClick={() => setFilterType('all')}
                    />
                    <FilterItem
                        icon={Bot}
                        label="Agent Sessions"
                        active={filterType === 'agent'}
                        onClick={() => setFilterType('agent')}
                    />
                    <FilterItem
                        icon={FileText}
                        label="Asset Creation"
                        active={filterType === 'file'}
                        onClick={() => setFilterType('file')}
                    />
                </nav>
            </div>

            {/* Main Content (Timeline) */}
            <div className="flex-1 flex flex-col z-10 min-w-0">
                {/* Search Bar */}
                <div className="h-20 border-b border-white/5 flex items-center px-6 bg-surface/20 backdrop-blur-md">
                    <div className="relative w-full max-w-2xl">
                        <Search className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500" size={18} />
                        <input
                            type="text"
                            placeholder="Search history, agent sessions, or files..."
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            className="w-full bg-black/40 border border-white/10 rounded-2xl pl-12 pr-4 py-3 text-sm text-gray-200 placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-green-500/50 transition-all shadow-inner"
                        />
                    </div>
                </div>

                {/* Feed */}
                <div className="flex-1 overflow-y-auto p-6 custom-scrollbar">
                    <div className="max-w-4xl mx-auto">
                        <div className="relative">
                            {/* Timeline Line */}
                            <div className="absolute left-[27px] top-4 bottom-0 w-px bg-white/10" />

                            {timelineItems.length === 0 ? (
                                <div className="text-center py-10 text-gray-500">
                                    <Clock size={28} className="mx-auto mb-4 opacity-20" />
                                    <p className="text-base font-medium text-gray-400">No activity found</p>
                                    <p className="text-sm">Try adjusting your filters or search query.</p>
                                </div>
                            ) : (
                                <div className="space-y-6">
                                    <AnimatePresence>
                                        {timelineItems.map((item, i) => (
                                            <motion.div
                                                layout
                                                initial={{ opacity: 0, y: 10 }}
                                                animate={{ opacity: 1, y: 0 }}
                                                exit={{ opacity: 0, scale: 0.95 }}
                                                transition={{ duration: 0.2, delay: i * 0.02 }}
                                                key={`${item.type}-${item.id}`}
                                                className="relative pl-16 group"
                                            >
                                                {/* Timeline Dot */}
                                                <div className="absolute left-5 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full bg-background border-2 border-green-500 shadow-[0_0_10px_rgba(168,85,247,0.5)] z-10 flex items-center justify-center">
                                                    <div className="w-1.5 h-1.5 rounded-full bg-green-400" />
                                                </div>

                                                <div className="border rounded-xl p-4 transition-all flex items-center justify-between bg-surface/30 border-white/5 hover:bg-surface/50 group-hover:border-white/10">
                                                    <div className="flex items-center gap-4">
                                                        <div className="w-10 h-10 rounded-lg bg-black/40 border border-white/5 flex items-center justify-center flex-shrink-0">
                                                            {item.type === 'agent' ? <Bot size={20} className="text-green-400" /> : getFileIcon(item.fileType || 'file')}
                                                        </div>
                                                        <div>
                                                            <h3 className="font-bold text-gray-200">{item.title}</h3>
                                                            <div className="flex items-center gap-3 mt-1 text-xs text-gray-500 font-mono">
                                                                <span>{item.timestamp === null ? 'Date unavailable' : formatSmartDate(item.timestamp)}</span>
                                                                <span className="w-1 h-1 rounded-full bg-white/20" />
                                                                <span className="uppercase tracking-widest">{item.type}</span>
                                                                {item.type === 'agent' && (
                                                                    <>
                                                                        <span className="w-1 h-1 rounded-full bg-white/20" />
                                                                        <span className="flex items-center gap-1"><MessageSquare size={10} /> {item.messageCount || 0} msgs</span>
                                                                    </>
                                                                )}
                                                            </div>
                                                        </div>
                                                    </div>

                                                    <div className="flex items-center gap-2 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity">
                                                        {item.type === 'agent' && (
                                                            <>
                                                                <button
                                                                    onClick={() => {
                                                                        setActiveSession(item.id);
                                                                    }}
                                                                    aria-label={`Resume session ${item.title}`}
                                                                    className="px-3 py-1.5 bg-green-500/20 hover:bg-green-500/40 text-green-300 text-xs font-bold rounded transition-colors"
                                                                >
                                                                    Resume
                                                                </button>
                                                                <button
                                                                    onClick={async (e) => {
                                                                        e.stopPropagation();
                                                                        const ok = await ConfirmDialog.call({
                                                                            title: 'Delete Session',
                                                                            message: `Are you sure you want to delete session "${item.title}"? This cannot be undone.`,
                                                                            confirmText: 'Delete',
                                                                            variant: 'destructive'
                                                                        });
                                                                        if (ok) deleteSession(item.id);
                                                                    }}
                                                                    aria-label={`Delete session ${item.title}`}
                                                                    title="Delete session"
                                                                    className="p-1.5 text-gray-500 hover:text-red-400 hover:bg-red-500/10 rounded transition-colors"
                                                                >
                                                                    <Trash2 size={14} aria-hidden="true" />
                                                                </button>
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            </motion.div>
                                        ))}
                                    </AnimatePresence>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

        </div>
    );
}
