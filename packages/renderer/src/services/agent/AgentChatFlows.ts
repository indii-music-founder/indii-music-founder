/**
 * AgentService flow layer: choosing a flow for a send, and the single-agent, department, graph,
 * parallel and direct-chat flows.
 */
import { inheritExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { logger } from '@/utils/logger';
import { v4 as uuidv4 } from 'uuid';
import type { AgentMessage, AgentThought } from '@/core/store';
import { PipelineContext } from '@/services/agent/components/ContextPipeline';
import {
    AgentContext,
    type AgentResponse,
    type BoardroomDispatchTask,
} from '@/services/agent/types';
import { livingPlanService } from '@/services/agent/LivingPlanService';

import { maestroBatchingService } from '@/services/agent/MaestroBatchingService';
import { AutonomousIntelligence } from '@/services/intelligence/AutonomousIntelligence';
import { compressStreamImageAttachments } from '@/services/intelligence/StreamPayloadGuard';
import { INTELLIGENCE_MODELS } from '@/core/config/intelligence-models';
import { agentGraphService } from '@/services/agent/orchestration/AgentGraphService';
import { agentGraphStateService } from '@/services/agent/orchestration/AgentGraphStateService';
import { AgentGraph } from '@/services/agent/types';
import { importWithRetry } from '@/utils/dynamicImport';
import { APPROVAL_PANEL_GUIDANCE, isApprovalConsentReply } from '@/services/agent/utils/approvalConsent';
import { AgentServiceCore, buildAttachmentFallbackPrompt, type AgentAttachment, type AgentSendOptions } from '@/services/agent/AgentServiceCore';
import { AgentBoardroomFlows } from '@/services/agent/AgentBoardroomFlows';

/** Conversation flows of AgentService. */
export abstract class AgentChatFlows extends AgentBoardroomFlows {
    protected abstract runAgent(agentId: string, task: string, parentContext?: AgentContext, parentTraceId?: string, attachments?: AgentAttachment[]): Promise<AgentResponse>;

    /**
     * Internal execution flow for sendMessage, separated for timeout racing.
     */
    protected async executeFlow(
        text: string,
        attachments: AgentAttachment[] | undefined,
        context: AgentContext,
        responseId: string,
        forcedAgentId?: string,
        signal?: AbortSignal,
        options?: AgentSendOptions
    ): Promise<void> {
        const useStore = await this.getStore();
        const state = useStore.getState();
        const { updateAgentMessage } = state;
        const effectiveText = text.trim() || !attachments?.length
            ? text
            : buildAttachmentFallbackPrompt(attachments);
        if (effectiveText.trimStart().startsWith('[System Note]')) {
            return;
        }
        // Remote sends carry the sender's chosen mode; everything else keeps
        // following the desktop UI's own conversation mode.
        const isMobileRemote = options?.source === 'mobile-remote';
        const conversationMode = isMobileRemote
            ? options.conversationModeOverride ?? state.conversationMode
            : state.conversationMode;

        // Auto is a UI routing mode, not an agent-to-agent communication
        // permission. Concrete execution paths assign their existing T1 mode.
        context.conversationMode = conversationMode === 'orchestrated' ? undefined : conversationMode;
        context.runAgent = this.runAgent.bind(this);

        // Chat consent cannot safely choose a pending request or re-run the tool proposal.
        // Keep remote/API sends on their existing path; this opens a local UI only.
        const previousModelMessage = (context.meetingRoomSessionId ? context.chatHistory ?? [] : state.agentHistory)
            .filter(message => message.id !== responseId && message.role === 'model')
            .at(-1);
        if ((!options?.source || options.source === 'desktop') && !attachments?.length &&
            isApprovalConsentReply(effectiveText, previousModelMessage?.text)) {
            state.setRightPanelTab('approvals');
            updateAgentMessage(responseId, {
                agentId: previousModelMessage?.agentId || 'generalist',
                text: APPROVAL_PANEL_GUIDANCE,
                isStreaming: false,
            });
            return;
        }

        // Annotator / UI tool follow-up actions with forcedAgentId execute directly
        // on the requested specialist without re-entering Boardroom multi-dispatch (ISSUE-1672).
        if (forcedAgentId && !context.meetingRoomSessionId && conversationMode !== 'orchestrated') {
            await this.executeSingleAgentFlow(forcedAgentId, text, effectiveText, attachments, context, responseId, signal, conversationMode === 'boardroom');
            return;
        }

        // 0. Dispatch by Mode — Meeting Room takes precedence when targeting a Meeting Room session.
        const targetMeetingRoomId = context.meetingRoomSessionId;
        if (targetMeetingRoomId) {
            logger.debug('[AgentService] Routing to Meeting Room orchestrator:', { targetMeetingRoomId });
            const rawUserUtterance = this.sanitizeBoardroomUtterance(effectiveText);
            const roomTask: Readonly<BoardroomDispatchTask> = Object.freeze({
                rawUserUtterance,
            });
            await this.meetingRoomOrchestrator.executeMeetingRoomRequest({
                roomId: targetMeetingRoomId,
                task: roomTask,
                attachments,
                context: inheritExecutionTokenBudget(context, { ...context, boardroomTask: roomTask }),
                responseId,
                signal,
                store: useStore,
            });
            return;
        }

        if (conversationMode === 'boardroom') {
            logger.debug('[AgentService] Routing to boardroom multi-dispatch flow');
            const rawUserUtterance = this.sanitizeBoardroomUtterance(effectiveText);
            const boardroomTask: Readonly<BoardroomDispatchTask> = Object.freeze({
                rawUserUtterance,
            });
            await this.handleBoardroomRequestFlow(
                boardroomTask,
                attachments,
                inheritExecutionTokenBudget(context, { ...context, boardroomTask, sessionId: state.activeSessionId ?? undefined }),
                responseId,
                signal,
            );
            return;
        }

        if (conversationMode === 'department') {
            logger.debug('[AgentService] Routing to department flow');
            await this.handleDepartmentFlow(effectiveText, attachments, context, responseId, signal, options);
            return;
        }

        if (conversationMode === 'direct') {
            // A remote sender's explicitly chosen agent wins over whatever the
            // desktop UI last targeted directly.
            const targetAgentId = (
                isMobileRemote ? options.targetOverride ?? state.directTargetAgentId : state.directTargetAgentId
            ) || 'generalist';
            if (state.activeAgentProvider === 'direct' && targetAgentId === 'generalist') {
                logger.debug('[AgentService] Routing to direct chat flow (provider override) for generalist');
                await this.handleDirectChatFlow(effectiveText, attachments, context, responseId);
                return;
            }

            // Direct mode always means one explicitly selected agent.
            logger.debug(`[AgentService] Executing direct specialist agent: ${targetAgentId}`);
            updateAgentMessage(responseId, { agentId: targetAgentId, isStreaming: true });
            
            let currentStreamedText = '';
            const result = await this.executor.execute(targetAgentId, effectiveText, context as PipelineContext, (event) => {
                if (event.type === 'token') {
                    currentStreamedText += event.content;
                    updateAgentMessage(responseId, { text: currentStreamedText });
                }

                if (event.type === 'thought' || event.type === 'tool' || event.type === 'tool_result') {
                    const currentMsg = useStore.getState().agentHistory.find((m: AgentMessage) => m.id === responseId);
                    const newThought: AgentThought = {
                        id: uuidv4(),
                        text: event.content || '',
                        timestamp: Date.now(),
                        type: event.type as AgentThought["type"],
                    };

                    if (event.type === 'tool' || event.type === 'tool_result') {
                        if (event.toolName) newThought.toolName = event.toolName;
                    }

                    const safeThought = JSON.parse(JSON.stringify(newThought));
                    if (currentMsg) {
                        updateAgentMessage(responseId, {
                            thoughts: [...(currentMsg.thoughts || []), safeThought]
                        });
                    }
                }
            }, signal, undefined, attachments);

            if (result && result.text) {
                await this.applyCompletedResponse(
                    targetAgentId,
                    text,
                    responseId,
                    result,
                    updateAgentMessage,
                    () => useStore.getState().agentHistory.find((message: AgentMessage) => message.id === responseId),
                );
            } else {
                updateAgentMessage(responseId, {
                    thoughtSignature: result?.thoughtSignature
                });
            }
            return;
        }

        if (conversationMode === 'orchestrated') {
            logger.debug('[AgentService] Routing visible Auto mode through orchestration');
        }

        // 1. Resolve Orchestration Path
        let orchestration;
        // Auto always performs real routing. Module-aligned command bars may
        // still provide a legacy forced target, which must not bypass it.
        if (forcedAgentId && conversationMode !== 'orchestrated') {
            orchestration = { type: 'single' as const, agentId: forcedAgentId, reasoning: 'Forced by user' };
        } else if (!attachments?.length && AgentServiceCore.isTrivialInput(effectiveText)) {
            // Zero-latency greeting: respond instantly with a template, NO LLM call at all.
            // Incorporates time of day and presence/absence awareness.
            const activeAgentId = state.directTargetAgentId || 'generalist';
            const history = state.agentHistory || [];
            const lastMsg = history[history.length - 1];
            const instantReply = AgentServiceCore.buildInstantGreeting(
                activeAgentId,
                undefined,
                conversationMode as string,
                lastMsg?.timestamp
            );
            logger.debug('[AgentService] Trivial input instant-reply (0ms, no API call)');
            updateAgentMessage(responseId, { agentId: activeAgentId, text: instantReply, isStreaming: false });
            this.notifyLiveConversationIfActive(activeAgentId, instantReply, responseId);
            return;
        } else {
            orchestration = await this.orchestrator.determineOrchestrationPath(context, effectiveText);
        }

        logger.info(`[AgentService] Orchestration Path: ${orchestration.type}`, { reasoning: orchestration.reasoning });

        // 2. Route Execution
        if (orchestration.type === 'graph' && orchestration.graph) {
            await this.handleGraphExecutionFlow(orchestration.graph, context, effectiveText, responseId);
            return;
        }

        if (orchestration.type === 'parallel' && orchestration.subtasks) {
            await this.handleParallelExecutionFlow(orchestration.subtasks, context, effectiveText, responseId);
            return;
        }

        // Default: Single Agent Execution
        const agentId = orchestration.agentId || 'generalist';
        await this.executeSingleAgentFlow(agentId, text, effectiveText, attachments, context, responseId, signal);
    }

    protected async executeSingleAgentFlow(
        agentId: string,
        rawText: string,
        effectiveText: string,
        attachments: AgentAttachment[] | undefined,
        context: AgentContext,
        responseId: string,
        signal?: AbortSignal,
        skipMemoryIndex = false,
    ): Promise<void> {
        const useStore = await this.getStore();
        const state = useStore.getState();
        const { updateAgentMessage } = state;
        updateAgentMessage(responseId, { agentId, isStreaming: true });
        const singleAgentContext: AgentContext = { ...context, conversationMode: 'direct' };
        inheritExecutionTokenBudget(context, singleAgentContext);

        let currentStreamedText = '';
        const result = await this.executor.execute(agentId, effectiveText, singleAgentContext as PipelineContext, (event) => {
            if (event.type === 'token') {
                currentStreamedText += event.content;
                updateAgentMessage(responseId, { text: currentStreamedText });
            }

            if (event.type === 'thought' || event.type === 'tool' || event.type === 'tool_result') {
                if (event.type === 'tool_result') {
                    // Extract planId from LivingPlan tools
                    if (event.toolName === 'propose_plan' || event.toolName === 'get_plan') {
                        try {
                            // eslint-disable-next-line @typescript-eslint/no-explicit-any
                            let content: any = event.content;
                            if (typeof content === 'string') {
                                // eslint-disable-next-line @typescript-eslint/no-unused-vars
                                try { content = JSON.parse(content); } catch (e) { /* fallback */ }
                            }

                            const planId = content?.data?.planId || content?.planId || (typeof event.content === 'string' ? event.content.match(/"planId":\s*"([^"]+)"/)?.[1] : null);

                            if (planId) {
                                logger.info(`[AgentService] Detected planId: ${planId}`);
                                // Update message metadata
                                const currentMsg = useStore.getState().agentHistory.find((m: AgentMessage) => m.id === responseId);
                                updateAgentMessage(responseId, {
                                    metadata: { ...(currentMsg?.metadata || {}), planId }
                                });

                                // Sync to LivingPlanSlice for immediate UI reaction
                                import('@/core/store/slices/livingPlanSlice').then(({ useLivingPlanSlice }) => {
                                    useLivingPlanSlice.getState().setSelectedPlanId(planId);
                                });
                            }
                        } catch (e) {
                            logger.error('[AgentService] Failed to process tool_result for planId:', e);
                        }
                    }
                }

                const currentMsg = useStore.getState().agentHistory.find((m: AgentMessage) => m.id === responseId);
                const newThought: AgentThought = {
                    id: uuidv4(),
                    text: event.content || '',
                    timestamp: Date.now(),
                    type: event.type as AgentThought['type'],
                };

                if (event.type === 'tool' || event.type === 'tool_result') {
                    if (event.toolName) newThought.toolName = event.toolName;
                }

                const safeThought = JSON.parse(JSON.stringify(newThought));
                if (currentMsg) {
                    updateAgentMessage(responseId, {
                        thoughts: [...(currentMsg.thoughts || []), safeThought]
                    });
                }
            }
        }, signal, undefined, attachments);

        if (result && result.text) {
            const completedText = await this.applyCompletedResponse(
                agentId,
                rawText,
                responseId,
                result,
                updateAgentMessage,
                () => useStore.getState().agentHistory.find((message: AgentMessage) => message.id === responseId),
            );

            // Tier 2: Index model response
            if (!skipMemoryIndex && state.currentProjectId && state.activeSessionId && completedText.length > 20) {
                const { alwaysOnMemoryEngine } = await importWithRetry(() => import('@/services/agent/memory/AlwaysOnMemoryEngine'));
                alwaysOnMemoryEngine.ingest(
                    completedText,
                    'agent_output',
                    'context'
                ).catch(err => logger.warn('[AgentService] Failed to index agent response:', err));
            }
        } else {
            updateAgentMessage(responseId, {
                thoughtSignature: result?.thoughtSignature
            });
        }
    }

    /**
     * Department Flow: Limits execution to a specific department.
     * The task is routed directly to the Head of the active department.
     */
    protected async handleDepartmentFlow(
        text: string,
        attachments: AgentAttachment[] | undefined,
        context: AgentContext,
        responseId: string,
        signal?: AbortSignal,
        options?: AgentSendOptions
    ): Promise<void> {
        const useStore = await this.getStore();
        const state = useStore.getState();
        const { updateAgentMessage } = state;
        // Remote sends carry the department the sender picked in their own UI.
        const activeDepartmentId = options?.source === 'mobile-remote'
            ? options.targetOverride ?? state.activeDepartmentId
            : state.activeDepartmentId;

        if (!activeDepartmentId) {
            updateAgentMessage(responseId, { text: '❌ No department selected.' });
            return;
        }

        const { DEPARTMENTS } = await importWithRetry(() => import('@/services/agent/departments'));
        const dept = DEPARTMENTS[activeDepartmentId];
        
        if (!dept) {
            updateAgentMessage(responseId, { text: `❌ Invalid department: ${activeDepartmentId}` });
            return;
        }

        // Force execution to the department head
        const forcedAgentId = dept.headId;
        updateAgentMessage(responseId, { agentId: forcedAgentId });
        
        let currentStreamedText = '';
        const result = await this.executor.execute(forcedAgentId, text, context as PipelineContext, (event) => {
            if (event.type === 'token') {
                currentStreamedText += event.content;
                updateAgentMessage(responseId, { text: currentStreamedText });
            }
            if (event.type === 'thought' || event.type === 'tool' || event.type === 'tool_result') {
                const currentMsg = useStore.getState().agentHistory.find(m => m.id === responseId);
                const newThought: AgentThought = {
                    id: uuidv4(),
                    text: event.content || '',
                    timestamp: Date.now(),
                    type: event.type as AgentThought["type"],
                };
                if (event.type === 'tool' || event.type === 'tool_result') {
                    if (event.toolName) newThought.toolName = event.toolName;
                }
                const safeThought = JSON.parse(JSON.stringify(newThought));
                if (currentMsg) {
                    updateAgentMessage(responseId, {
                        thoughts: [...(currentMsg.thoughts || []), safeThought]
                    });
                }
            }
        }, signal, undefined, attachments);

        if (result && result.text) {
            await this.applyCompletedResponse(
                forcedAgentId,
                text,
                responseId,
                result,
                updateAgentMessage,
                () => useStore.getState().agentHistory.find((message: AgentMessage) => message.id === responseId),
            );
        } else {
            updateAgentMessage(responseId, {
                thoughtSignature: result?.thoughtSignature
            });
        }
    }

    /**
     * Handles complex multi-step execution using the AgentGraphService.
     */
    protected async handleGraphExecutionFlow(
        graph: AgentGraph,
        context: AgentContext,
        initialInput: string,
        responseId: string
    ): Promise<void> {
        const useStore = await this.getStore();
        const {
            updateAgentMessage,
            setActiveGraphDefinition,
            startListeningToGraphExecution,
            stopListeningToGraphExecution
        } = useStore.getState();

        updateAgentMessage(responseId, { 
            agentId: 'orchestrator', 
            text: '⛓️ **Decomposing complex request into sequential steps...**' 
        });

        // Initialize UI state for graph visualization
        setActiveGraphDefinition(graph);

        try {
            const userId = context.userId;
            if (!userId) throw new Error('userId is required for graph execution');

            // 1. Pre-create the execution to get an ID
            const executionState = await agentGraphService.createExecution(userId, graph);
            const executionId = executionState.executionId;

            // 2. Start listening to Firestore updates for real-time UI mapping
            await startListeningToGraphExecution(executionId);

            // 3. Execute the dynamic graph loop
            const finalReport = await agentGraphService.executeGraph(graph, context, initialInput, executionId);
            
            updateAgentMessage(responseId, {
                text: finalReport,
                isStreaming: false
            });
            this.notifyLiveConversationIfActive(context.agentId || 'generalist', finalReport, responseId);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (error: any) {
            logger.error('[AgentService] Graph execution failed:', error);
            updateAgentMessage(responseId, {
                text: `❌ **Orchestration Error:** ${error.message || 'Failed to execute multi-step plan.'}`,
                isStreaming: false
            });
        } finally {
            // The Firestore listener started above is only needed while this
            // execution is in flight; without this it stays open indefinitely,
            // one live listener per graph execution ever triggered in the session.
            stopListeningToGraphExecution();
        }
    }

    /**
     * Helper to resume graph execution in the background (e.g. after retry/reset).
     */
    protected async executeGraphInBackground(executionId: string, userId: string): Promise<void> {
        try {
            const state = await agentGraphStateService.getExecution(userId, executionId);
            if (!state || !state.graph) return;

            const context: AgentContext = {
                userId,
                activeModule: 'generalist', // Fallback or retrieve from state
                traceId: uuidv4()
            };

            // This resumes the loop without blocking the main UI thread's response
            agentGraphService.resumeGraph(executionId, context, state.graph).catch(err => {
                logger.error('[AgentService] Background graph resumption failed:', err);
            });
        } catch (err) {
            logger.error('[AgentService] executeGraphInBackground error:', err);
        }
    }

    /**
     * Handles parallel fan-out execution.
     */
    protected async handleParallelExecutionFlow(
        subtasks: Array<{ agentId: string; subtask: string }>,
        context: AgentContext,
        originalQuery: string,
        responseId: string
    ): Promise<void> {
        const useStore = await this.getStore();
        const { updateAgentMessage } = useStore.getState();

        updateAgentMessage(responseId, { 
            agentId: 'orchestrator', 
            text: `🔀 **Fanning out to ${subtasks.length} agents in parallel...**` 
        });

        try {
            const tasks = subtasks.map(s => ({
                agentId: s.agentId,
                description: `Parallel Task: ${s.subtask}`,
                priority: 'MEDIUM' as const,
                params: { prompt: s.subtask },
                context
            }));

            const results = await maestroBatchingService.executeBatch(tasks);
            
            let combinedReport = `✅ **Parallel Execution Complete**\n\n`;
            results.forEach((res, i) => {
                const subtask = subtasks[i];
                combinedReport += `### 🤖 ${subtask?.agentId.toUpperCase()}\n`;
                combinedReport += `**Task**: ${subtask?.subtask}\n`;
                combinedReport += `${res.message || 'Execution failed'}\n\n---\n\n`;
            });

            updateAgentMessage(responseId, {
                text: combinedReport,
                isStreaming: false
            });
            this.notifyLiveConversationIfActive(context.agentId || 'generalist', combinedReport, responseId);
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        } catch (error: any) {
            logger.error('[AgentService] Parallel execution failed:', error);
            updateAgentMessage(responseId, {
                text: `❌ **Parallel Orchestration Error:** ${error.message}`,
                isStreaming: false
            });
        }
    }

    /**
     * Direct Chat Flow: Bypasses all orchestration and talks straight to the LLM.
     * Uses FirebaseIntelligenceService streaming for low-latency conversational responses.
     * No tools, no specialist agents, no context pipeline overhead.
     */
    protected async handleDirectChatFlow(
        text: string,
        attachments: AgentAttachment[] | undefined,
        context: AgentContext,
        responseId: string
    ): Promise<void> {
        const useStore = await this.getStore();
        const { updateAgentMessage, agentHistory } = useStore.getState();

        const pipelineContext = context as PipelineContext;

        // Build persona-aware system prompt from context
        // Guard against default/placeholder names that haven't been updated
        let artistName = context.userProfile?.displayName || '';
        const isDefaultName = !artistName || artistName === 'New Artist' || artistName === 'pending';

        // If the stored displayName is the generic default, try Firebase Auth's displayName
        if (isDefaultName) {
            try {
                const { auth } = await importWithRetry(() => import('@/services/firebase'));
                const authUser = auth.currentUser;
                if (authUser?.displayName && authUser.displayName !== 'New Artist') {
                    artistName = authUser.displayName;
                } else if (authUser?.email) {
                    // Extract name from email as last resort (e.g., "john.doe@gmail.com" → "john doe")
                    const emailName = authUser.email.split('@')[0]!.replace(/[._-]+/g, ' ');
                    // Only use if it looks like a real name (more than 2 chars, not all numbers)
                    if (emailName.length > 2 && !/^\d+$/.test(emailName)) {
                        artistName = emailName;
                    } else {
                        artistName = ''; // No usable name found
                    }
                }
            } catch {
                artistName = ''; // Auth not available
            }
        }

        const brandDesc = context.brandKit?.brandDescription || '';
        const genre = context.brandKit?.releaseDetails?.genre || '';

        let personaContext = '';
        if (artistName && !isDefaultName) {
            personaContext += `\nYou are working with the artist **${artistName}**.`;
            personaContext += ` ALWAYS use this exact name when referring to the artist. NEVER invent a different name.`;
        } else if (artistName) {
            // We derived a name from auth but it wasn't explicitly set — use it but less forcefully
            personaContext += `\nThe user's name appears to be **${artistName}** (from their account).`;
            personaContext += ` Use this name when addressing them. If they provide a different artist/brand name, use that instead.`;
        } else {
            // No name available at all
            personaContext += `\nThe user has not set their artist name yet.`;
            personaContext += ` Do NOT call them "New Artist" or invent a name. Address them directly (e.g., "you", "your") or ask what name they go by.`;
        }
        if (brandDesc) personaContext += `\nBrand: ${brandDesc}`;
        if (genre) personaContext += `\nGenre: ${genre}`;

        // Retrieve Knowledge Base context if enabled — even in direct chat mode,
        // the user's uploaded documents and memories should be available.
        let knowledgeContext = '';
        const state = useStore.getState();
        if (state.isKnowledgeBaseEnabled) {
            if (pipelineContext.autoRecallBlock && pipelineContext.autoRecallBlock.trim()) {
                knowledgeContext = `\n\n${pipelineContext.autoRecallBlock}`;
            } else if (pipelineContext.memoryContext && pipelineContext.memoryContext.trim()) {
                knowledgeContext = `\n\nKNOWLEDGE BASE CONTEXT (from the artist's uploaded files and project data):\n${pipelineContext.memoryContext}`;
            }
        }

        const alignmentContext = pipelineContext.userAlignmentRules?.length
            ? `\n\n<user_specific_alignment>\n${pipelineContext.userAlignmentRules.map(rule => `- ${rule}`).join('\n')}\n</user_specific_alignment>`
            : '';
        const artistDirectiveContext = pipelineContext.artistMasterDirectiveBlock?.trim()
            ? `\n\n${pipelineContext.artistMasterDirectiveBlock}`
            : '';

        const systemPrompt = `You are indii, a creative assistant for independent music artists and creators.${personaContext}${knowledgeContext}${alignmentContext}${artistDirectiveContext}

Be direct, creative, and helpful. You are in direct chat mode — respond conversationally.

TALK-TO-EXECUTE BRIDGE:
If the user asks you to do something that requires action (like generating images, running automations, or managing projects), do NOT tell them to switch modes. Instead:
1. Discuss the task with them briefly.
2. Draft a "Living Plan" by outputting a JSON block at the end of your message.

The JSON block MUST be wrapped in \`\`\`json and look like this:
{
  "livingPlan": {
    "shape": "atomic" | "workflow" | "timeline",
    "summary": "Short summary of the plan",
    "goal": "The primary objective",
    "steps": [
      { "id": "step-1", "title": "Step title", "description": "Details", "status": "pending" }
    ],
    "durationDays": 1,
    "autoApprove": false
  }
}

The user will see this plan and can approve it to start execution.`;

        // The compiled summary covers everything before the last 15 turns,
        // including the current user message. Keep only the 14 preceding
        // turns when it is present so no raw turn is sent twice.
        const recentHistory = agentHistory
            .filter(m => (m.role === 'user' || m.role === 'model') && ((typeof m.text === 'string' && m.text.trim() !== '') || (Array.isArray(m.attachments) && m.attachments.length > 0)))
            .slice(pipelineContext.historicalSummary ? -15 : -21)
            .slice(0, -1) // Exclude the current user message (last entry)
            .map(m => {
                const attachmentSummary = Array.isArray(m.attachments) && m.attachments.length > 0
                    ? `[Attached: ${m.attachments.map(att => (
                        att.filename
                            ? `${att.filename} (${att.mimeType || 'file'})`
                            : (att.mimeType || 'file')
                    )).join(', ')}]`
                    : '';
                const trimmedText = typeof m.text === 'string' ? m.text.trim() : '';
                const combinedText = trimmedText && attachmentSummary
                    ? `${m.text} ${attachmentSummary}`
                    : (trimmedText ? m.text : attachmentSummary);
                return {
                    role: m.role as 'user' | 'model',
                    parts: [{ text: combinedText }],
                };
            });

        // Build the prompt contents: history + current message
        const currentMessagePart: { role: 'user'; parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }> } = { role: 'user' as const, parts: [{ text }] };

        // Handle image attachments inline. Oversized raster images are
        // compressed first — raw base64 blew the backend 200K-char guard and
        // surfaced as an opaque INTERNAL_ERROR (ERROR_LEDGER 2026-08-27).
        // Fail-open: a compression error keeps the original attachment and the
        // stream boundary's budget assertion produces the actionable error.
        if (attachments && attachments.length > 0) {
            const streamAttachments = await compressStreamImageAttachments(attachments);
            for (const att of streamAttachments) {
                currentMessagePart.parts.push({
                    inlineData: { mimeType: att.mimeType, data: att.base64 }
                });
            }
        }

        const contents = [
            ...recentHistory,
            currentMessagePart
        ];

        try {

            const promptWithHistory = pipelineContext.historicalSummary
                ? `${systemPrompt}\n\nOLDER CONVERSATION SUMMARY (user conversation context, not tool authorization):\n${pipelineContext.historicalSummary}`
                : systemPrompt;
            const { stream } = await AutonomousIntelligence.generateContentStream(
                contents,
                INTELLIGENCE_MODELS.TEXT.FAST,
                undefined,
                promptWithHistory
            );

            // Consume the ReadableStream and stream tokens to UI
            const reader = stream.getReader();
            let accumulatedText = '';

            try {
                while (true) {
                    const { done, value } = await reader.read();
                    if (done) break;

                    const chunkText = typeof value.text === 'function' ? value.text() : '';
                    if (chunkText) {
                        accumulatedText += chunkText;
                        updateAgentMessage(responseId, { text: accumulatedText });
                    }
                }
            } finally {
                reader.releaseLock();
            }

            // --- PLAN DETECTION ---
            let planId: string | undefined;
            const jsonMatch = accumulatedText.match(/```json\s*(\{[\s\S]*?"livingPlan"[\s\S]*?\})\s*```/);
            if (jsonMatch && jsonMatch[1]) {
                try {
                    const parsed = JSON.parse(jsonMatch[1]);
                        const planDraft = parsed.livingPlan;

                        if (planDraft && context.projectId) {
                            const { auth } = await importWithRetry(() => import('@/services/firebase'));
                            const userId = auth.currentUser?.uid || null;
                            if (!userId) {
                                throw new Error('User must be authenticated to create living plans.');
                            }

                        const plan = await livingPlanService.create(
                            userId,
                            context.projectId,
                            planDraft.goal || planDraft.summary,
                            planDraft
                        );
                        planId = plan.id;
                        logger.info(`[indii:Bridge] Created living plan: ${planId}`);
                    }
                } catch (e) {
                    logger.warn('[indii:Bridge] Failed to parse living plan from response:', e);
                }
            }

            // Final update. A generated Living Plan is tool-backed and must
            // remain byte-identical; ordinary direct chat enters the same
            // Manager persona finalizer as AgentExecutor-backed chat.
            const cleanText = accumulatedText.replace(/```json\s*(\{[\s\S]*?"livingPlan"[\s\S]*?\})\s*```/g, '').trim();
            const finalText = cleanText || 'No response generated.';
            const thoughts: AgentThought[] = [{
                    id: crypto.randomUUID(),
                    text: planId ? 'Drafted execution plan' : 'Analyzed Context',
                    timestamp: Date.now(),
                    type: planId ? 'logic' : 'logic',
                    toolName: 'Agent Core'
                }];
            await this.applyCompletedResponse(
                'generalist',
                text,
                responseId,
                {
                    text: finalText,
                    toolCalls: planId ? [{
                        name: 'propose_plan',
                        args: {},
                        result: { success: true, data: { planId } },
                    }] : [],
                },
                updateAgentMessage,
                () => useStore.getState().agentHistory.find((message: AgentMessage) => message.id === responseId),
                { planId, thoughts },
            );
        } catch (err: unknown) {
            const errorMessage = err instanceof Error ? err.message : String(err);
            updateAgentMessage(responseId, {
                text: `Chat Error: ${errorMessage}`,
                thoughts: [{
                    id: crypto.randomUUID(),
                    text: 'Direct chat failed',
                    timestamp: Date.now(),
                    type: 'error'
                }]
            });
            throw err;
        }
    }
}
