/**
 * Agent output guardrails: the final-response checks applied to every agent answer (and to
 * streamed answers), recovery of an image tool outcome that already completed when a later
 * step failed, and verified answers to capability questions.
 */
import { logger } from '@/utils/logger';
import {
    AgentContext,
    AgentResponse,
    AnyToolFunction,
    ToolFunctionArgs,
    ToolFunctionResult,
} from '@/services/agent/types';
import { executionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { AppErrorCode } from '@/shared/types/errors';
import { importWithRetry } from '@/utils/dynamicImport';

/**
 * A specialist tool may finish before the model is asked to summarize its
 * result. If that summary-only turn is throttled, preserve the authoritative
 * tool outcome instead of replacing it with a misleading generation error.
 * The limiter remains enforced; this method never makes another model call.
 */
export function recoverAuthoritativeImageToolOutcome(
    agentId: string,
    error: unknown,
    lastToolResult: ToolFunctionResult | undefined,
    toolCalls: Array<{ name: string; args: ToolFunctionArgs; result: ToolFunctionResult | string }>
): AgentResponse | null {
    if (!lastToolResult || toolCalls.length === 0) return null;

    const lastToolCall = toolCalls[toolCalls.length - 1];
    const isImageTool = lastToolCall?.name === 'generate_image' || lastToolCall?.name === 'indii_image_gen';
    if (!isImageTool) return null;

    // The image tool result is the authoritative effect receipt. Once it
    // completed, a later summary-only timeout/network/5xx/capacity failure
    // must not turn that completed action into a false failure or retry.
    if (lastToolResult.success) {
        return {
            text: lastToolResult.message?.trim() || 'The requested image completed successfully.',
            data: lastToolResult.data,
            toolCalls,
        };
    }

    const record = error && typeof error === 'object'
        ? error as { code?: unknown; status?: unknown; message?: unknown }
        : {};
    const message = error instanceof Error
        ? error.message
        : typeof record.message === 'string'
            ? record.message
            : String(error);
    const isRateLimited = (
        record.code === AppErrorCode.RATE_LIMITED
        || record.code === AppErrorCode.GENERATION_CAPACITY_LIMITED
        || record.code === 'resource-exhausted'
        || record.code === 'functions/resource-exhausted'
        || record.status === 429
        || message.trim() === 'Too many AI generation requests. Please retry shortly.'
    );
    if (!isRateLimited) return null;

    const toolErrorCode = typeof lastToolResult.metadata?.errorCode === 'string'
        ? lastToolResult.metadata.errorCode
        : 'TOOL_EXECUTION_FAILED';
    const isCapacityFailure = ['QUOTA_EXCEEDED', 'RATE_LIMITED', 'RESOURCE_EXHAUSTED', 'GENERATION_CAPACITY_LIMITED'].includes(toolErrorCode);
    const subject = 'Image generation';

    return {
        text: isCapacityFailure
            ? `${subject} is temporarily busy. Please wait about one minute and try again. No result was reported as completed.`
            : `${subject} did not complete. Please try again. No result was reported as completed.`,
        error: toolErrorCode,
        toolCalls,
    };
}

/**
 * Screens an agent's final response text through capability-truth, ModelArmor,
 * and Jev guardrails before returning it to the caller.
 */
export async function applyOutputGuardrails(
    agentId: string,
    rawText: string,
    toolCalls: Array<{ name: string; args: ToolFunctionArgs; result: ToolFunctionResult | string }>,
    tokenBudget: ReturnType<typeof executionTokenBudget>, userRequest: string
): Promise<string> {
    let finalResponse = rawText;

    // Guardrail against ungrounded engineering roadmap/deficit hallucinations
    const { detectUngroundedEngineeringHallucination, detectCapabilityOverclaim, sanitizeAgentCapabilityOutput } = await importWithRetry(() => import('@/services/agent/capabilityTruth'));
    const hallucinationCheck = detectUngroundedEngineeringHallucination(finalResponse);
    const overclaimCheck = detectCapabilityOverclaim(finalResponse);
    if (hallucinationCheck.hasHallucination) {
        logger.warn(`[BaseAgent] 🛡️ Intercepted ungrounded engineering hallucination in ${agentId}: "${hallucinationCheck.snippet}". Replacing with verified runtime truth.`);
        finalResponse = sanitizeAgentCapabilityOutput(finalResponse);
    }
    if (overclaimCheck.hasOverclaim) {
        logger.warn(`[BaseAgent] 🛡️ Intercepted capability overclaim in ${agentId}: "${overclaimCheck.snippet}". Replacing with grounded capability audit (issue #317).`);
        finalResponse = sanitizeAgentCapabilityOutput(finalResponse);
        void import('@/services/agent/truthOverclaimReporter').then(({ reportOverclaimIfNeeded }) =>
            reportOverclaimIfNeeded({
                snippet: overclaimCheck.snippet || finalResponse,
                source: 'deterministic',
                signal: overclaimCheck.matchedPattern,
                agentId: agentId,
            }),
        ).catch(() => undefined);
    }

    const { ModelArmor, getDefaultPolicy } = await importWithRetry(() => import('@/services/agent/governance/ModelArmor'));
    const outputCheck = await ModelArmor.scanOutput(finalResponse, getDefaultPolicy());
    if (outputCheck.redactedResponse) {
        finalResponse = outputCheck.redactedResponse;
    }

    // TypeSafe/Jev guardrail — screens for hallucinations before user sees response.
    // Fully soft-fail: times out after 2s, never throws, passes through on any error.
    try {
        const { jevGuardrailService } = await importWithRetry(() => import('@/services/agent/guardrails/JevGuardrailService'));
        const guardrailResult = await Promise.race([
            jevGuardrailService.screen({
                text: finalResponse, userRequest,
                tool_calls: toolCalls,
                agentId: agentId,
            }, tokenBudget),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ]);
        if (guardrailResult && guardrailResult.wasModified) {
            logger.warn(`[BaseAgent] 🛡️ Jev guardrail intercepted response for ${agentId}. Flags: ${guardrailResult.flags.join(', ')}`);
            finalResponse = guardrailResult.text;
        }
    } catch (guardrailErr) {
        logger.debug(`[BaseAgent] Jev guardrail skipped (non-fatal): ${guardrailErr}`);
    }

    return finalResponse;
}

/** Screen a streamed agent answer: engineering hallucinations and capability overclaims, ModelArmor redaction, and the Jev guardrail (2.5 s cap). */
export async function screenStreamedAgentText(agentId: string, text: string, task: string, context: AgentContext | undefined): Promise<string> {
    let fullText = text;
    const { detectUngroundedEngineeringHallucination, detectCapabilityOverclaim, sanitizeAgentCapabilityOutput } = await importWithRetry(() => import('@/services/agent/capabilityTruth'));
    const hallucinationCheck = detectUngroundedEngineeringHallucination(fullText);
    const overclaimCheck = detectCapabilityOverclaim(fullText);
    if (hallucinationCheck.hasHallucination) {
        logger.warn(`[BaseAgent] 🛡️ Intercepted streaming ungrounded engineering hallucination in ${agentId}: "${hallucinationCheck.snippet}". Replacing with verified runtime truth.`);
        fullText = sanitizeAgentCapabilityOutput(fullText);
    }
    if (overclaimCheck.hasOverclaim) {
        logger.warn(`[BaseAgent] 🛡️ Intercepted streaming capability overclaim in ${agentId}: "${overclaimCheck.snippet}". Replacing with grounded capability audit (issue #317).`);
        fullText = sanitizeAgentCapabilityOutput(fullText);
        void import('@/services/agent/truthOverclaimReporter').then(({ reportOverclaimIfNeeded }) =>
            reportOverclaimIfNeeded({
                snippet: overclaimCheck.snippet || fullText,
                source: 'deterministic',
                signal: overclaimCheck.matchedPattern,
                agentId,
            }),
        ).catch(() => undefined);
    }

    try {
        const { ModelArmor, getDefaultPolicy } = await importWithRetry(() => import('@/services/agent/governance/ModelArmor'));
        const outputCheck = await ModelArmor.scanOutput(fullText, getDefaultPolicy());
        if (outputCheck.redactedResponse) {
            fullText = outputCheck.redactedResponse;
        }
    } catch (armorErr) {
        logger.debug(`[BaseAgent] Streaming ModelArmor scan skipped: ${armorErr}`);
    }

    try {
        const { jevGuardrailService } = await importWithRetry(() => import('@/services/agent/guardrails/JevGuardrailService'));
        const guardrailResult = await Promise.race([
            jevGuardrailService.screen({
                text: fullText, userRequest: task,
                tool_calls: [],
                agentId,
            }, executionTokenBudget(context, 1_500_000)),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ]);
        if (guardrailResult && guardrailResult.wasModified) {
            logger.warn(`[BaseAgent] 🛡️ Jev guardrail intercepted streaming response for ${agentId}. Flags: ${guardrailResult.flags.join(', ')}`);
            fullText = guardrailResult.text;
        }
    } catch (guardrailErr) {
        logger.debug(`[BaseAgent] Streaming Jev guardrail skipped (non-fatal): ${guardrailErr}`);
    }
    return fullText;
}

/** Answer a capability or department-readiness question from verified runtime truth, or return null when `task` is not one. */
export async function answerCapabilityQuestion(
    authorizedTools: string[] | undefined,
    functions: Record<string, AnyToolFunction>,
    task: string,
    context: AgentContext | undefined,
): Promise<string | null> {
    const capabilityIntent = context?.conversationMode === 'boardroom'
        ? context.boardroomTask?.rawUserUtterance
        : task;
    if (capabilityIntent === undefined) return null;
    const { isCapabilityQuestion, isDepartmentAuditOrReadinessQuestion, buildDepartmentAuditReport, buildCapabilitySummary, getCapabilityHealth } = await importWithRetry(() => import('@/services/agent/capabilityTruth'));
    if (!isCapabilityQuestion(capabilityIntent)) return null;
    if (isDepartmentAuditOrReadinessQuestion(capabilityIntent)) {
        return buildDepartmentAuditReport({ query: capabilityIntent });
    }
    const { loadCapabilitySnapshot } = await importWithRetry(() => import('@/services/agent/CapabilitySnapshotService'));
    const { agentRegistry } = await importWithRetry(() => import('@/services/agent/registry'));
    const registeredTools = (authorizedTools || []).filter(
        tool => typeof functions?.[tool] === 'function',
    );
    const snapshot = await loadCapabilitySnapshot();
    return buildCapabilitySummary({
        authorizedTools: registeredTools,
        registeredSpecialistIds: agentRegistry.getAll().map(agent => agent.id),
        snapshot,
        health: getCapabilityHealth(),
        query: capabilityIntent,
    });
}
