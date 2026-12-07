/**
 * The tools every agent has built in: project lookup, local asset folders, notes, error
 * reports, delegation and expert consultation, shared notes, specialist consultation,
 * scheduling, event subscriptions, notifications and speech. BaseAgent merges these with
 * the agent's own functions.
 */
import { delegatedAgentResult } from '@/services/agent/executionFailure';
import { logger } from '@/utils/logger';
import {
    AgentContext,
    VALID_AGENT_IDS,
    AnyToolFunction,
    DelegateTaskArgs,
    ConsultExpertsArgs,
    ShareNoteArgs,
    ExpertConsultation,
    validateHubAndSpoke
} from '@/services/agent/types';
import { inheritExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { DelegationLoopDetector } from '@/services/agent/LoopDetector';
import { ToolExecutionContext } from '@/services/agent/ToolExecutionContext';
import { toolError } from '@/services/agent/utils/ToolUtils';
import { agentIdentityService, type AgentIdentityCard } from '@/services/agent/governance/AgentIdentity';
import { validateAgentCommunication } from '@/services/agent/governance/AgentCommunicationPolicy';
import { agentNoteService } from '@/services/agent/AgentNoteService';

import { importWithRetry } from '@/utils/dynamicImport';

/** What the built-in tools read from the agent that owns them. */
export interface BuiltInToolHost {
    readonly id: string;
    readonly name: string;
    readonly identityCard: AgentIdentityCard | null;
}

/** Build the built-in tool functions for one agent. */
export function createBuiltInAgentFunctions(host: BuiltInToolHost): Record<string, AnyToolFunction> {
    const functions: Record<string, AnyToolFunction> = {
        // Phase 3.5: Migrated to use execution context for isolated state access
        get_project_details: async ({ projectId }, _context, toolContext?: ToolExecutionContext) => {
            // Use execution context if available, fallback to direct store access for backwards compatibility
            const projects = toolContext ? toolContext.get('projects') : (await importWithRetry(() => import('@/core/store'))).useStore.getState().projects;
            const project = (projects as Array<{ id: string }>)?.find(p => p.id === projectId);
            if (!project) return { success: false, error: 'Project not found' };
            return { success: true, data: project };
        },
        approve_local_asset_folder: async () => {
            try {
                const { desktopFileIndexService } = await importWithRetry(() => import('@/services/agent/DesktopFileIndexService'));
                const folder = await desktopFileIndexService.approveFolder();
                if (!folder) return { success: false, message: 'No folder was approved. Ask the creator to select a folder in the Studio dialog.' };
                return { success: true, data: { folderId: folder.id, label: folder.label }, message: `Approved ${folder.label} for local asset discovery.` };
            } catch (error: unknown) {
                return toolError(error instanceof Error ? error.message : 'Could not approve a local asset folder.', 'LOCAL_ASSET_FOLDER_UNAVAILABLE');
            }
        },
        browse_local_files: async (args: Record<string, unknown>) => {
            const query = typeof args.query === 'string' ? args.query.trim() : '';
            const extensions = Array.isArray(args.extensions)
                ? args.extensions.filter((value): value is string => typeof value === 'string').slice(0, 20)
                : undefined;
            if (!query) return toolError('Provide words to search in previously approved folder names.', 'INVALID_LOCAL_ASSET_QUERY');
            try {
                const { desktopFileIndexService } = await importWithRetry(() => import('@/services/agent/DesktopFileIndexService'));
                const assets = await desktopFileIndexService.search(query, extensions);
                return {
                    success: true,
                    data: { assets },
                    message: assets.length ? `Found ${assets.length} approved local asset${assets.length === 1 ? '' : 's'}.` : 'No matching files in the creator-approved folders. Ask the creator to approve a folder or try different terms.'
                };
            } catch (error: unknown) {
                return toolError(error instanceof Error ? error.message : 'Could not search local assets.', 'LOCAL_ASSET_SEARCH_UNAVAILABLE');
            }
        },
        // Notes module access (declared in SUPERPOWER_TOOLS so every agent
        // — including remote-driven conversations — can persist to and
        // read back the creator's notes).
        save_note: async (args: Record<string, unknown>) => {
            const { NotesTools } = await importWithRetry(() => import('@/services/agent/tools/NotesTools'));
            return await NotesTools.save_note({
                title: typeof args.title === 'string' ? args.title : undefined,
                content: typeof args.content === 'string' ? args.content : '',
            });
        },
        save_media_note: async (args: Record<string, unknown>) => {
            const { NotesTools } = await importWithRetry(() => import('@/services/agent/tools/NotesTools'));
            return await NotesTools.save_media_note({
                url: typeof args.url === 'string' ? args.url : '',
                noteId: typeof args.noteId === 'string' ? args.noteId : undefined,
                description: typeof args.description === 'string' ? args.description : undefined,
            });
        },
        list_notes: async (args: Record<string, unknown>) => {
            const { NotesTools } = await importWithRetry(() => import('@/services/agent/tools/NotesTools'));
            return await NotesTools.list_notes({
                query: typeof args.query === 'string' ? args.query : undefined,
                limit: typeof args.limit === 'number' ? args.limit : undefined,
            });
        },
        // Subscriber-facing error reports (ISSUE-1446): raw diagnostics are
        // founder-only in chat, but every user can file a report with a
        // short reference ID. Detail stays in the report document.
        report_error: async (args: Record<string, unknown>) => {
            const { ErrorReportTools } = await importWithRetry(() => import('@/services/agent/tools/ErrorReportTools'));
            return await ErrorReportTools.report_error({
                agentId: host.id,
                summary: typeof args.summary === 'string' ? args.summary : '',
                detail: typeof args.detail === 'string' ? args.detail : undefined,
                surface: typeof args.surface === 'string' ? args.surface : undefined,
            });
        },
        // Phase 3.5: Updated signature to accept toolContext (not used, but consistent)
        delegate_task: async ({ targetAgentId, task }: DelegateTaskArgs, context, _toolContext?: ToolExecutionContext) => {
            // Phase 2: Check for delegation loops
            const swarmId = context?.swarmId || context?.traceId || 'unknown';
            const delegationCheck = DelegationLoopDetector.recordDelegation(swarmId, targetAgentId);
            if (delegationCheck.isLoop) {
                logger.warn(`[BaseAgent] Delegation loop detected in swarm ${swarmId} -> ${targetAgentId}. Pattern: ${delegationCheck.pattern}`);
                return toolError(
                    `Cannot delegate: ${delegationCheck.reason}. Chain: ${delegationCheck.pattern}`,
                    'DELEGATION_LOOP'
                );
            }

            // Conversation Mode scope enforcement (Phase 1: hierarchical agent system).
            // Three modes — direct (no delegation), department (intra-dept only),
            // boardroom (heads only, must be seated). See docs/plans/hierarchical-agents.
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ctxRecord = context as Record<string, any>;
            const mode = ctxRecord?.conversationMode as ('direct' | 'department' | 'boardroom' | undefined);

            const communication = validateAgentCommunication({
                sourceAgentId: host.id,
                targetAgentId,
                kind: 'task',
                mode,
                seatedAgents: ctxRecord?.seatedAgents,
            });
            if (!communication.allowed) {
                if (mode === 'direct' || mode === 'department') {
                    const { events } = await importWithRetry(() => import('@/core/events'));
                    events.emit('SYSTEM_ALERT', {
                        level: 'error',
                        message: mode === 'direct'
                            ? `Scope Violation: Cannot delegate to ${targetAgentId} in Direct Mode.`
                            : `Scope Violation: Cannot delegate to ${targetAgentId} across departments.`,
                    });
                }
                return toolError(communication.reason || 'This task route is not permitted.', communication.code || 'COMMUNICATION_BLOCKED');
            }

            // GEAP: Record delegation provenance for audit trail
            if (host.identityCard) {
                agentIdentityService.recordDelegation(
                    host.identityCard,
                    'delegate_task',
                    targetAgentId,
                    context?.traceId
                );
            }

            try {
                if (!context?.runAgent) {
                    return toolError('Agent system runner not available in context', 'INTERNAL_ERROR');
                }

                const result = await context.runAgent(targetAgentId, task, context, context?.traceId, context?.attachments);
                return delegatedAgentResult(targetAgentId, result);
            } catch (err: unknown) {
                const message = err instanceof Error ? err.message : String(err);
                return toolError(`Delegation failed: ${message}`, 'EXECUTION_ERROR');
            }
        },
        // Phase 3.5: Updated signature to accept toolContext (not used, but consistent)
        consult_experts: async ({ consultations }: ConsultExpertsArgs, context, _toolContext?: ToolExecutionContext) => {
            if (!Array.isArray(consultations)) {
                return toolError('Consultations must be an array', 'INVALID_ARGS');
            }

            // GEAP: Record consultation provenance for audit trail
            if (host.identityCard) {
                const targetIds = consultations.map(c => c.targetAgentId).join(',');
                agentIdentityService.recordDelegation(
                    host.identityCard,
                    'consult_experts',
                    targetIds,
                    context?.traceId
                );
            }

            // Conversation Mode scope enforcement (Phase 1: hierarchical agent system).
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const ctxRecord = context as Record<string, any>;
            const mode = ctxRecord?.conversationMode as ('direct' | 'department' | 'boardroom' | undefined);

            for (const consultation of consultations) {
                const communication = validateAgentCommunication({
                    sourceAgentId: host.id,
                    targetAgentId: consultation.targetAgentId,
                    kind: 'task',
                    mode,
                    seatedAgents: ctxRecord?.seatedAgents,
                });
                if (!communication.allowed) {
                    if (mode === 'direct' || mode === 'department') {
                        const { events } = await importWithRetry(() => import('@/core/events'));
                        events.emit('SYSTEM_ALERT', {
                            level: 'error',
                            message: mode === 'direct'
                                ? 'Scope Violation: Cannot consult experts in Direct Mode.'
                                : `Scope Violation: Cannot consult ${consultation.targetAgentId} across departments.`,
                        });
                    }
                    return toolError(communication.reason || 'This consultation route is not permitted.', communication.code || 'COMMUNICATION_BLOCKED');
                }
            }

            try {
                const results = await Promise.all(
                    consultations.map(async (c: ExpertConsultation) => {
                        if (!VALID_AGENT_IDS.includes(c.targetAgentId)) {
                            return { agentId: c.targetAgentId, error: `Invalid agent ID: ${c.targetAgentId}` };
                        }

                        // Phase 4: Enforce hub-and-spoke architecture
                        const hubSpokeError = validateHubAndSpoke(host.id, c.targetAgentId);
                        if (hubSpokeError) {
                            logger.warn(`[BaseAgent] Hub-and-spoke violation in consult_experts: ${host.id} -> ${c.targetAgentId}`);
                            return { agentId: c.targetAgentId, error: hubSpokeError };
                        }

                        if (!context?.runAgent) {
                            return { agentId: c.targetAgentId, error: 'Agent system runner not available in context' };
                        }

                        const res = await context.runAgent(c.targetAgentId, c.task, context, context?.traceId, context?.attachments);
                        return { agentId: c.targetAgentId, response: res };
                    })
                );

                return {
                    success: true,
                    data: { results },
                    message: `Consulted ${consultations.length} experts`
                };
            } catch (err: unknown) {
                const message = err instanceof Error ? err.message : String(err);
                return toolError(`Consultation failed: ${message}`, 'EXECUTION_ERROR');
            }
        },
        share_note: async ({ targetAgentId, content }: ShareNoteArgs, context) => {
            const ctxRecord = context as Record<string, any>;
            const communication = validateAgentCommunication({
                sourceAgentId: host.id,
                targetAgentId,
                kind: 'note',
                mode: ctxRecord?.conversationMode,
                seatedAgents: ctxRecord?.seatedAgents,
            });
            if (!communication.allowed) {
                return toolError(communication.reason || 'This note route is not permitted.', communication.code || 'COMMUNICATION_BLOCKED');
            }
            const trimmed = content?.trim();
            if (!trimmed || trimmed.length > 4000) {
                return toolError('A note must contain 1–4000 characters of factual context.', 'INVALID_NOTE');
            }
            try {
                const id = await agentNoteService.share({
                    fromAgentId: host.id,
                    toAgentId: targetAgentId,
                    content: trimmed,
                    sessionId: ctxRecord?.sessionId,
                    projectId: context?.projectId,
                });
                return { success: true, data: { noteId: id }, message: `Shared information with ${targetAgentId}` };
            } catch (err: unknown) {
                return toolError(`Could not share note: ${err instanceof Error ? err.message : String(err)}`, 'NOTE_DELIVERY_FAILED');
            }
        },
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        consult_specialist: async (args: Record<string, unknown>, context, toolContext?: ToolExecutionContext) => {
            // Delegate to the shared SwarmTools implementation
            const { consult_specialist: swarmToolImpl } = await importWithRetry(() => import('@/services/agent/tools/SwarmTools'));
            const task = typeof args.task === 'string' ? args.task : '';
            const specialistContext = { ...context, agentIdentity: host.identityCard || undefined };
            inheritExecutionTokenBudget(context, specialistContext);
            return swarmToolImpl({ ...args, task }, specialistContext);
        },
        // Phase 3.5: Updated signature to accept toolContext (not used, but consistent)
        schedule_task: async (args: Record<string, unknown>, _context?: AgentContext, _toolContext?: ToolExecutionContext) => {
            const { targetAgentId, task, delayMinutes } = args as { targetAgentId: string; task: string; delayMinutes: number };
            const { proactiveService } = await importWithRetry(() => import('@/services/agent/ProactiveService'));
            const executeAt = Date.now() + (delayMinutes * 60000);
            const taskId = await proactiveService.scheduleTask(targetAgentId, task, executeAt);
            return {
                success: true,
                data: { taskId },
                message: `Task scheduled for ${new Date(executeAt).toLocaleString('en-US')}`
            };
        },
        // Phase 3.5: Updated signature to accept toolContext (not used, but consistent)
        subscribe_to_event: async (args: Record<string, unknown>, _context?: AgentContext, _toolContext?: ToolExecutionContext) => {
            const { eventType, task } = args as { eventType: string; task: string };
            const { proactiveService } = await importWithRetry(() => import('@/services/agent/ProactiveService'));
            // Cast to EventType — runtime validation happens inside proactiveService.subscribeToEvent
            const taskId = await proactiveService.subscribeToEvent(host.id, eventType as import('@/core/events').EventType, task);
            return {
                success: true,
                data: { taskId },
                message: `Agent ${host.name} subscribed to ${eventType}`
            };
        },
        // Phase 3.5: Updated signature to accept toolContext (not used, but consistent)
        send_notification: async (args: Record<string, unknown>, _context?: AgentContext, _toolContext?: ToolExecutionContext) => {
            const { type, message } = args as { type: 'info' | 'success' | 'warning' | 'error'; message: string };
            const { events } = await importWithRetry(() => import('@/core/events'));
            events.emit('SYSTEM_ALERT', { level: type, message });
            return {
                success: true,
                message: 'Notification sent'
            };
        },
        speak: async (args: Record<string, unknown>, _context?: AgentContext, _toolContext?: ToolExecutionContext) => {
            const { text, voice } = args as { text: string; voice?: string };
            const { AutonomousIntelligence } = await importWithRetry(() => import('@/services/intelligence/AutonomousIntelligence'));
            const { audioService } = await importWithRetry(() => import('@/services/audio/AudioService'));
            const { resolveAgentVoice, isGeminiTTSVoice } = await importWithRetry(() => import('@/services/agent/AgentVoiceRegistry'));

            const selectedVoice = isGeminiTTSVoice(voice) ? voice : resolveAgentVoice(host.id);

            try {
                const response = await AutonomousIntelligence.generateSpeech(text, selectedVoice);
                await audioService.playUrl(response.audio.playbackUrl, response.audio.mimeType);

                // Persist generated audio to library if backend provided it
                if ('persistedAsset' in response && response.persistedAsset) {
                    const { useStore } = await importWithRetry(() => import('@/core/store'));
                    const store = useStore.getState();
                    const asset = {
                        id: response.persistedAsset.id,
                        userId: '',
                        type: 'tts' as const,
                        prompt: text,
                        mimeType: response.audio.mimeType,
                        estimatedDuration: 0,
                        generatedAt: new Date().toISOString(),
                        storageUrl: response.persistedAsset.storageUrl,
                    };
                    await store.persistGeneratedAsset(asset);
                }

                return {
                    success: true,
                    message: 'Speech generated and played'
                };
            } catch (err: unknown) {
                const message = err instanceof Error ? err.message : String(err);
                logger.error('[indii:BaseAgent] Speak failure:', err);
                return {
                    success: false,
                    message: `Failed to speak: ${message}`
                };
            }
        },
    };
    return functions;
}
