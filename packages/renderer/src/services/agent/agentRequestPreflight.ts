/**
 * Per-iteration preflight for an agent run: the call-rate and spend circuit breakers, and the
 * request contents (ModelArmor input scan, attachments, payload-budget compaction).
 */
import { logger } from '@/utils/logger';
import type { AgentContext } from '@/services/agent/types';
import type { EnrichedAgentContext } from '@/services/agent/enrichedAgentContext';
import { latestGeneratedItem } from '@/services/agent/galleryAssets';
import { compressStreamImageAttachments, assertContentsWithinStreamBudget, elideBase64Payloads, streamImageTargetForRequest } from '@/services/intelligence/StreamPayloadGuard';
import { importWithRetry } from '@/utils/dynamicImport';

/** Why an iteration stopped before calling the model. */
export interface AgentPreflightHalt {
    text: string;
    error?: string;
    data?: null;
}

type Membership = typeof import('@/services/MembershipService')['MembershipService'];

/**
 * Record this model call and check the circuit breakers: more than 20 calls in a minute, or a
 * spend check that is refused. Stores the pruned call history before the spend check; returns a halt when a breaker trips.
 */
export async function checkAgentCallBreakers(
    agentId: string,
    callHistory: number[] | undefined,
    setCallHistory: (history: number[]) => void,
    MembershipService: Membership,
): Promise<AgentPreflightHalt | null> {
    let history = callHistory;
    // Phase 3: High-frequency call detection (Rate Limiting)
    const now = Date.now();
    if (Array.isArray(history)) {
        history.push(now);
        // Keep history within last minute
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        history = history.filter((t, idx) => {
            return now - t < 60000;
        });
    } else {
        history = [now];
    }
    setCallHistory(history);

    if (history.length > 20) {
        logger.error(`[BaseAgent] HIGH FREQUENCY DETECTED: ${agentId} attempted > 20 calls in 1 minute. Aborting to prevent burn.`);
        return {
            text: 'Task aborted: High-frequency LLM call pattern detected (>20 calls/min). Safety circuit breaker triggered.',
            error: 'High-frequency Abort',
        };
    }

    // Phase 2: Integrated budget circuit breaker check
    const budgetCheck = await MembershipService.checkBudget(0.01);
    if (!budgetCheck.allowed) {
        logger.warn(`[BaseAgent] Budget circuit breaker triggered for ${agentId}.`);
        const tier = await MembershipService.getCurrentTier();
        return {
            text: (budgetCheck.requiresApproval
                ? 'Task paused: The next step exceeds the $0.50 auto-approval threshold. Please review and authorize the next action in the Ledger.'
                : 'Task ended: Your daily budget limit has been reached or a session-wide emergency limit was triggered.') +
                ' \n\nHint: ' + (budgetCheck.requiresApproval
                ? 'Approval Required' :
                  (tier === 'free' ? 'Upgrade to Pro for a $10/day limit.' :
                   tier === 'pro' ? 'Upgrade to Founder for a $500/day limit.' :
                   'Contact support if you need a higher limit.')),
            error: budgetCheck.requiresApproval ? 'Approval Required' : 'Daily spend limit reached',
        };
    }
    return null;
}

/** The request contents for one model call, or a halt. */
export type AgentRequestOutcome =
    | { kind: 'ready'; requestContents: { role: 'user'; parts: ({ text: string } | { inlineData: { mimeType: string; data: string } })[] }[] }
    | ({ kind: 'halt' } & AgentPreflightHalt);

/**
 * Scan the new task with ModelArmor, gather the attachments (auto-injecting the latest generated
 * image for creative and brand), compress them, and compact the payload when it is over the
 * backend budget. Halts when ModelArmor blocks the task or the payload cannot fit.
 */
