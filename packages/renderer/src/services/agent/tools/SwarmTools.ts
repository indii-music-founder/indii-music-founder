import { delegatedAgentResult } from '@/services/agent/executionFailure';
import type { AgentResponse } from '@/services/agent/types';
import { a2aClient, A2ATransportUnavailableError } from '@/services/agent/a2a/A2AClient';
import { AgentContext, ToolFunctionResult, VALID_AGENT_IDS } from '@/services/agent/types';
import { executionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { wrapTool, toolSuccess, toolError } from '@/services/agent/utils/ToolUtils';
import { logger } from '@/utils/logger';
import { validateHubAndSpoke } from '@/services/agent/types';
import { agentIdentityService } from '@/services/agent/governance/AgentIdentity';
import { importWithRetry } from '@/utils/dynamicImport';
import { DelegationLoopDetector } from '@/services/agent/LoopDetector';
import { ProductSkillRegistry } from '@/services/agent/skills/ProductSkillRegistry';

/**
 * consult_specialist - A2A Swarm communication tool (canonical, single source of truth).
 * Enables an agent to securely consult another specialist agent using the A2A protocol.
 * Includes circuit-breaker fallback to in-process runAgent if A2A transport fails.
 */
export const consult_specialist = wrapTool(
    'consult_specialist',
    async (args: { targetAgentId?: string; agentId?: string; task: string; sharedContext?: string }, context?: AgentContext): Promise<ToolFunctionResult> => {
        // Normalize arg name: support both targetAgentId and agentId (deprecated)
        const targetAgentId = (args.targetAgentId || args.agentId) as string;
        const { task, sharedContext } = args;

        if (!targetAgentId) {
            return toolError('consult_specialist requires targetAgentId or agentId');
        }

        if (!context?.directive) {
            logger.warn(`[A2A:Consult] No active Directive in context for ${targetAgentId}`);
            return toolError(`Consultation with '${targetAgentId}' failed: No active Directive found. Digital Handshake requires a directive for security gating.`);
        }

        // Validate agent ID
        if (!(VALID_AGENT_IDS as readonly string[]).includes(targetAgentId)) {
            return toolError(`Invalid agent ID: ${targetAgentId}`);
        }

        // Validate hub-and-spoke (cast to valid AgentId type)
        const sourceAgentId = context.agentIdentity?.agentId || 'unknown';
        const hubSpokeError = validateHubAndSpoke(sourceAgentId, targetAgentId);
        if (hubSpokeError) {
            logger.warn(`[A2A:Consult] Hub-and-spoke violation: ${hubSpokeError}`);
            return toolError(hubSpokeError);
        }

        // Judgment layer: A2A consult chains share the same delegation-depth/loop
        // budget as delegate_task (DelegationLoopDetector: MAX_DELEGATION_DEPTH=4,
        // repeat-target = loop). Closes the previously uncapped swarm-delegation path.
        const swarmId = context.swarmId || context.traceId || 'unknown';
        const depthCheck = DelegationLoopDetector.recordDelegation(swarmId, targetAgentId);
        if (depthCheck.isLoop) {
            logger.warn(`[A2A:Consult] Delegation loop/depth exceeded: ${depthCheck.reason}. Pattern: ${depthCheck.pattern}`);
            return toolError(`Cannot consult: ${depthCheck.reason}. Chain: ${depthCheck.pattern}`, 'DELEGATION_LOOP');
        }

        // GEAP: Record delegation provenance
        if (context.agentIdentity && agentIdentityService) {
            try {
                agentIdentityService.recordDelegation(
                    context.agentIdentity,
                    'consult_specialist',
                    targetAgentId,
                    context.traceId
                );
            } catch (e) {
                logger.debug(`[A2A:Consult] Failed to record GEAP provenance: ${e}`);
            }
        }

        // sourceAgentId is the REAL calling agent (e.g. 'generalist'), distinct from
        // the crypto reply channel. The router uses it for hub-and-spoke validation.
        const callerAgentId = context.agentIdentity?.agentId;
        const localCtx = context.runAgent ? {
            runAgent: context.runAgent,
            parentContext: context,
            traceId: context.traceId,
            streamAgent: context.streamAgent,
        } : undefined;

        // Streaming path (additive): when a live UI sink AND a streaming runner are
        // present, stream the specialist's deltas progressively into the user-facing
        // message. Any stream failure falls through to the invoke() path below.
        const canStream = typeof context.emitToken === 'function' && typeof context.streamAgent === 'function';
        if (canStream) {
            try {
                logger.info(`[A2A:Consult] ${sourceAgentId} -> ${targetAgentId} (streaming): ${task}`);
                let full = '';
                for await (const ev of a2aClient.stream(
                    targetAgentId,
                    'agent.execute',
                    { task, sharedContext, sourceAgentId: callerAgentId },
                    context.directive,
                    localCtx
                )) {
                    const e = ev as { type?: string; text?: string; done?: boolean; error?: string; failure?: AgentResponse['failure'] };
                    if (e.failure || e.error) {
                        return delegatedAgentResult(targetAgentId, { ...e, text: e.text || e.error || 'Specialist action blocked.' });
                    }
                    if (e.type === 'error') {
                        return delegatedAgentResult(targetAgentId, { text: e.text || 'Specialist execution failed.', error: e.text || 'SPECIALIST_EXECUTION_FAILED' });
                    }
                    if (e.text) {
                        full += e.text;
                        context.emitToken!(e.text); // progressive UI write
                    }
                    if (e.done) break;
                }
                return toolSuccess(
                    { text: full, agentId: targetAgentId },
                    `Consultation with ${targetAgentId} complete.`,
                    { transport: 'a2a-stream' }
                );
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            } catch (streamError: any) {
                if (streamError.message?.includes('Digital Handshake approval')) {
                    return toolError(streamError.message, 'A2A_HANDSHAKE_PENDING');
                }
                logger.warn(`[A2A:Consult] Streaming failed, falling back to non-streaming invoke: ${streamError.message}`);
                // fall through to invoke() path
            }
        }

        try {
            logger.info(`[A2A:Consult] ${sourceAgentId} -> ${targetAgentId}: ${task}`);

            // A2A invocation with circuit breaker
            const result = await a2aClient.invoke(
                targetAgentId,
                'agent.execute',
                { task, sharedContext, sourceAgentId: callerAgentId },
                context.directive,
                localCtx
            );

            if (result && typeof result === 'object' && typeof (result as { text?: unknown }).text === 'string') {
                return delegatedAgentResult(targetAgentId, result as AgentResponse);
            }
            return toolSuccess(result, `Consultation with ${targetAgentId} complete.`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (error: any) {
            logger.error(`[A2A:Consult] Error consulting ${targetAgentId}:`, error);

            // If it's a Digital Handshake pause, pass it through (no fallback)
            if (error.message?.includes('Digital Handshake approval')) {
                return toolError(error.message, 'A2A_HANDSHAKE_PENDING');
            }

            // Fall back to in-process runAgent for any A2A failure:
            //   - A2ATransportUnavailableError  — sidecar/HTTP transport down
            //   - "Missing or insufficient permissions" — Firestore security rule
            //     rejection inside DigitalHandshake.require() or the loopback
            //   - "RPC Error:" prefix — loopback returned a JSON-RPC error payload
            // The in-process path bypasses the encrypted loopback entirely and
            // directly delegates to the target agent's BaseAgent.run().
            const isTransportDown = error instanceof A2ATransportUnavailableError;
            const isPermissionError = typeof error.message === 'string' && (
                error.message.includes('Missing or insufficient permissions') ||
                error.message.includes('RPC Error:') ||
                error.message.includes('permission-denied') ||
                error.message.includes('PERMISSION_DENIED')
            );

            if ((isTransportDown || isPermissionError) && context.runAgent) {
                logger.warn(
                    `[A2A:Consult] A2A unavailable (${isPermissionError ? 'permission/rpc' : 'transport'}), ` +
                    `falling back to in-process delegation to ${targetAgentId}`
                );
                try {
                    const result = await context.runAgent(
                        targetAgentId,
                        task,
                        context,
                        context.traceId,
                        context.attachments
                    );
                    const outcome = delegatedAgentResult(targetAgentId, result);
                    return { ...outcome, metadata: { ...outcome.metadata, transport: 'in-process-fallback' } };
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                } catch (fallbackError: any) {
                    logger.error(`[A2A:Consult] In-process fallback failed:`, fallbackError);
                    return toolError(`Specialist consultation failed: ${fallbackError.message}`);
                }
            }

            return toolError(`Specialist consultation failed: ${error.message}`);
        }
    }
);

/**
 * seat_agent - Swarm seating tool.
 * Enables the Conductor to dynamically seat an agent at the boardroom table.
 */
export const seat_agent = wrapTool(
    'seat_agent',
    async (args: { targetAgentId: string }): Promise<ToolFunctionResult> => {
        const { targetAgentId } = args;
        const { useStore } = await importWithRetry(() => import('@/core/store'));
        const { VALID_AGENT_IDS } = await importWithRetry(() => import('@/services/agent/types'));

        if (!(VALID_AGENT_IDS as readonly string[]).includes(targetAgentId)) {
            return toolError(`Invalid agent ID "${targetAgentId}". Valid agent IDs are: ${VALID_AGENT_IDS.join(', ')}`);
        }

        try {
            useStore.getState().addActiveAgent(targetAgentId);
            logger.info(`[A2A:Swarm] Seated agent "${targetAgentId}" at the Boardroom table.`);
            return toolSuccess({ seated: true }, `Successfully seated the ${targetAgentId} agent in the Boardroom.`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (error: any) {
            logger.error(`[A2A:Swarm] Failed to seat agent "${targetAgentId}":`, error);
            return toolError(`Failed to seat agent: ${error.message}`);
        }
    }
);

/**
 * seat_all_department_heads - Canonical Boardroom roster operation.
 * Resolves the department heads internally and never invokes or fans out to them.
 */
export const seat_all_department_heads = wrapTool(
    'seat_all_department_heads',
    async (args: Record<string, never>): Promise<ToolFunctionResult> => {
        if (Object.keys(args).length > 0) {
            return toolError('seat_all_department_heads accepts no arguments or caller-supplied agent targets');
        }

        const { useStore } = await importWithRetry(() => import('@/core/store'));

        try {
            const result = useStore.getState().seatAllDepartmentHeads();
            logger.info(
                `[A2A:Swarm] Canonical department-head roster ready: ${result.seatedCount} seated, ${result.newlySeatedCount} newly seated.`
            );
            return toolSuccess(
                result,
                result.idempotent
                    ? `All ${result.seatedCount} department heads were already seated.`
                    : result.newlySeatedCount === 0
                        ? `All ${result.seatedCount} department heads were already seated; the roster was normalized.`
                        : `Seated the canonical ${result.seatedCount} department heads (${result.newlySeatedCount} newly seated).`
            );
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (error: any) {
            logger.error('[A2A:Swarm] Failed to seat the canonical department-head roster:', error);
            return toolError(`Failed to seat department heads: ${error.message}`);
        }
    }
);

/**
 * unseat_agent - Swarm unseating tool.
 * Enables the Conductor to dynamically unseat/remove an agent from the boardroom table when they are no longer needed.
 */
export const unseat_agent = wrapTool(
    'unseat_agent',
    async (args: { targetAgentId: string }): Promise<ToolFunctionResult> => {
        const { targetAgentId } = args;
        const { useStore } = await importWithRetry(() => import('@/core/store'));
        const { VALID_AGENT_IDS } = await importWithRetry(() => import('@/services/agent/types'));

        if (!(VALID_AGENT_IDS as readonly string[]).includes(targetAgentId)) {
            return toolError(`Invalid agent ID "${targetAgentId}". Valid IDs: ${VALID_AGENT_IDS.join(', ')}`);
        }

        try {
            useStore.getState().removeActiveAgent(targetAgentId);
            logger.info(`[A2A:Swarm] Unseated agent "${targetAgentId}" from the Boardroom table.`);
            return toolSuccess({ unseated: true }, `Successfully unseated the ${targetAgentId} agent from the Boardroom.`);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (error: any) {
            logger.error(`[A2A:Swarm] Failed to unseat agent "${targetAgentId}":`, error);
            return toolError(`Failed to unseat agent: ${error.message}`);
        }
    }
);

/**
 * consult_product_skill - Hermetic product playbook consultation tool.
 * Enables any agent in the A2A swarm to dynamically read another department's
 * authoritative product playbook (e.g., DSP packaging, legal clauses, tour budgeting).
 */
export const consult_product_skill = wrapTool(
    'consult_product_skill',
    async (args: { skillName: string; query?: string }, context?: AgentContext): Promise<ToolFunctionResult> => {
        const { skillName, query } = args;
        if (!skillName && !query) {
            return toolError('consult_product_skill requires a skillName or search query.');
        }

        let skill = skillName ? ProductSkillRegistry.getProductSkill(skillName) : undefined;
        if (!skill && query) {
            // The intent judgment draws on this run's execution allowance.
            const admission = context
                ? { budget: executionTokenBudget(context, 1_500_000), checkpoint: async () => {} }
                : undefined;
            skill = await ProductSkillRegistry.searchProductSkillByIntentAsync(query, admission);
        }

        if (!skill) {
            const available = ProductSkillRegistry.getAllProductSkills().map(s => s.id).join(', ');
            return toolError(`Product skill "${skillName || query}" not found. Available skills: ${available}`);
        }

        return toolSuccess(
            {
                id: skill.id,
                name: skill.name,
                description: skill.description,
                allowedTools: skill.allowedTools,
                argumentHint: skill.argumentHint,
                body: skill.body,
            },
            `Authoritative playbook for "${skill.name}" loaded successfully.`
        );
    }
);

/**
 * list_product_skills - Product skills catalog discovery tool.
 * Lists all hermetically bundled Conductor playbooks and their trigger keywords.
 */
export const list_product_skills = wrapTool(
    'list_product_skills',
    async (): Promise<ToolFunctionResult> => {
        const skills = ProductSkillRegistry.getAllProductSkills();
        return toolSuccess(
            {
                count: skills.length,
                skills: skills.map(s => ({
                    id: s.id,
                    name: s.name,
                    description: s.description,
                    userInvocable: s.userInvocable,
                    disableModelInvocation: s.disableModelInvocation,
                    triggers: s.triggerLabels,
                })),
            },
            `Discovered ${skills.length} hermetic product skills.`
        );
    }
);

