/**
 * The authorization gate every agent tool call passes before it runs: read-only discussion,
 * the agent's tool allowlist, reviewed risk classification, the Boardroom side-effect owner,
 * the Autonomous Computer Control opt-in, and the human approval queue for tools that require it.
 */
import { unauthorizedToolFailure } from '@/services/agent/executionFailure';
import { logger } from '@/utils/logger';
import {
    AgentResponse,
    AgentProgressCallback,
    ToolDefinition,
    FunctionDeclaration,
    AgentContext,
    AnyToolFunction,
    ToolFunctionArgs,
    ToolFunctionResult,
} from '@/services/agent/types';
import type { Tool } from '@/shared/types/ai.dto';
import { ZodType } from 'zod';
import { ExecutionContextFactory } from '@/services/agent/context/AgentExecutionContext';
import { ToolExecutionContext } from '@/services/agent/ToolExecutionContext';
import { toolError } from '@/services/agent/utils/ToolUtils';
import { type AgentIdentityCard } from '@/services/agent/governance/AgentIdentity';
import { isAllowedInReadOnlyDiscussion, resolveToolRiskMetadata } from '@/services/agent/ToolRiskRegistry';
import { toolApprovalService } from '@/services/agent/governance/ToolApprovalService';
import { artistOperatingProfileService } from '@/services/agent/governance/ArtistOperatingProfileService';
import { hasAutonomousComputerControl } from '@indii/shared';

import { importWithRetry } from '@/utils/dynamicImport';

export const BOARDROOM_SINGLE_OWNER_TOOL_NAMES = new Set(['generate_image', 'indii_image_gen']);

type ToolCallRecord = { name: string; args: ToolFunctionArgs; result: ToolFunctionResult | string };

/** proceed: run the tool; skip: record the block, add promptNote to the prompt and go on to the next call; halt: end the run with response (already rolled back). */
export type ToolGateOutcome =
    | { kind: 'proceed'; riskMeta: NonNullable<ReturnType<typeof resolveToolRiskMetadata>> }
    | { kind: 'skip'; promptNote: string }
    | { kind: 'halt'; response: AgentResponse };

/** What the gate reads from the agent and the current run. */
export interface ToolGateInput {
    agentId: string;
    name: string;
    args: ToolFunctionArgs;
    tools: ToolDefinition[];
    authorizedToolsPolicy: string[] | undefined;
    functions: Record<string, AnyToolFunction>;
    toolSchemas: Map<string, ZodType>;
    allFunctions: FunctionDeclaration[];
    context: AgentContext | undefined;
    enrichedContext: AgentContext & { agentIdentity: AgentIdentityCard; [key: string]: unknown };
    toolCalls: ToolCallRecord[];
    onProgress: AgentProgressCallback | undefined;
    executionContext: Awaited<ReturnType<typeof ExecutionContextFactory.fromAgentContext>>;
    reportedUsage: { promptTokens: number; completionTokens: number; totalTokens: number } | undefined;
}