export async function prepareAgentRequest(
    agentId: string,
    iterations: number,
    task: string,
    fullPrompt: string,
    enrichedContext: EnrichedAgentContext,
    context: AgentContext | undefined,
): Promise<AgentRequestOutcome> {
    // Prepare request contents
    const { ModelArmor, getDefaultPolicy } = await importWithRetry(() => import('@/services/agent/governance/ModelArmor'));
    // Only scan the new task/input to prevent false positives from the agent's own history
    // (e.g., identity locks repeating "ignore previous instructions")
    const armorResult = await ModelArmor.scanInput(task, getDefaultPolicy());
    if (!armorResult.allowed) {
        return { kind: 'halt', text: `[Blocked by Model Armor] ${armorResult.reason}`, data: null };
    }

    const finalAttachments = [...(enrichedContext.attachments || [])];

    // Auto-inject the latest generated artifact if it's the creative agent and the user asks to look at something
    if (finalAttachments.length === 0 && ['creative', 'brand'].includes(agentId) && context?.chatHistory) {
        const { useStore } = await importWithRetry(() => import('@/core/store'));
        const generatedHistory = useStore.getState().generatedHistory || [];
        if (generatedHistory.length > 0) {
            const lastItem = latestGeneratedItem(generatedHistory);
            if (lastItem && lastItem.url && lastItem.url.startsWith('data:image/')) {
                const match = lastItem.url.match(/^data:(image\/[a-zA-Z+]+);base64,(.+)$/);
                if (match && match[1] && match[2]) {
                    finalAttachments.push({ mimeType: match[1], base64: match[2] });
                }
            }
        }
    }

    // Compress oversized raster attachments BEFORE serialization.
    // Raw base64 images (attachments and the auto-injected
    // generated artifact above) can exceed the backend contents guard
    // and surfaced as an opaque INTERNAL_ERROR (ERROR_LEDGER
    // 2026-08-27). Fail-open: compression errors keep the original.
    const streamAttachments = await compressStreamImageAttachments(
        finalAttachments, streamImageTargetForRequest(fullPrompt, finalAttachments)
    );

    let requestContents = [{
        role: 'user' as const,
        parts: [
            { text: fullPrompt },
            ...streamAttachments.map(a => ({
                inlineData: { mimeType: a.mimeType, data: a.base64 }
            }))
        ]
    }];

    // Server-guard mirror: fail-safe auto-compaction before network call.
    // If the initial payload exceeds the 800K-character budget, auto-heal by:
    // 1. Eliding raw base64 data URLs in prompt text.
    // 2. Compressing attachments to the measured remaining space,
    //    with an additional per-image ceiling of 250_000 chars.
    // Only halt if even after compaction the payload cannot fit within budget.
    try {
        assertContentsWithinStreamBudget(requestContents, `${agentId}#iteration-${iterations}`);
    } catch (payloadError) {
        logger.warn(`[BaseAgent] Payload budget exceeded in ${agentId}, attempting self-healing compaction...`, payloadError);
        const compactedPrompt = elideBase64Payloads(fullPrompt);
        const compactedAttachments = await compressStreamImageAttachments(
            finalAttachments, Math.min(250_000, streamImageTargetForRequest(compactedPrompt, finalAttachments))
        );
        requestContents = [{
            role: 'user' as const,
            parts: [
                { text: compactedPrompt },
                ...compactedAttachments.map(a => ({
                    inlineData: { mimeType: a.mimeType, data: a.base64 }
                }))
            ]
        }];
        try {
            assertContentsWithinStreamBudget(requestContents, `${agentId}#iteration-${iterations}-compacted`);
            logger.info(`[BaseAgent] Self-healing compaction succeeded for ${agentId}`);
        } catch (compactError) {
            logger.warn(`[BaseAgent] Payload budget halted execution in ${agentId} even after compaction.`, compactError);
            return {
                kind: 'halt',
                text: 'Task halted: request payload exceeds the backend limit even after image compression and context compaction. Reduce image attachments or start a fresh conversation.',
                error: 'Payload Too Large',
            };
        }
    }
    return { kind: 'ready', requestContents };
}
