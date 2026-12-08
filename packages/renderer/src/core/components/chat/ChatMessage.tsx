/* eslint-disable @typescript-eslint/no-explicit-any -- Core infrastructure types */
import React, { memo, useMemo } from 'react';
import { motion } from 'motion/react';
import ReactMarkdown from 'react-markdown';
import { messageHeadingComponents } from '@/core/components/chat/messageHeadings';
import remarkGfm from 'remark-gfm';
import {
    Bot,
    BriefcaseBusiness,
    Calculator,
    CalendarDays,
    Camera,
    Clapperboard,
    CloudCog,
    GraduationCap,
    Handshake,
    Landmark,
    LayoutGrid,
    Library,
    LockKeyhole,
    Megaphone,
    Music2,
    Palette,
    PenLine,
    Route,
    Scale,
    Share2,
    ShieldCheck,
    Sparkles,
    Star,
    Utensils,
    Video,
    type LucideIcon,
} from 'lucide-react';
import { AgentMessage } from '@/core/store';
import { useStore } from '@/core/store';

// Sub-renderers
import VisualScriptRenderer from '@/core/components/VisualScriptRenderer';
import ScreenplayRenderer from '@/core/components/ScreenplayRenderer';
import CallSheetRenderer from '@/core/components/CallSheetRenderer';
import ContractRenderer from '@/core/components/ContractRenderer';

// Chat Components
import { ThoughtChain } from '@/core/components/chat/ThoughtChain';
import { JsonViewer } from '@/core/components/chat/JsonViewer';
import { ImageRenderer, ToolImageOutput, ToolDocumentOutput, ToolFeedbackOutput } from '@/core/components/chat/ToolOutputRenderer';
import { CodeBlock } from '@/core/components/chat/CodeBlock';
import { PersonaResponseActions } from '@/core/components/chat/PersonaResponseActions';

import { safeJsonParse } from '@/services/utils/json';
import { PlanCard } from '@/core/components/chat/PlanCard';
import { livingPlanService, LivingPlan } from '@/services/agent/LivingPlanService';
import { agentService } from '@/services/agent/AgentService';
import { useEffect, useState } from 'react';
import { useToast } from '@/core/context/ToastContext';

// Types
import { Components } from 'react-markdown';
import { logger } from '@/utils/logger';
import {
    resolveAgentVisualIdentity,
    type AgentVisualIconKey,
} from '@/services/agent/AgentVisualIdentity';
import { displaySenderId } from '@/services/commands/entryCommandSender';
import { DeferredAttachment } from '@/core/components/chat/DeferredAttachment';

/**
 * Canonical mapping between typed AgentVisualIconKey identifiers and Lucide icons.
 * Any unmapped iconKey falls back to `bot` (Bot icon) at render time to prevent crashes.
 */
const AGENT_ICONS: Readonly<Record<AgentVisualIconKey, LucideIcon>> = Object.freeze({
    bot: Bot,
    'briefcase-business': BriefcaseBusiness,
    calculator: Calculator,
    'calendar-days': CalendarDays,
    camera: Camera,
    clapperboard: Clapperboard,
    'cloud-cog': CloudCog,
    'graduation-cap': GraduationCap,
    handshake: Handshake,
    landmark: Landmark,
    library: Library,
    'lock-keyhole': LockKeyhole,
    megaphone: Megaphone,
    'music-2': Music2,
    palette: Palette,
    'pen-line': PenLine,
    route: Route,
    scale: Scale,
    'share-2': Share2,
    'shield-check': ShieldCheck,
    sparkles: Sparkles,
    utensils: Utensils,
    video: Video,
});

function attachmentDownloadName(index: number, mimeType: string, filename?: string): string {
    const safeName = filename && Array.from(filename, character => {
        const code = character.charCodeAt(0);
        return code < 32 || code === 127 || character === '/' || character === '\\' ? '_' : character;
    }).join('').trim().slice(0, 200);
    if (safeName && safeName !== '.' && safeName !== '..') return safeName;
    const extensions: Record<string, string> = {
        'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'image/gif': 'gif',
        'application/pdf': 'pdf', 'application/json': 'json', 'text/plain': 'txt',
        'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'audio/mp4': 'm4a',
    };
    const extension = extensions[mimeType.toLowerCase().split(';')[0]!.trim()];
    return `attachment-${index + 1}${extension ? `.${extension}` : ''}`;
}

