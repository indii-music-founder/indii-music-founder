// Part 2 of 2 of MemoryDashboard.tsx, split by scripts/codemods/split-module.mjs.
// Import it through MemoryDashboard, not directly.
import { Zap, Sparkles, X, Target, Shield, CheckCircle, AlertCircle } from 'lucide-react';
import type { Directive } from '@/services/directive/DirectiveTypes';
import type { MemoryInboxItem } from '@/core/store/slices/memoryAgentSlice';

// ─── Directives Panel ───────────────────────────────────────────

export function DirectivesPanel({ directives }: { directives: Directive[] }) {
    return (
        <div className="flex-1 overflow-y-auto p-6 custom-scrollbar">
            <div className="flex items-center gap-2 text-sm text-gray-400 mb-6">
                <Target size={14} />
                <span className="font-medium">Active Directives</span>
            </div>

            {directives.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 gap-3 text-gray-600">
                    <Target size={24} className="opacity-20" />
                    <p className="text-sm">No active directives</p>
                    <p className="text-xs">Directives are complex tasks managed by the Agent Swarm.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {directives.map((directive) => (
                        <div
                            key={directive.id}
                            className="p-4 rounded-xl bg-white/[0.03] border border-white/10 hover:border-blue-500/30 transition-all group"
                        >
                            <div className="flex items-center justify-between mb-3">
                                <div className="flex items-center gap-2">
                                    <div className="w-2 h-2 rounded-full bg-blue-400 animate-pulse" />
                                    <span className="text-[10px] font-bold text-blue-400 uppercase tracking-wider">
                                        {directive.status}
                                    </span>
                                </div>
                                <span className="text-[10px] text-gray-600">ID: {directive.id.substring(0, 8)}</span>
                            </div>

                            <p className="text-sm text-gray-200 font-medium mb-4 line-clamp-2">
                                {directive.goalAncestry?.find(g => g.type === 'task')?.description || 'Processing multi-agent task...'}
                            </p>

                            <div className="flex items-center gap-3">
                                <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-green-500/10 text-green-400 border border-green-500/20 text-[10px]">
                                    <Sparkles size={10} />
                                    {directive.assignedAgent}
                                </div>
                                {directive.requiresDigitalHandshake && (
                                    <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-red-500/10 text-red-400 border border-red-500/20 text-[10px]">
                                        <Shield size={10} />
                                        Governed
                                    </div>
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}

// ─── Approvals Panel ────────────────────────────────────────────

export function ApprovalsPanel({
    approvals,
    onApprove,
    onReject
}: {
    approvals: MemoryInboxItem[];
    onApprove: (id: string) => void;
    onReject: (id: string) => void;
}) {
    return (
        <div className="flex-1 overflow-y-auto p-6 custom-scrollbar">
            <div className="flex items-center gap-2 text-sm text-gray-400 mb-6">
                <Shield size={14} />
                <span className="font-medium">Digital Handshake Approvals</span>
            </div>

            {approvals.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 gap-3 text-gray-600">
                    <Shield size={24} className="opacity-20" />
                    <p className="text-sm">No pending approvals</p>
                    <p className="text-xs">Agents will request approval for sensitive or destructive actions.</p>
                </div>
            ) : (
                <div className="space-y-4">
                    {approvals.map((item) => (
                        <div
                            key={item.id}
                            className={`p-4 rounded-xl border transition-all ${item.status === 'PENDING'
                                ? 'bg-red-500/[0.02] border-red-500/20'
                                : 'bg-white/[0.01] border-white/5 opacity-60'
                                }`}
                        >
                            <div className="flex items-center justify-between mb-3">
                                <div className="flex items-center gap-2">
                                    <Shield size={14} className={item.status === 'PENDING' ? 'text-red-400' : 'text-gray-500'} />
                                    <span className={`text-[10px] font-bold uppercase tracking-wider ${item.status === 'PENDING' ? 'text-red-400' : 'text-gray-500'
                                        }`}>
                                        {item.status === 'PENDING' ? 'Action Required' : item.status}
                                    </span>
                                </div>
                                <span className="text-[10px] text-gray-600">Directive: {item.directiveId.substring(0, 8)}</span>
                            </div>

                            <p className="text-sm text-gray-200 font-medium mb-4">
                                {item.actionDescription}
                            </p>

                            <div className="flex items-center gap-3 mb-4">
                                {item.isDestructive && (
                                    <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-red-500/10 text-red-400 border border-red-500/20 text-[10px]">
                                        <AlertCircle size={10} />
                                        Destructive
                                    </div>
                                )}
                                {item.computeExceeded && (
                                    <div className="flex items-center gap-1.5 px-2 py-1 rounded bg-yellow-500/10 text-yellow-400 border border-yellow-500/20 text-[10px]">
                                        <Zap size={10} />
                                        Compute Threshold
                                    </div>
                                )}
                            </div>

                            {item.status === 'PENDING' && (
                                <div className="flex gap-3">
                                    <button
                                        onClick={() => onApprove(item.id)}
                                        className="flex-1 flex items-center justify-center gap-2 py-2 rounded-lg bg-white hover:bg-gray-200 text-black text-xs font-semibold transition-colors"
                                    >
                                        <CheckCircle size={14} />
                                        Approve Action
                                    </button>
                                    <button
                                        onClick={() => onReject(item.id)}
                                        className="flex-1 flex items-center justify-center gap-2 py-2 rounded-lg bg-white/5 hover:bg-white/10 text-gray-300 text-xs font-semibold transition-colors"
                                    >
                                        <X size={14} />
                                        Reject
                                    </button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
