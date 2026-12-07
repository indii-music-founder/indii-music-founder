/**
 * The context an agent run hands to its prompt and tools: the caller's context without the
 * bulky history fields, the agent identity, the token budget, live attachments (deduplicated
 * across the call and the context) and an overview of open agent-canvas panels.
 */
import type { AgentContext } from '@/services/agent/types';
import type { AgentIdentityCard } from '@/services/agent/governance/AgentIdentity';
import { executionTokenBudget, inheritExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { sanitizeObjectForPrompt } from '@/services/intelligence/StreamPayloadGuard';
import { importWithRetry } from '@/utils/dynamicImport';

export type EnrichedAgentContext = AgentContext & { agentIdentity: AgentIdentityCard; [key: string]: unknown };

/** Build the enriched context and token budget for one agent run. */
export async function buildEnrichedAgentContext(
    agentId: string,
    identityCard: AgentIdentityCard | null,
    context: AgentContext | undefined,
    signal: AbortSignal | undefined,
    attachments: { mimeType: string; base64: string }[] | undefined,
): Promise<{ enrichedContext: EnrichedAgentContext; tokenBudget: ReturnType<typeof executionTokenBudget> }> {
    // KEEPER: Prevent Context Duplication
    const {
        chatHistoryString,
        chatHistory,
        memoryContext,
        boardroomTask: _boardroomTask,
        assetReferences: _assetReferences,
        attachments: _attachments,
        signal: _signal,
        ...leanContext
    } = (context || {}) as Record<string, unknown>;

    const enrichedContext: AgentContext & { agentIdentity: AgentIdentityCard; [key: string]: unknown } = sanitizeObjectForPrompt({
        ...leanContext,
        userId: context?.userId,
        orgId: context?.orgId,
        projectId: context?.projectId,
        executingAgentId: agentId,
        // GEAP: Inject agent identity into context for provenance tracking
        agentIdentity: identityCard,
    });
    enrichedContext.signal = signal;
    const tokenBudget = executionTokenBudget(context ?? enrichedContext, 1_500_000);
    if (context) inheritExecutionTokenBudget(context, enrichedContext);
    enrichedContext.assetReferences = context?.assetReferences;
    const isLiveAttachment = (att: { mimeType?: string; base64?: string } | undefined): att is { mimeType: string; base64: string } =>
        Boolean(
            att &&
            typeof att.mimeType === 'string' &&
            att.mimeType.trim().length > 0 &&
            typeof att.base64 === 'string' &&
            att.base64.trim().length > 0 &&
            !att.base64.trim().startsWith('[elided ')
        );
    const resolvedAttachments = (attachments || []).filter(isLiveAttachment);
    for (const ctxAtt of (context?.attachments || []).filter(isLiveAttachment)) {
        if (!resolvedAttachments.some(att => att.base64 === ctxAtt.base64 && att.mimeType === ctxAtt.mimeType)) {
            resolvedAttachments.push(ctxAtt);
        }
    }
    enrichedContext.attachments = resolvedAttachments.length > 0 ? resolvedAttachments : undefined;

    // Agent Canvas Context Injection: If agent canvas has active panels, inject lightweight overview
    try {
        const { useStore } = await importWithRetry(() => import('@/core/store'));
        const state = useStore.getState();
        if (state.canvasPanels && state.canvasPanels.length > 0) {
            (enrichedContext as Record<string, unknown>).activeAgentCanvas = {
                isCanvasOpen: Boolean(state.isCanvasOpen),
                panelCount: state.canvasPanels.length,
                panels: state.canvasPanels.map((p) => ({
                    id: p.id,
                    type: p.type,
                    title: p.title,
                    agentId: p.agentId,
                })),
            };
        }
    } catch {
        // Fail-open: Context injection is non-fatal
    }

    return { enrichedContext, tokenBudget };
}