interface MessageItemProps {
    msg: AgentMessage & { agentId?: string };
    avatarUrl?: string;
    /**
     * Display density:
     * - 'default': standard conversational card with full margins and prose-sm typography.
     * - 'compact': dense card with reduced padding (p-3), smaller typography (prose-xs, text-[9px]),
     *   and tighter spacing suited for sidebars and docked panels.
     */
    variant?: 'default' | 'compact';
    key?: React.Key;
}

const LivingPlanToolRenderer = memo(({ planId }: { planId: string }) => {
    const [plan, setPlan] = useState<LivingPlan | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const toast = useToast();
    const currentProjectId = useStore(state => state.currentProjectId);

    useEffect(() => {
        if (!currentProjectId || !planId) {
            setIsLoading(false);
            return;
        }

        let isCancelled = false;
        let hasResolved = false;
        const fetchPlan = async () => {
            try {
                const fetchedPlan = await livingPlanService.get(currentProjectId, planId);
                if (!isCancelled) {
                    hasResolved = true;
                    setPlan(fetchedPlan);
                }
            } catch (e) {
                if (!isCancelled) {
                    hasResolved = true;
                    logger.error('Failed to load living plan:', e);
                }
            } finally {
                if (!isCancelled) {
                    setIsLoading(false);
                }
            }
        };
        fetchPlan();

        // 10s timeout failsafe: stops the loading skeleton after 10s if the network or Firestore
        // hangs, preventing the UI from spinning indefinitely and allowing the user to retry.
        const timer = setTimeout(() => {
            if (!hasResolved && !isCancelled) {
                logger.warn(`LivingPlanToolRenderer: fetchPlan timed out after 10s for planId ${planId}`);
                setIsLoading(false);
            }
        }, 10000);

        return () => {
            isCancelled = true;
            clearTimeout(timer);
        };
    }, [planId, currentProjectId]);

    if (isLoading) return <div className="p-4 animate-pulse bg-cyan-500/5 rounded-lg border border-cyan-500/20 text-xs text-cyan-400">Fetching living plan...</div>;
    if (!plan) return <div className="p-4 bg-red-500/5 rounded-lg border border-red-500/20 text-xs text-red-400">Plan not found, deleted, or network timeout.</div>;

    const handleApprove = async () => {
        if (!currentProjectId) return;
        try {
            await livingPlanService.approve(currentProjectId, planId);
            toast.success('Plan approved! Strategy is now active.');
        } catch (e) {
            logger.error('Failed to approve plan:', e);
            toast.error('Failed to approve plan.');
            return;
        }

        try {
            const updated = await livingPlanService.get(currentProjectId, planId);
            setPlan(updated);
            // Resume the agent loop with the approved plan
            await agentService.resumeActivePlan(planId);
        } catch (e) {
            logger.warn('Plan approved, but background refresh/resume encountered an issue:', e);
        }
    };

    const handleRefine = () => {
        toast.info('Refinement mode active. Tell me what to change!');
    };

    const handleCancel = async () => {
        if (!currentProjectId) return;
        try {
            await livingPlanService.cancel(currentProjectId, planId);
            const updated = await livingPlanService.get(currentProjectId, planId);
            setPlan(updated);
            toast.info('Plan cancelled.');
        } catch (e) {
            logger.error('Failed to cancel plan:', e);
            toast.error('Failed to cancel plan.');
        }
    };

    return (
        <PlanCard 
            plan={plan}
            onApprove={handleApprove}
            onRefine={handleRefine}
            onCancel={handleCancel}
        />
    );
});

const MessageRating = memo(({ messageId, currentRating }: { messageId: string, currentRating?: number }) => {
    const updateAgentMessage = useStore(state => state.updateAgentMessage);
    const [hoverRating, setHoverRating] = useState<number>(0);
    const [optimisticRating, setOptimisticRating] = useState<number | undefined>(currentRating);

    const handleRate = async (rating: number) => {
        setOptimisticRating(rating);
        updateAgentMessage(messageId, { rating });
    };

    return (
        <div className="flex items-center gap-1 mt-3 pt-3 border-t border-white/5 opacity-40 hover:opacity-100 transition-opacity">
            <span className="text-[9px] text-gray-500 uppercase tracking-widest mr-2">Rate Agent</span>
            {[1, 2, 3, 4, 5].map((star) => (
                <button
                    key={star}
                    onClick={() => handleRate(star)}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    className="focus:outline-none transition-transform hover:scale-110"
                    aria-label={`Rate ${star} stars`}
                >
                    <Star
                        size={12}
                        className={`transition-colors ${(hoverRating || optimisticRating || 0) >= star ? 'text-yellow-400 fill-yellow-400' : 'text-gray-600 hover:text-gray-400'}`}
                    />
                </button>
            ))}
        </div>
    );
});

