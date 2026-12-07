/**
 * AgentService: the public entry point for agent runs (send, run, delegate, graph retries, plan
 * resume, tool dispatch). The flows live in AgentChatFlows, AgentBoardroomFlows and AgentServiceCore.
 */
import { delegatedAgentText } from '@/services/agent/executionFailure';
import { resolveActiveMeetingRoomId } from '@/core/store/slices/meetingRoomContext';
import { executionTokenBudget, inheritExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import type { SemanticCallAdmission } from '@/services/agent/governance/SemanticCallBudget';

/** Admission for judgments made while a turn's context is still being built. */
function preTurnAdmission(turnBudget: object): SemanticCallAdmission {
    return { budget: executionTokenBudget(turnBudget, 1_500_000), checkpoint: async () => {} };
}
import { runWithAgentDeadline } from '@/services/agent/governance/AgentRunDeadline';
import { logger } from '@/utils/logger';
import { v4 as uuidv4 } from 'uuid';
import type { AgentMessage, AgentThought } from '@/core/store';
import { auth } from '@/services/firebase';
import { PipelineContext } from '@/services/agent/components/ContextPipeline';
import {
    AgentContext,
    type AgentResponse,
} from '@/services/agent/types';
import { agentRegistry } from '@/services/agent/registry';
import { livingPlanService } from '@/services/agent/LivingPlanService';

// Workflow coordinator removed for indii Conductor standard routing
import { maestroBatchingService } from '@/services/agent/MaestroBatchingService';
import { agentGraphService } from '@/services/agent/orchestration/AgentGraphService';
import { agentGraphStateService } from '@/services/agent/orchestration/AgentGraphStateService';
import { AgentGraph } from '@/services/agent/types';
import { moduleImportCache } from '@/services/agent/ModuleImportCache';
import { importWithRetry } from '@/utils/dynamicImport';
import {
    finalizePersonaAgentResponse,
    type PersonaAgentResponseFinalizer,
} from '@/services/persona/PersonaAgentResponseService';
import { appendRunMessage, indexRunMessage } from '@/services/agent/runSessionMessages';
import { isUserCancellation, errorText, USER_STOPPED_TEXT } from '@/services/agent/flowFailure';
import { BOARDROOM_STILL_RUNNING_TEXT, canReplaceOnBoardroomTimeout } from '@/services/agent/boardroomRunTimeout';
import { buildAttachmentFallbackPrompt, type AgentAttachment, type AgentSendOptions } from '@/services/agent/AgentServiceCore';
import { AgentChatFlows } from '@/services/agent/AgentChatFlows';

export { resolveRemoteConversationMode } from '@/services/agent/AgentServiceCore';
export type { AgentAttachment, AgentSendOptions } from '@/services/agent/AgentServiceCore';

/**
 * AgentService is the primary entry point for agent-related operations.
 * It manages the lifecycle of user messages, context resolution, orchestration, and execution.
 */
export class AgentService extends AgentChatFlows {
    constructor(
        personaResponseFinalizer: PersonaAgentResponseFinalizer = finalizePersonaAgentResponse,
    ) {
        super(personaResponseFinalizer);

        // Break circular dependencies by injecting runner into batcher and orchestration
        const runner = this.runAgent.bind(this);
        if (maestroBatchingService && typeof maestroBatchingService.setRunner === 'function') {
            maestroBatchingService.setRunner(runner);
        }

        // Pre-warm agents in the background (non-blocking)
        if (typeof process !== 'undefined' && process.env && (process.env.VITEST || process.env.NODE_ENV === 'test')) {
            logger.debug('[AgentService] Skipping warmup in test environment');
        } else {
            this.warmup();
        }
    }

    clearAccountBoundary(): void {
        this.isProcessing = false;
        // A queued message belongs to the previous account's session — it must
        // never be dispatched after a boundary switch.
        this.pendingSends = [];
    }

    /**
     * Pre-warm critical agents. Call this on app startup for better first-message latency.
     */
    async warmup(): Promise<void> {
        if (this.isWarmedUp) return;

        try {
            await agentRegistry.warmup();
            this.isWarmedUp = true;
        } catch (e: unknown) {
            logger.warn('[indii:Service] Warmup failed, will retry on first message:', e);
        }
    }

    /**
     * Sends a message to the agent system, handling context resolution and orchestration.
     * @param text The user's input text.
     * @param attachments Optional file attachments (images/PDFs).
     * @param forcedAgentId Optional specific agent to use, bypassing orchestration.
     */
    async sendMessage(
        text: string,
        attachments?: AgentAttachment[],
        forcedAgentId?: string,
        options?: AgentSendOptions
    ): Promise<'queued' | void> {
        // Synthetic [System Note] telemetry markers must never trigger a paid LLM turn (ISSUE-1672).
        if (text.trimStart().startsWith('[System Note]')) {
            return;
        }
        if (this.isProcessing) {
            // A previous run may legitimately still be finishing in the
            // background after its timeout. Keep the message instead of
            // dropping it; it is dispatched when that run settles.
            if (this.pendingSends.length >= AgentService.MAX_PENDING_SENDS) {
                logger.warn('[AgentService] Pending-send queue full — rejecting newest message');
                throw new Error('Agent queue is full. Wait for the current task to finish.');
            }
            logger.warn('[AgentService] sendMessage queued: previous run still processing');
            this.pendingSends.push({ text, attachments, forcedAgentId, options });
            return 'queued';
        }
        this.isProcessing = true;

        let useStoreInstance: typeof import('@/core/store').useStore | null = null;
        let executionSignal: AbortSignal | undefined;
        // Declared at method scope so the outer finally can defer cleanup to
        // the flow's settlement (the flow can outlive the timeout race).
        let flowSettled = false;
        let flowPromise: Promise<void> | undefined;
        try {
            try {
                useStoreInstance = await this.getStore();
                const state = useStoreInstance.getState();
                if (typeof state.startAgentExecution === 'function') {
                    executionSignal = state.startAgentExecution();
                } else if (typeof state.setAgentProcessing === 'function') {
                    state.setAgentProcessing(true);
                }
            } catch (_) {
                // Silently ignore store loading issues here
            }

            // Ensure agents are warmed up before processing (non-blocking if already done)
            if (!this.isWarmedUp) {
                await this.warmup();
            }

            const activeUserId = auth.currentUser?.uid || null;
            if (!activeUserId) {
                this.addSystemMessage('Agent requests require an authenticated user.');
                return;
            }

            // PII Redaction for Agent/LLM Input AND Storage
            // We redact BEFORE storage to prevent PII from leaking into the Context Pipeline via chat history.
            const redactedText = this.redactPII(text);
            const effectivePrompt = redactedText.trim() || !attachments?.length
                ? redactedText
                : buildAttachmentFallbackPrompt(attachments);
            const originalBrief = options?.originalBrief || effectivePrompt;
            if (redactedText !== text) {
                logger.debug("[SECURITY] PII Detected and Redacted from Agent Input");
            }

            // Detect generation requests for longer timeout AND caching exclusion
            const isGenerationRequest = /\b(generate|create|make|build)\b.*\b(image|video|asset|art|visual)\b/i.test(text);

            // Add User Message (Redacted)
            const userMsg: AgentMessage = {
                id: uuidv4(),
                role: 'user',
                text: redactedText,
                timestamp: Date.now(),
                attachments,
                source: options?.source || 'desktop',
            };

            const store = useStoreInstance || await this.getStore();
            const state = store.getState();
            const requestedMode = options?.source === 'mobile-remote'
                ? options.conversationModeOverride ?? state.conversationMode : state.conversationMode;
            const requestedRoomId = options?.meetingRoomSessionId
                ?? resolveActiveMeetingRoomId({ ...state, conversationMode: requestedMode });
            const room = requestedRoomId ? state.sessions?.[requestedRoomId] : undefined;
            const meetingRoom = room?.namespace === 'meeting-room' ? room : undefined;
            if (requestedRoomId && (!meetingRoom || meetingRoom.isArchived)) {
                throw new Error('Meeting Room is no longer available.');
            }
            if (meetingRoom) userMsg.source = options?.source || 'meeting-room';
            const isBoardroomMode = !meetingRoom && requestedMode === 'boardroom';

            // The session this run started in. Everything the run appends —
            // user message, model message, streaming updates — must stay in
            // THIS conversation even if the user switches sessions mid-run.
            // (Updates are pinned by the slice's message→session registry;
            // the appends here must target the same session explicitly,
            // because the model message is appended after an await during
            // which the active session can change.)
            const activeSession = state.activeSessionId ? state.sessions?.[state.activeSessionId] : undefined;
            const safeDirectSessionId = activeSession?.namespace === 'meeting-room'
                ? null
                : (state.activeSessionId ?? null);
            const runSessionId = meetingRoom?.id ?? safeDirectSessionId;

            appendRunMessage(store, userMsg, runSessionId);

            if (runSessionId && (meetingRoom || state.currentProjectId) && redactedText.length > 10) {
                indexRunMessage(redactedText, meetingRoom);
            }

            // Every turn resolves current context and executes its selected route.
            // Repeated text can refer to changed assets, approvals, or external state.

            // 2. Workflow Coordination (The Brain)
            const responseId = uuidv4();
            const msgPayload: AgentMessage = {
                id: responseId,
                role: 'model',
                text: '',
                timestamp: Date.now(),
                isStreaming: true,
                thoughts: [],
                agentId: 'generalist' // Default initially
            };

            appendRunMessage(store, msgPayload, runSessionId);

            // Preparation has its own deadline and Stop fence before execution is admitted.
            let context: PipelineContext;
            // The turn's token budget exists before its context: pre-turn judgments
            // draw on it, and the built context is then bound to the same budget.
            const turnBudget = {};
            try {
                context = await this.contextPipeline.buildContext(executionSignal, meetingRoom?.id ?? null, preTurnAdmission(turnBudget));
                inheritExecutionTokenBudget(turnBudget, context);
                executionSignal?.throwIfAborted();
            } catch (error) {
                store.getState().updateAgentMessage(responseId, {
                    text: isUserCancellation(error, executionSignal)
                        ? USER_STOPPED_TEXT
                        : `❌ **Error:** ${errorText(error) || 'Context preparation failed.'}`,
                    isStreaming: false,
                });
                return;
            }

            if (context.historyWarning) {
                appendRunMessage(store, {
                    id: uuidv4(), role: 'system', text: context.historyWarning, timestamp: Date.now(),
                }, runSessionId);
            }

            // Create a timeout controller
            const timeoutMs = isGenerationRequest ? 600000 : 300000; // 10 min for generation, 5 min otherwise

            // Track gallery state before execution for timeout grace check
            const galleryCountBefore = store.getState().generatedHistory?.length || 0;

            let timeoutHandle: ReturnType<typeof setTimeout>;
            const timeoutPromise = new Promise((_, reject) => {
                timeoutHandle = setTimeout(() => reject(new Error(`Indii Timeout: No response received after ${timeoutMs / 1000}s.`)), timeoutMs);
            });

            // The flow can legitimately outlive the race: when the timeout
            // wins, executeFlow keeps running in the background (a generation
            // may be seconds from finishing). Track its settlement so the
            // outer cleanup never runs while the run is still live — that
            // would kill the Stop button and allow a second concurrent run.
            flowSettled = false;
            flowPromise = this.executeFlow(effectivePrompt, attachments, context, responseId, forcedAgentId, executionSignal, options).then(() => {
                const currentState = store.getState();
                const resultMsg = isBoardroomMode 
                    ? (currentState.agentHistory as AgentMessage[]).find(m => m.id === responseId)
                    : (currentState.agentHistory as AgentMessage[]).find(m => m.id === responseId);

                // Trigger Autorater for feedback and fine-tuning registration
                if (resultMsg && auth.currentUser) {
                    this.triggerAutorater(
                        auth.currentUser.uid, 
                        resultMsg.agentId || 'generalist', 
                        responseId, 
                        isBoardroomMode
                    ).catch(e => logger.warn('[AgentService] Autorater execution error:', e));

                    // Phase 3: Trigger Visual Autorater for image tool completions
                    if (resultMsg.thoughts?.some(thought => thought.type === 'tool_result')) {
                        this.triggerVisualAutorater(
                            originalBrief,
                            resultMsg.agentId || 'generalist',
                            responseId,
                            runSessionId,
                            userMsg.id
                        ).catch(e => logger.warn('[AgentService] Visual autorater error:', e));
                    }
                }
            }).finally(() => {
                if (timeoutHandle) clearTimeout(timeoutHandle);
                flowSettled = true;
            });

            try {
                // Main execution logic wrapped in a race with timeout
                await Promise.race([
                    flowPromise,
                    timeoutPromise
                ]);
            } catch (err: unknown) {
                logger.error('[AgentService] Message Flow Failed:', err);

                // TIMEOUT GRACE: Check if images were added to gallery during execution
                const galleryCountAfter = store.getState().generatedHistory?.length || 0;
                const newItemsGenerated = galleryCountAfter > galleryCountBefore;

                const errorMessage = errorText(err);

                const { updateAgentMessage } = store.getState();
                const updateMsg = (id: string, updates: Partial<AgentMessage>) => {
                    updateAgentMessage(id, updates);
                };

                if (isUserCancellation(err, executionSignal)) {
                    updateMsg(responseId, {
                        text: USER_STOPPED_TEXT,
                        thoughts: [{
                            id: uuidv4(),
                            text: 'Stopped by user',
                            timestamp: Date.now(),
                            type: 'logic'
                        }]
                    });
                } else if (errorMessage.includes('Timeout')) {
                    if (isBoardroomMode) {
                        // A shared gallery can change because another request or
                        // device generated an asset. Only this run's receipts
                        // may certify a Boardroom action as complete.
                        // Seat 0 shares responseId: never overwrite a real answer (ISSUE-1656).
                        const existing = (store.getState().agentHistory as AgentMessage[]).find(m => m.id === responseId);
                        if (canReplaceOnBoardroomTimeout(existing)) {
                            updateMsg(responseId, { text: BOARDROOM_STILL_RUNNING_TEXT });
                        } else {
                            appendRunMessage(store, {
                                id: uuidv4(),
                                role: 'system',
                                text: BOARDROOM_STILL_RUNNING_TEXT,
                                timestamp: Date.now(),
                            }, runSessionId);
                        }
                    } else if (newItemsGenerated) {
                        logger.debug('[AgentService] Timeout grace: Generation detected in gallery');
                        updateMsg(responseId, {
                            text: `✅ **Generation Complete!** ${galleryCountAfter - galleryCountBefore} new item(s) added to your Gallery.`,
                            thoughts: [{
                                id: uuidv4(),
                                text: 'Synthesis successful',
                                timestamp: Date.now(),
                                type: 'logic'
                            }]
                        });
                    } else if (isGenerationRequest) {
                        logger.debug('[AgentService] Timeout nudge: Showing "taking longer" message');
                        updateMsg(responseId, {
                            text: `⏳ **Still working on it...** The synthesis is taking a bit longer than expected, but I'm still processing your request in the background. Keep an eye on your Gallery - your assets will appear there shortly!`,
                            thoughts: [{
                                id: uuidv4(),
                                text: 'Background processing continues',
                                timestamp: Date.now(),
                                type: 'logic'
                            }]
                        });
                    } else {
                        updateMsg(responseId, {
                            text: `⏳ **Still Thinking...** The Intelligence is diving deep into this one. It's taking longer than expected (${timeoutMs / 1000}s), but don't hit the panic button yet! Grab a coffee. If you're generating heavy assets, they're probably still cooking and will show up in your Gallery soon.`,
                            thoughts: [{
                                id: uuidv4(),
                                text: 'Request exceeded time limit',
                                timestamp: Date.now(),
                                type: 'error'
                            }]
                        });
                    }
                } else {
                    updateMsg(responseId, {
                        text: `❌ **Error:** ${errorMessage || 'The request failed.'}`,
                        thoughts: [{
                            id: uuidv4(),
                            text: 'Execution failed',
                            timestamp: Date.now(),
                            type: 'error'
                        }]
                    });
                }
            } finally {
                const { updateAgentMessage } = store.getState();
                updateAgentMessage(responseId, { isStreaming: false });
            }
        } catch (e: unknown) {
            const errObj = e instanceof Error ? e : new Error(String(e));
            logger.error('[AgentService] Fatal Error in sendMessage:', e);
            this.addSystemMessage(`❌ **System Error:** ${errObj.message || 'Unknown error occurred.'}`);
        } finally {
            // Cleanup is owned by the FLOW, not by the race: if the timeout
            // fired first, executeFlow is still running in the background.
            // Resetting the processing flag or nulling the abort controller
            // here would kill the Stop button mid-run and let a second
            // concurrent run start. Defer cleanup until the flow settles.
            const cleanup = () => {
                this.isProcessing = false;
                if (useStoreInstance) {
                    try {
                        const state = useStoreInstance.getState();
                        if (typeof state.setAgentProcessing === 'function') {
                            state.setAgentProcessing(false);
                        }
                        useStoreInstance.setState({ agentAbortController: null });
                    } catch (e) {
                        logger.error('[AgentService] Failed to reset processing state:', e);
                    }
                } else {
                    this.getStore().then(store => {
                        const state = store.getState();
                        if (typeof state.setAgentProcessing === 'function') {
                            state.setAgentProcessing(false);
                        }
                        store.setState({ agentAbortController: null });
                    }).catch((e) => {
                        logger.error('[AgentService] Failed to reset processing state in getStore:', e);
                    });
                }
                const pending = this.pendingSends;
                this.pendingSends = [];
                for (const queued of pending) {
                    logger.info('[AgentService] Dispatching queued message after previous run settled.');
                    // Fire-and-forget on purpose: each drained message re-enters
                    // sendMessage, which either runs it now or re-queues it if
                    // another sender claimed the lock first.
                    void this.sendMessage(queued.text, queued.attachments, queued.forcedAgentId, queued.options);
                }
            };
            if (flowSettled || !flowPromise) {
                // Either the flow already settled, or sendMessage returned
                // early (auth gate, cache hit) before any flow started.
                cleanup();
            } else {
                flowPromise.then(cleanup, cleanup);
            }
        }
    }

    /**
     * Retries a specific node in a graph execution.
     */
    async retryGraphNode(executionId: string, nodeId: string): Promise<void> {
        const userId = auth.currentUser?.uid;
        if (!userId) return;

        const state = await agentGraphStateService.getExecution(userId, executionId);
        if (!state || !state.graph) {
            logger.warn(`[AgentService] Cannot retry node: Graph not found for execution ${executionId}`);
            return;
        }

        await agentGraphService.retryNode(userId, executionId, nodeId);
        
        // Re-trigger the graph loop in the background if it's not running
        this.executeGraphInBackground(executionId, userId);
    }

    /**
     * Resets a node and its descendants to planned state.
     */
    async resetGraphBranch(executionId: string, nodeId: string): Promise<void> {
        const userId = auth.currentUser?.uid;
        if (!userId) return;

        const state = await agentGraphStateService.getExecution(userId, executionId);
        if (!state || !state.graph) {
            logger.error(`[AgentService] Cannot reset branch: Graph not found for execution ${executionId}`);
            return;
        }

        await agentGraphService.resetBranch(userId, executionId, nodeId, state.graph);
        
        // Re-trigger the graph loop
        this.executeGraphInBackground(executionId, userId);
    }

    /**
     * Programmatically runs an agent for internal tasks.
     * @param agentId The ID of the agent to execute.
     * @param task The task description.
     * @param parentContext Optional parent context to inherit.
     * @param parentTraceId Optional trace ID for observability chaining.
     * @param attachments Optional file attachments.
     */
    async runAgent(agentId: string, task: string, parentContext?: AgentContext, parentTraceId?: string, attachments?: AgentAttachment[]): Promise<AgentResponse> {
        parentContext?.signal?.throwIfAborted();
        // CRITICAL: Deep clone context to prevent mutation affecting parent agent
        let context: AgentContext;

        if (parentContext) {
            // Deep clone to isolate execution contexts
            try {
                context = structuredClone(parentContext);
            } catch (_e: unknown) {
                context = { ...parentContext };
            }
            inheritExecutionTokenBudget(parentContext, context);

            // Ensure Living Context is present
            if (!context.livingContext) {
                const { auth } = await importWithRetry(() => import('@/services/firebase'));
                if (auth.currentUser) {
                    const { livingFileService } = await moduleImportCache.import('./living/LivingFileService', () => import('@/services/agent/living/LivingFileService'));
                    context.livingContext = await livingFileService.injectContext(auth.currentUser.uid);
                }
            }

            // Phase 3: Semantic Retrieval Integration
            const projectId = context.projectId || (await this.getStore()).getState().currentProjectId;
            if (projectId && !context.memoryContext) {
                try {
                    logger.debug(`[AgentService] Searching for relevant memories for task: "${task.substring(0, 50)}..."`);
                    const { alwaysOnMemoryEngine } = await importWithRetry(() => import('@/services/agent/memory/AlwaysOnMemoryEngine'));
                    const results = await alwaysOnMemoryEngine.retrieve({ query: task, limit: 5 });
                    if (results && results.length > 0) {
                        context.relevantMemories = results.map(m => m.summary || m.content);
                        context.memoryContext = results
                            .map(m => `- ${m.summary || m.content}`)
                            .join('\n');
                        logger.debug(`[AgentService] Injected ${results.length} memories into context.`);
                    }
                } catch (e: unknown) {
                    logger.warn('[AgentService] Semantic retrieval failed (non-blocking):', e);
                }
            }

            // Restore non-serializable properties
            if (parentContext.chatHistory) {
                context.chatHistory = [...parentContext.chatHistory];
            }
            if (parentContext.attachments) {
                context.attachments = [...parentContext.attachments];
            }
        } else {
            const runBudget = {};
            context = await this.contextPipeline.buildContext(undefined, null, preTurnAdmission(runBudget));
            inheritExecutionTokenBudget(runBudget, context);
        }

        // Ensure minimal context exists
        if (!context.chatHistory) context.chatHistory = [];
        if (!context.chatHistoryString) context.chatHistoryString = '';

        // A manager's notes are durable Firestore documents, so a fact shared on
        // phone is available to the same manager on desktop before its next run.
        try {
            const { agentNoteService } = await importWithRetry(() => import('@/services/agent/AgentNoteService'));
            context.interAgentNotes = await agentNoteService.forAgent(agentId, context.projectId);
        } catch (error) {
            logger.warn('[AgentService] Could not load inter-agent notes (non-blocking):', error);
        }

        // Hub and Spoke: Inject runner for intra-agent delegation
        context.runAgent = this.runAgent.bind(this);

        // Bound the run and carry parent cancellation into delegated execution.
        const timeoutMs = 300 * 1000;
        return runWithAgentDeadline(
            signal => this.executor.execute(
                agentId, task, context as PipelineContext, undefined, signal,
                parentTraceId, attachments || context.attachments
            ),
            parentContext?.signal,
            timeoutMs,
            () => logger.error(`[AgentService] Timeout: Agent ${agentId} took longer than 5 minutes to complete.`),
        );
    }

    /**
     * Alias for runAgent to maintain compatibility with Graph Orchestration.
     */
    async delegateTask(agentId: string, task: string, context?: AgentContext): Promise<string> {
        const result = await this.runAgent(agentId, task, context);
        return delegatedAgentText(result);
    }

    /**
     * Entry point for executing an AgentGraph.
     */
    async executeGraph(graph: AgentGraph, context: AgentContext, initialInput?: string): Promise<string> {
        return await agentGraphService.executeGraph(graph, context, initialInput);
    }

    /**
     * Resumes or starts execution of a Living Plan.
     * This is called when a user approves a proposed plan or when the agent 
     * needs to continue the loop.
     */
    async resumeActivePlan(planId: string): Promise<void> {
        const useStore = await this.getStore();
        const state = useStore.getState();
        const projectId = state.currentProjectId;

        if (!projectId) {
            logger.error('[AgentService] Cannot resume plan: no active project');
            return;
        }

        try {
            // 1. Ensure the plan is in 'executing' status
            const plan = await livingPlanService.getPlan(projectId, planId);
            if (!plan) throw new Error('Plan not found');

            if (plan.status === 'proposed' || plan.status === 'awaiting_approval') {
                await livingPlanService.updatePlanStatus(projectId, planId, 'executing');
            }

            // 2. Trigger a message to the agent to start/continue the loop
            // The ContextPipeline will automatically pick up the active plan XML
            const nextStep = plan.draft.steps?.find(s => s.status === 'pending');
            const prompt = nextStep 
                ? `I've approved the plan. Please continue with the next step: "${nextStep.description}"`
                : `I've approved the plan. Please continue.`;

            // Explicitly route through sendMessage to ensure full context and orchestration
            await this.sendMessage(prompt, undefined, undefined, { source: 'desktop' });

        } catch (err) {
            logger.error('[AgentService] Failed to resume plan:', err);
            this.addSystemMessage(`❌ **Failed to resume plan:** ${err instanceof Error ? err.message : String(err)}`);
        }
    }

    /**
     * Dispatches a specific tool call directly, bypassing normal message flow.
     * Often used by UI components to invoke agent tools interactively.
     */
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    async dispatchToolCall(agentId: string, toolName: string, args: Record<string, any>, responseId: string): Promise<void> {
        const useStore = await this.getStore();
        const state = useStore.getState();

        try {
            logger.info(`[AgentService] Dispatching direct tool call ${toolName} to agent ${agentId}`);
            
            const { TOOL_REGISTRY } = await importWithRetry(() => import('@/services/agent/tools'));
            if (TOOL_REGISTRY[toolName]) {
                // Execute the tool
                const result = await TOOL_REGISTRY[toolName](args);
                const resultAsRecord = result as unknown as Record<string, unknown>;
                if (typeof resultAsRecord?.toolError === 'string') {
                    const details = typeof resultAsRecord.details === 'string'
                        ? resultAsRecord.details
                        : resultAsRecord.toolError;
                    throw new Error(details);
                }

                const currentMsg = state.agentHistory.find(m => m.id === responseId);

                if (currentMsg) {
                    const newThought: AgentThought = {
                        id: uuidv4(),
                        text: JSON.stringify(result),
                        timestamp: Date.now(),
                        type: 'tool_result',
                        toolName
                    };

                    const updateMsg = state.updateAgentMessage;
                    updateMsg(responseId, {
                        thoughts: [...(currentMsg.thoughts || []), newThought]
                    });

                    if (toolName === 'edit_image_with_annotations' && resultAsRecord?.urls && Array.isArray(resultAsRecord.urls) && resultAsRecord.urls.length > 0) {
                        const runSessionId = state.activeSessionId ?? null;
                        const imageMessage = `[Tool: generate_image]\n${JSON.stringify({ urls: resultAsRecord.urls, prompt: args.colorPrompts })}\n[End Tool generate_image]`;
                        appendRunMessage(useStore, {
                            id: uuidv4(),
                            role: 'model',
                            agentId,
                            text: imageMessage,
                            timestamp: Date.now(),
                            isStreaming: false,
                            thoughts: [],
                        }, runSessionId);
                    }
                }

                // Record UI tool completion as a silent system note without triggering another paid turn (ISSUE-1672).
                appendRunMessage(useStore, {
                    id: uuidv4(),
                    role: 'system',
                    text: `[System Note] The user manually executed the tool '${toolName}' via the UI. Action complete.`,
                    timestamp: Date.now(),
                }, state.activeSessionId ?? null);
            } else {
                throw new Error(`Tool ${toolName} not found in registry.`);
            }

        } catch (error) {
            logger.error(`[AgentService] Tool dispatch failed:`, error);
            const errObj = error instanceof Error ? error : new Error(String(error));
            await this.addSystemMessage(`❌ **Tool Execution Error:** ${errObj.message}`);
            throw errObj;
        }
    }
}

export const agentService = new AgentService();