/** Decide whether one tool call may run, recording any block in toolCalls. */
export async function authorizeAgentToolCall(gate: ToolGateInput): Promise<ToolGateOutcome> {
    const {
        agentId, name, args, tools, authorizedToolsPolicy, functions, toolSchemas, allFunctions,
        context, enrichedContext, toolCalls, onProgress, executionContext, reportedUsage,
    } = gate;
    const halt = (response: AgentResponse): ToolGateOutcome => ({ kind: 'halt', response });
    // Runtime tool authorization enforcement
    // Explicit agent policy wins; otherwise a call must be in the
    // reviewed pool actually offered to this execution.
    const declarations = tools.flatMap((t: ToolDefinition) => t.functionDeclarations);
    const authorizedTools = authorizedToolsPolicy ?? allFunctions.map(tool => tool.name);
    const universalTrashTools = new Set(['list_trash', 'move_to_trash', 'restore_from_trash']);
    const riskMeta = resolveToolRiskMetadata(name, functions[name] ? declarations.find(d => d.name === name) : undefined);
    if (context?.isReadOnly && !isAllowedInReadOnlyDiscussion(name, riskMeta)) {
        const blockedResult = toolError('This response is for discussion only. No action was executed.', 'READ_ONLY_EXECUTION');
        toolCalls.push({ name, args, result: blockedResult });
        return { kind: 'skip', promptNote: `\n[Tool ${name} blocked: this is a read-only discussion.]\n` };
    }
    if (!authorizedTools.includes(name) && !universalTrashTools.has(name)) {
        logger.warn(`[BaseAgent] SECURITY: Agent '${agentId}' attempted unauthorized tool call: '${name}'`);
        const failure = unauthorizedToolFailure(agentId, name);
        const message = `Tool '${name}' is not authorized for agent '${agentId}'.`;
        const blockedResult: ToolFunctionResult = { success: false, error: message, failure };
        toolCalls.push({ name, args, result: blockedResult });
        onProgress?.({ type: 'tool_result', toolName: name, content: `Error: ${message}` });
        await executionContext.rollback();
        return halt({
            ...(reportedUsage ? { usage: reportedUsage } : {}),
            text: `${message} The blocked call was not executed. Choose an authorized agent to continue.`,
            error: message, failure, data: blockedResult, toolCalls,
        });
    }
    if (!riskMeta) {
        const blockedResult = toolError(`Tool '${name}' has no reviewed risk classification.`, 'UNCLASSIFIED_TOOL');
        toolCalls.push({ name, args, result: blockedResult });
        return { kind: 'skip', promptNote: `\n[Tool ${name} blocked: no reviewed risk classification.]\n` };
    }

    if (
        context?.boardroomDispatchPlan?.leaseId
        && BOARDROOM_SINGLE_OWNER_TOOL_NAMES.has(name)
        && context.boardroomDispatchPlan.sideEffectOwnerAgentId !== agentId
    ) {
        logger.warn(`[BaseAgent] Boardroom side-effect tool '${name}' blocked for advisory agent '${agentId}'.`);
        const blockedResult: ToolFunctionResult = {
            success: false,
            error: 'This Boardroom participant is advisory for the current action. No generation request was submitted.',
            metadata: { errorCode: 'BOARDROOM_SIDE_EFFECT_OWNER_MISMATCH' },
        };
        toolCalls.push({ name, args, result: blockedResult });
        await executionContext.rollback();
        return halt({
            text: 'This participant remained advisory. No generation request was submitted.',
            error: 'BOARDROOM_SIDE_EFFECT_OWNER_MISMATCH',
            toolCalls,
        });
    }

    // ISSUE-1172 fix (re-ticketed from ISSUE-1115): Artist Operating Profile gate.
    // Every `computer_*` tool above 'read' tier (computer_screenshot, computer_open_app,
    // computer_click/type/key/scroll/drive) is ALSO gated on the artist having
    // explicitly opted into autonomous computer control via Settings > Automation.
    // Fail-closed: an artist who has never touched that setting (no AOP doc at all)
    // is NOT opted in. This fires before the ISSUE-1116 approval-queue gate below so
    // an artist who never opted in doesn't even get a pending-approval entry created —
    // there is nothing to approve into until the capability itself is turned on.
    if (name.startsWith('computer_') && riskMeta.riskTier !== 'read') {
        const aop = await artistOperatingProfileService.getProfile();
        if (!hasAutonomousComputerControl(aop)) {
            logger.warn(`[BaseAgent] Tool '${name}' blocked: artist has not enabled Autonomous Computer Control (Artist Operating Profile).`);
            const blockedResult: ToolFunctionResult = {
                success: false,
                error: `Tool '${name}' requires Autonomous Computer Control to be enabled in Settings > Automation before it can be requested.`
            };
            toolCalls.push({ name, args, result: blockedResult });
            await executionContext.rollback();
            return halt({
                ...(reportedUsage ? { usage: reportedUsage } : {}),
                text: `Execution paused: '${name}' needs Autonomous Computer Control enabled in Settings > Automation first.`,
                toolCalls,
                error: 'AUTONOMOUS_COMPUTER_CONTROL_DISABLED'
            });
        }
    }

    // ISSUE-1116 fix: real pre-execution approval gate. ToolRiskRegistry's
    // requiresApproval flag was previously pure metadata — nothing checked it
    // before dispatch. This halts execution and persists a pending approval
    // record (ToolApprovalService); the tool call only actually runs when a
    // human approves it via the RightPanel Approvals tab, which executes the
    // exact original call directly (not a re-run of this LLM turn).
    //
    if (riskMeta.requiresApproval) {
        logger.info(`[BaseAgent] Tool '${name}' requires approval (risk tier: ${riskMeta.riskTier}). Halting execution loop.`);
        const schema = toolSchemas.get(name);
        try {
            schema?.parse(args);
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            const invalidResult = toolError(`Invalid arguments for '${name}': ${message}`, 'INVALID_TOOL_ARGUMENTS');
            toolCalls.push({ name, args, result: invalidResult });
            return { kind: 'skip', promptNote: `\n[Tool ${name} rejected: invalid arguments. ${message}]\n` };
        }
        const { TOOL_REGISTRY } = await importWithRetry(() => import('@/services/agent/tools'));
        const selectedTool = functions[name] ?? TOOL_REGISTRY[name];
        if (!selectedTool || (name.startsWith('computer_') && selectedTool !== TOOL_REGISTRY[name])) {
            const message = `Tool '${name}' has no trusted approval implementation.`;
            toolCalls.push({ name, args, result: toolError(message, 'UNBOUND_APPROVAL_TOOL') });
            await executionContext.rollback();
            return halt({ ...(reportedUsage ? { usage: reportedUsage } : {}), text: message, error: message, toolCalls });
        }
        const approvalId = await toolApprovalService.createPendingApproval({
            agentId: agentId,
            toolName: name,
            args,
            riskTier: riskMeta.riskTier,
            description: riskMeta.description,
            ...(!name.startsWith('computer_') ? {
                execute: async (approvedArgs: ToolFunctionArgs): Promise<ToolFunctionResult> => {
                    const approvedExecutionContext = await ExecutionContextFactory.fromAgentContext({
                        userId: context?.userId,
                        projectId: context?.projectId,
                        traceId: context?.traceId,
                    }, agentId);
                    const approvedToolContext = new ToolExecutionContext(approvedExecutionContext);
                    try {
                        schema?.parse(approvedArgs);
                        const result = await selectedTool(approvedArgs, { ...enrichedContext, signal: undefined }, approvedToolContext);
                        if (result.success) await approvedExecutionContext.commit();
                        else await approvedExecutionContext.rollback();
                        return result;
                    } catch (error: unknown) {
                        await approvedExecutionContext.rollback();
                        throw error;
                    }
                }
            } : {}),
        });
        if (!approvalId) {
            const message = `Approval for '${name}' could not be saved. The tool was not executed.`;
            toolCalls.push({ name, args, result: toolError(message, 'APPROVAL_UNAVAILABLE') });
            await executionContext.rollback();
            return halt({ ...(reportedUsage ? { usage: reportedUsage } : {}), text: message, error: message, toolCalls });
        }
        const blockedResult: ToolFunctionResult = {
            success: false,
            error: `Tool '${name}' requires explicit approval before it can run (risk tier: ${riskMeta.riskTier}). Approval request: ${approvalId}.`
        };
        toolCalls.push({ name, args, result: blockedResult });
        await executionContext.rollback();
        return halt({
            ...(reportedUsage ? { usage: reportedUsage } : {}),
            text: `Execution paused: '${name}' requires your explicit approval (${riskMeta.description}). Check the Approvals panel to approve or deny.`,
            toolCalls,
            error: 'AWAITING_TOOL_APPROVAL'
        });
    }
    return { kind: 'proceed', riskMeta };
}