export const MessageItem = memo(({ msg, avatarUrl, variant = 'default' }: MessageItemProps) => {
    const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'failed'>('idle');
    const showCognitiveLogicByDefault = useStore(
        state => state.userProfile?.preferences?.showCognitiveLogicByDefault ?? false,
    );
    const agentIdentity = useMemo(
        () => resolveAgentVisualIdentity(displaySenderId(msg.agentId)),
        [msg.agentId],
    );
    const AgentIcon = AGENT_ICONS[agentIdentity.iconKey] || AGENT_ICONS.bot || Bot;
    // Custom Markdown Components
    const { cleanText, extractedTools, planIdFallback } = useMemo(() => {
        const text = msg.text || '';
        const tools: Array<{name: string, json: any}> = [];
        let planId = (msg.planId || msg.metadata?.planId) as string | undefined;

        let strippedText = text;
        
        // Tool delimiter parsing: Matches explicit backend tool delimiters `[Tool: name]...[End Tool name]`
        // before markdown parsing, stripping execution payloads from the body text so that raw API payloads
        // do not leak into the user's conversation bubble. Plan IDs from `propose_plan` or `get_plan` are
        // captured to link the associated LivingPlan card.
        const toolRegex = /(?:```(?:json)?\s*)?(?:\\?\[)Tool:\s*([a-zA-Z0-9_]+)(?:\\?\])([\s\S]*?)(?:\\?\[)End Tool \1(?:\\?\])(?:\s*```)?/g;
        let match;
        
        while ((match = toolRegex.exec(text)) !== null) {
            const toolName = match[1]!;
            const rawJson = match[2]!.trim();
            
            try {
                // If it's a delegate task that contains an inner tool block, we skip the outer parse 
                // and just parse the inner if possible. But for simplicity, we parse whatever is inside.
                const json = JSON.parse(rawJson);
                tools.push({ name: toolName, json });
                
                if (toolName === 'propose_plan' || toolName === 'get_plan') {
                    const id = json.planId || json.data?.planId;
                    if (id) planId = id;
                }
            } catch (e) {
                // We still strip it even if parsing fails, so raw backend logs don't leak to UI
                logger.warn(`Failed to parse tool output for ${toolName}:`, e);
            }
            
            strippedText = strippedText.replace(match[0], '');
        }

        // Legacy tool-block regex: Retained strictly for compatibility with older chat histories
        // created prior to explicit [End Tool] pairing. Planned for removal once all legacy sessions
        // are archived or migrated to persisted thoughts.
        const legacyToolRegex = /(?:```(?:json)?\s*)?(?:\\?\[)Tool:\s*([a-zA-Z0-9_]+)(?:\\?\])\s*(\{[\s\S]*?\})(?=\n*(?:(?:\\?\[)Tool:|```|$))(?:\n*```)?/g;
        let legacyMatch;
        while ((legacyMatch = legacyToolRegex.exec(strippedText)) !== null) {
            const fullMatch = legacyMatch[0];
            const toolName = legacyMatch[1]!;
            const rawJson = legacyMatch[2]!.trim();
            
            try {
                const json = JSON.parse(rawJson);
                tools.push({ name: toolName, json });
                
                if (toolName === 'propose_plan' && !planId) {
                    const id = json.planId || json.data?.planId;
                    if (id) planId = id;
                }
            } catch (_e) {
                // Ignored. If it fails, it might be due to incomplete generation, we still strip it.
            }
            
            strippedText = strippedText.replace(fullMatch, '');
            // We must adjust regex index because we modified the string we're iterating over
            legacyToolRegex.lastIndex -= fullMatch.length;
        }

        return { cleanText: strippedText.trim(), extractedTools: tools, planIdFallback: planId };
    }, [msg.text, msg.planId, msg.metadata]);

    const markdownComponents: Components = useMemo(() => ({
        ...messageHeadingComponents,
        img: ({ src, alt }: { src?: string; alt?: string }) => <ImageRenderer src={src} alt={alt} messageId={msg.id} agentId={msg.agentId || 'generalist'} />,
        p: ({ children }: { children?: React.ReactNode }) => {
            return <p className="mb-4 last:mb-0">{children}</p>;
        },
        pre: ({ children, ...props }: { children?: React.ReactNode }) => {
            if (React.isValidElement(children)) {
                const childProps = children.props as { className?: string; children?: React.ReactNode };
                const { className, children: codeChildren } = childProps;
                const content = String(codeChildren || '');
                const match = /language-(\w+)/.exec(className || '');
                const isJson = match && match[1] === 'json';
                const lowerContent = content.toLowerCase();
                // Legal agreements bypass generic code blocks so they can render with specialized
                // document formatting and contract action bars instead of raw monospace pre elements.
                if (lowerContent.includes('# legal agreement') || lowerContent.includes('non-disclosure agreement')) return children;
                if (isJson) { try { JSON.parse(content.replace(/\n$/, '')); return children; } catch (err: unknown) { logger.debug('[ChatMessage] JSON parse failed inside pre block:', err); } }
            }
            return <CodeBlock {...props}>{children}</CodeBlock>;
        },
        table: ({ children, ...props }: { children?: React.ReactNode }) => (
            <div className="overflow-x-auto custom-scrollbar my-4 border border-white/5 rounded-lg bg-black/20">
                <table {...props} className="min-w-full">{children}</table>
            </div>
        ),
        code({ inline, className, children, ...props }: { node?: any; inline?: boolean; className?: string; children?: React.ReactNode }) {
            const match = /language-(\w+)/.exec(className || '')
            const isJson = match && match[1] === 'json';
            const childrenStr = String(children);
            const lowerStr = childrenStr.toLowerCase();
            if (!inline && (lowerStr.includes('# legal agreement') || lowerStr.includes('non-disclosure agreement'))) return <ContractRenderer markdown={childrenStr} />;
            if (!inline && isJson) {
                try {
                    const content = childrenStr.replace(/\n$/, '');
                    const data = JSON.parse(content);
                    if (data.beats && (data.title || data.synopsis)) return <VisualScriptRenderer data={data} />;
                    if (data.elements && data.elements[0]?.type === 'slugline') return <ScreenplayRenderer data={data} />;
                    if (data.callTime && data.nearestHospital) return <CallSheetRenderer data={data} />;
                    return <JsonViewer data={data} />;
                } catch (_e: unknown) { /* ignore */ }
            }
            return <code className={className} {...props}>{children}</code>
        }
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }), []);

    return (
        <motion.div
            initial={{ opacity: 0, y: 10, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 400, damping: 30 }}
            className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'} ${variant === 'compact' ? 'mb-3' : 'mb-6'} px-1`}
            data-agent-id={msg.role === 'model' ? agentIdentity.agentId : undefined}
            data-agent-accent={msg.role === 'model' ? agentIdentity.accent : undefined}
            data-agent-icon={msg.role === 'model' ? agentIdentity.iconKey : undefined}
        >
            {msg.role === 'model' && (
                <div className="relative mt-1 shrink-0">
                    <div
                        className="absolute -inset-1 rounded-full blur-sm opacity-40 transition-opacity"
                        style={{ backgroundColor: agentIdentity.glow }}
                    />
                    {avatarUrl ? (
                        <img
                            src={avatarUrl}
                            className={`${variant === 'compact' ? 'w-6 h-6' : 'w-9 h-9'} rounded-full object-cover relative z-10 border`}
                            style={{ borderColor: agentIdentity.border, boxShadow: `0 0 15px ${agentIdentity.glow}` }}
                            alt={agentIdentity.ariaLabel}
                        />
                    ) : (
                        <div
                            className={`${variant === 'compact' ? 'w-7 h-7' : 'w-10 h-10'} rounded-full flex flex-col items-center justify-center font-bold relative z-10 border shadow-lg`}
                            style={{
                                ...agentIdentity.cssProperties,
                                backgroundColor: agentIdentity.surface,
                                borderColor: agentIdentity.border,
                                color: agentIdentity.foreground,
                                boxShadow: `0 0 15px ${agentIdentity.glow}`,
                            } as React.CSSProperties}
                            aria-label={agentIdentity.ariaLabel}
                        >
                            <AgentIcon
                                size={variant === 'compact' ? 11 : 15}
                                aria-hidden="true"
                                style={{ color: agentIdentity.accent }}
                            />
                            <span className={`${variant === 'compact' ? 'text-[6px]' : 'text-[8px]'} font-black leading-none`}>
                                {agentIdentity.initials}
                            </span>
                        </div>
                    )}
                </div>
            )}

            <div
                data-testid={msg.role === 'model' ? 'agent-message' : 'user-message'}
                aria-live={msg.role === 'model' && msg.isStreaming ? 'polite' : undefined}
                className={`max-w-[90%] min-w-0 rounded-[1.2rem] ${variant === 'compact' ? 'px-3 py-2 text-xs' : 'px-5 py-4'} relative group transition-all duration-300 ${msg.role === 'user'
                    ? 'bg-linear-to-br from-white/10 to-transparent text-gray-100 border border-white/10 rounded-tr-sm shadow-sm'
                    : msg.role === 'system'
                        ? 'bg-white/5 backdrop-blur-sm text-gray-400 text-[10px] font-mono tracking-wider uppercase border border-white/5 w-full text-center rounded-xl p-1.5'
                        : 'bg-linear-to-br from-[rgba(16,16,22,0.6)] to-[rgba(10,10,14,0.9)] text-gray-200 border border-white/5 rounded-tl-sm shadow-bubble'
                    }`}
                style={msg.role === 'model' ? {
                    ...agentIdentity.cssProperties,
                } as React.CSSProperties : undefined}
            >

                {msg.role === 'model' && (
                    <div className="mb-1 text-[9px] font-black uppercase tracking-widest" style={{ color: agentIdentity.accent }}>
                        {agentIdentity.displayName}
                    </div>
                )}

                {msg.role === 'model' && msg.thoughts && (
                    <ThoughtChain
                        thoughts={msg.thoughts}
                        messageId={msg.id}
                        compact={variant === 'compact'}
                        defaultOpen={showCognitiveLogicByDefault}
                    />
                )}

                {(cleanText || msg.isStreaming) && (
                    <div className={`prose prose-invert ${variant === 'compact' ? 'prose-xs' : 'prose-sm'} max-w-full overflow-hidden wrap-break-word leading-normal font-medium tracking-tight`}>
                        {msg.role !== 'system' && cleanText ? (
                            <>
                                <ReactMarkdown
                                    remarkPlugins={[remarkGfm]}
                                    components={markdownComponents}
                                >
                                    {cleanText}
                                </ReactMarkdown>
                                {msg.isStreaming && (
                                    <span
                                        data-testid="streaming-cursor"
                                        className="inline-block w-1.5 h-3.5 bg-green-400 animate-pulse ml-1 align-middle rounded-xs"
                                        aria-label="Generating response..."
                                    />
                                )}
                            </>
                        ) : msg.isStreaming ? (
                            <div
                                data-testid="agent-thinking-indicator"
                                className="flex items-center gap-2 py-1.5 text-gray-400 text-xs animate-in fade-in duration-300"
                            >
                                <span className="flex gap-1 items-center">
                                    <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-bounce [animation-delay:-0.3s]" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-bounce [animation-delay:-0.15s]" />
                                    <span className="w-1.5 h-1.5 rounded-full bg-green-400 animate-bounce" />
                                </span>
                                <span className="text-[11px] font-mono text-gray-400 italic">
                                    Working on it...
                                </span>
                            </div>
                        ) : null}
                    </div>
                )}

                {msg.saveStatus === 'failed' && (
                    <div className="mt-2 text-xs text-amber-300">
                        <p role="alert">This message could not be saved. Copy its text and download any attachments before leaving this conversation.</p>
                        {msg.text && <button type="button" className="mt-1 underline" onClick={() => {
                            if (!navigator.clipboard?.writeText) { setCopyStatus('failed'); return; }
                            void navigator.clipboard.writeText(msg.text).then(() => setCopyStatus('copied'))
                                .catch(() => setCopyStatus('failed'));
                        }}>Copy message</button>}
                        {copyStatus !== 'idle' && <p role="status">{copyStatus === 'copied' ? 'Message copied.' : 'Copy failed. Select the message text to copy it.'}</p>}
                    </div>
                )}

                {/* Metadata-driven Plan Rendering (Fallback/Secondary) */}
                {msg.role === 'model' && planIdFallback && !extractedTools.some(t => t.name === 'propose_plan' && ((t.json.planId || t.json.data?.planId) === planIdFallback)) && (
                    <div className="mt-4 animate-in fade-in slide-in-from-bottom-2 duration-500">
                        <LivingPlanToolRenderer planId={planIdFallback} />
                    </div>
                )}

                {msg.role === 'system' && <span>{msg.text}</span>}

                {/* Render Extracted Tools (Parsed directly from text stream) */}
                {msg.role === 'model' && extractedTools.length > 0 && (() => {
                    const seenPlanIds = new Set<string>();
                    return (
                        <div className="mt-4 flex flex-col gap-4">
                            {extractedTools.map((tool, idx) => {
                                if (tool.name === 'propose_plan') {
                                    const pid = (tool.json.planId || tool.json.data?.planId) as string | undefined;
                                    if (pid && !seenPlanIds.has(pid)) {
                                        seenPlanIds.add(pid);
                                        return (
                                            <div key={`ext-tool-${idx}`} className="animate-in fade-in slide-in-from-bottom-2 duration-500">
                                                <LivingPlanToolRenderer planId={pid} />
                                            </div>
                                        );
                                    }
                                    return null;
                                }
                                
                                if (tool.name === 'analyze_brand_consistency' && tool.json.analysis) {
                                    return (
                                        <div key={`ext-tool-${idx}`} className="my-4 bg-green-900/10 rounded-xl border border-green-500/20 p-4">
                                            <div className="flex items-center gap-2 mb-3 pb-2 border-b border-white/5">
                                                <div className="w-2 h-2 rounded-full bg-green-400 animate-pulse" />
                                                <span className="text-xs font-bold text-green-300 uppercase tracking-widest">Brand Analysis Report</span>
                                            </div>
                                            <div className="prose prose-invert prose-sm max-w-none">
                                                <ReactMarkdown components={{ p: ({ children }: { children?: React.ReactNode }) => <span className="block mb-2 last:mb-0">{children}</span> }}>
                                                    {tool.json.analysis as string}
                                                </ReactMarkdown>
                                            </div>
                                        </div>
                                    );
                                }

                                return null;
                            })}
                        </div>
                    );
                })()}

                {/* 
                 * Tool Result Rendering (Persisted via Thoughts):
                 * Renders rich interactive tool artifacts (images, generated contracts, feedback modals)
                 * directly from persisted thought chains (`thought.type === 'tool_result'`) rather than
                 * inline markdown text, ensuring clean visual separation between dialogue and artifacts.
                 * 
                 * Image Generation Precedence:
                 * 1. Direct URLs (`json.urls` or `json.url`) are rendered first (stateless & fast).
                 * 2. Asset ID lookup in `generatedHistory` store is used as a fallback if direct URLs are omitted.
                 * 
                 * Guide for Adding New Tool-Output Renderers Safely:
                 * 1. Check `toolName` against typed tool names (e.g. `generate_image`, `generate_contract`).
                 * 2. Safely parse JSON payload via `safeJsonParse` (debug-logged on parse failure).
                 * 3. Filter array inputs to ensure strings/valid objects to avoid runtime crashes.
                 * 4. Wrap outputs in an accessible, styled card with messageId and agentId bindings.
                 */}
                {msg.role === 'model' && msg.thoughts?.map((thought, tIdx) => {
                    if (thought.type !== 'tool_result') return null;

                    try {
                        let jsonStr = thought.text;
                        if (jsonStr.startsWith('Success: ')) {
                            jsonStr = jsonStr.substring(9);
                        } else if (jsonStr.startsWith('Error: ')) {
                            return null;
                        }

                        const json = safeJsonParse(jsonStr); if (!json) return null;
                        const toolName = thought.toolName || 'unknown_tool';
                        const rawUrls: string[] = Array.isArray(json.urls)
                            ? json.urls.filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
                            : typeof json.url === 'string' && json.url.trim().length > 0
                                ? [json.url.trim()]
                                : [];

                        if ((toolName === 'generate_image' || toolName === 'batch_edit_images' || toolName === 'generate_high_res_asset' || toolName === 'remix_image') && (rawUrls.length > 0 || json.image_ids)) {
                            // Prefer URLs from the tool output directly (stateless)
                            if (rawUrls.length > 0) {
                                return (
                                    <div key={`tool-res-${tIdx}`} className="flex flex-col gap-4 my-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                                        {rawUrls.map((url: string, idx: number) => (
                                            <ToolImageOutput key={idx} toolName={toolName} idx={idx} url={url} messageId={msg.id} agentId={msg.agentId || 'generalist'} />
                                        ))}
                                    </div>
                                );
                            }

                            // Fallback to ID lookup (requires client state)
                            const { generatedHistory } = useStore.getState();
                            let imageIds: string[] = [];
                            if (json.image_ids && Array.isArray(json.image_ids)) imageIds = json.image_ids;
                            else if (json.asset_id) imageIds = [json.asset_id];

                            const images = imageIds.map(id => generatedHistory.find(h => h.id === id)).filter((img): img is NonNullable<typeof img> => !!img);

                            if (images.length > 0) {
                                return (
                                    <div key={`tool-res-${tIdx}`} className="flex flex-col gap-4 my-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                                        {images.map((img, idx: number) => (
                                            <ToolImageOutput key={idx} toolName={toolName} idx={idx} url={img.url} prompt={img.prompt} messageId={msg.id} agentId={msg.agentId || 'generalist'} />
                                        ))}
                                    </div>
                                );
                            }
                        }

                        // Document Tool Handling
                        if ((toolName === 'generate_contract' || toolName === 'edit_document_with_annotations') && (json.url || json.urls)) {
                            const urls = json.urls || [json.url];
                            return (
                                <div key={`tool-res-${tIdx}`} className="flex flex-col gap-4 my-4 animate-in fade-in slide-in-from-bottom-4 duration-500">
                                    {urls.map((url: string, idx: number) => (
                                        <ToolDocumentOutput key={idx} toolName={toolName} idx={idx} url={url} prompt={json.name || json.title} messageId={msg.id} agentId={msg.agentId || 'generalist'} />
                                    ))}
                                </div>
                            );
                        }

                        // Feedback Tool Handling (Bug/Feature)
                        if ((toolName === 'report_bug' || toolName === 'request_feature') && json.markdownBody) {
                            return (
                                <div key={`tool-res-${tIdx}`} className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                                    <ToolFeedbackOutput 
                                        toolName={toolName} 
                                        title={json.title} 
                                        severity={json.severity} 
                                        priority={json.priority} 
                                        markdownBody={json.markdownBody} 
                                    />
                                </div>
                            );
                        }

                        // Canvas Push Tool Handling (A2UI)
                        if (toolName === 'canvas_push') {
                            const title = (typeof json.title === 'string' && json.title.trim().length > 0)
                                ? json.title.trim()
                                : 'Pushed Document';
                            const docType = typeof json.type === 'string' ? json.type : 'document';
                            return (
                                <div
                                    key={`tool-res-${tIdx}`}
                                    className="my-3 p-3.5 rounded-xl bg-blue-950/30 border border-blue-500/30 flex items-center justify-between gap-3 animate-in fade-in slide-in-from-bottom-2 duration-500"
                                    data-testid="canvas-push-output"
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/30 flex items-center justify-center shrink-0 text-blue-400">
                                            <LayoutGrid size={16} />
                                        </div>
                                        <div className="min-w-0">
                                            <div className="text-xs font-semibold text-white truncate">
                                                {title}
                                            </div>
                                            <div className="text-[10px] text-blue-300/70 font-mono flex items-center gap-1.5 mt-0.5">
                                                <span>Agent Canvas</span>
                                                <span>•</span>
                                                <span className="uppercase">{docType}</span>
                                            </div>
                                        </div>
                                    </div>
                                    <button
                                        onClick={() => {
                                            const store = useStore.getState();
                                            if (!store.isCanvasOpen) {
                                                store.toggleCanvas();
                                            }
                                        }}
                                        className="px-3 py-1.5 rounded-lg bg-blue-500/20 hover:bg-blue-500/30 text-blue-300 border border-blue-500/40 text-xs font-medium shrink-0 transition-colors cursor-pointer flex items-center gap-1.5"
                                        data-testid="view-in-canvas-btn"
                                    >
                                        <span>View in Canvas</span>
                                    </button>
                                </div>
                            );
                        }
                    } catch (_e: unknown) { /* ignore parse errors */ }
                    return null;
                })}

                {msg.isStreaming && (
                    <div className="mt-2 flex items-center gap-1.5 h-4" role="status" aria-label="Intelligence is thinking">
                        <motion.div
                            animate={{ scale: [1, 1.5, 1], opacity: [0.5, 1, 0.5] }}
                            transition={{ repeat: Infinity, duration: 1.5, ease: "easeInOut" }}
                            className="w-1.5 h-1.5 bg-green-500 rounded-full"
                        />
                        <motion.div
                            animate={{ scale: [1, 1.5, 1], opacity: [0.5, 1, 0.5] }}
                            transition={{ repeat: Infinity, duration: 1.5, ease: "easeInOut", delay: 0.2 }}
                            className="w-1.5 h-1.5 bg-green-500/60 rounded-full"
                        />
                        <motion.div
                            animate={{ scale: [1, 1.5, 1], opacity: [0.5, 1, 0.5] }}
                            transition={{ repeat: Infinity, duration: 1.5, ease: "easeInOut", delay: 0.4 }}
                            className="w-1.5 h-1.5 bg-green-500/30 rounded-full"
                        />
                    </div>
                )}

                {msg.attachments && (
                    <div className="mt-4 flex gap-3 flex-wrap">
                        {msg.attachments.map((att, i) => (
                            <motion.div
                                key={i}
                                whileHover={{ scale: 1.05, rotate: 2 }}
                                className="relative group/att"
                            >
                                <div className="absolute inset-0 bg-green-500/20 blur opacity-0 group-hover/att:opacity-100 transition-opacity rounded-xl"></div>
                                {att.loadFailed ? (
                                    <p role="alert" className="w-24 text-xs text-amber-200">Attachment could not be loaded. Reopen this conversation to retry.</p>
                                ) : att.deferred ? (
                                    <DeferredAttachment messageId={msg.id} filename={att.filename} />
                                ) : att.mimeType && !att.mimeType.startsWith('image/') ? (
                                    <div className="w-24 h-24 rounded-xl border border-white/10 shadow-lg relative z-10 flex flex-col items-center justify-center bg-gray-900/50 p-2 text-center overflow-hidden">
                                        <div className="flex-1 flex items-center justify-center">
                                            {att.mimeType.startsWith('audio/') ? (
                                                <svg className="w-8 h-8 text-green-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 19V6l12-3v13M9 19c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zm12-3c0 1.105-1.343 2-3 2s-3-.895-3-2 1.343-2 3-2 3 .895 3 2zM9 10l12-3" />
                                                </svg>
                                            ) : (
                                                <svg className="w-8 h-8 text-blue-400" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M7 21h10a2 2 0 002-2V9.414a1 1 0 00-.293-.707l-5.414-5.414A1 1 0 0012.586 3H7a2 2 0 00-2 2v14a2 2 0 002 2z" />
                                                </svg>
                                            )}
                                        </div>
                                        {att.filename && (
                                            <div className="text-[10px] text-gray-200 truncate w-full mt-1" title={att.filename}>
                                                {att.filename}
                                            </div>
                                        )}
                                        <div className="text-[9px] text-gray-400 font-mono tracking-tighter truncate w-full uppercase mt-1">
                                            {att.mimeType.split('/')[1] || 'FILE'}
                                        </div>
                                    </div>
                                ) : (
                                    <img src={att.base64.startsWith('data:') ? att.base64 : `data:${att.mimeType || 'image/png'};base64,${att.base64}`} className="w-24 h-24 object-cover rounded-xl border border-white/10 shadow-lg relative z-10" alt="attachment" />
                                )}
                                {!att.loadFailed && att.base64 && (
                                    <a
                                        href={att.base64.startsWith('data:') ? att.base64 : `data:${att.mimeType || 'application/octet-stream'};base64,${att.base64}`}
                                        download={attachmentDownloadName(i, att.mimeType || '', att.filename)}
                                        className="relative z-10 mt-1 block text-xs text-amber-200 underline"
                                    >
                                        Download attachment {i + 1}
                                    </a>
                                )}
                            </motion.div>
                        ))}
                    </div>
                )}

                {/* Agent Grading / Feedback */}
                {msg.role === 'model' && !msg.isStreaming && (
                    <>
                        <PersonaResponseActions text={cleanText || msg.text} metadata={msg.metadata} />
                        <MessageRating messageId={msg.id} currentRating={msg.rating} />
                    </>
                )}

                {/* Mobile Remote Source Badge */}
                {msg.source === 'mobile-remote' && (
                    <div className="mt-2 flex items-center gap-1 text-[10px] text-cyan-400/70 font-medium tracking-wide">
                        <span>📱</span>
                        <span>Sent from indiiREMOTE</span>
                    </div>
                )}
            </div>
        </motion.div>
    );
});

MessageItem.displayName = 'MessageItem';

// Alias for backwards compatibility — AgentDashboard imports { ChatMessage }
export { MessageItem as ChatMessage };
