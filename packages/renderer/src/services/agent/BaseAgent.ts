import { indexAgentResponse } from '@/services/agent/meetingRoomAgentContext';
import { logger } from '@/utils/logger';
import { elideBase64Payloads } from '@/services/intelligence/StreamPayloadGuard';
import {
    SpecializedAgent,
    AgentResponse,
    AgentProgressCallback,
    AgentConfig,
    ToolDefinition,
    FunctionDeclaration,
    AgentContext,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    Directive,
    AgentCard,
    ValidAgentId,
    AnyToolFunction,
    ToolFunctionArgs,
    ToolFunctionResult,
} from '@/services/agent/types';
import { INTELLIGENCE_CONFIG } from '@/core/config/intelligence-models';
import { estimateCostUsd } from '@/services/intelligence/billing/ModelPricing';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { Tool, ContentPart, FunctionCallPart } from '@/shared/types/ai.dto';
import { ZodType } from 'zod';
import { LoopDetector } from '@/services/agent/LoopDetector';
import { ExecutionContextFactory } from '@/services/agent/context/AgentExecutionContext';
import { ToolExecutionContext } from '@/services/agent/ToolExecutionContext';
import { getDurableReportReceipt } from '@/services/agent/utils/durableReportReceipt';
import { recordToolOutcome } from '@/services/agent/governance/ToolOutcomeAudit';
import { completedBoardroomToolResult } from '@/services/agent/orchestration/BoardroomActionPlan';
import { cancelledPrintResponse, finishedPrintResponse } from '@/services/upscale/PrintPreparationControl';
import { ToolPoolAssembler } from '@/services/agent/governance/ToolPoolAssembler';
import { AgentEventBus } from '@/services/agent/governance/AgentEventBus';
import { getFineTunedModel } from '@/services/agent/fine-tuned-models';
import { agentIdentityService, type AgentIdentityCard } from '@/services/agent/governance/AgentIdentity';
import { recordToolCapabilityOutcome } from '@/services/agent/capabilityTruth';

import { getAgentStreamingService } from '@/services/agent/AgentStreamingService';
import { getReflectionLoop } from '@/services/agent/ReflectionLoop';
import { importWithRetry } from '@/utils/dynamicImport';
import { checkAgentCallBreakers, prepareAgentRequest } from '@/services/agent/agentRequestPreflight';
import { createBuiltInAgentFunctions } from '@/services/agent/builtInAgentFunctions';
import { buildAgentFullPrompt } from '@/services/agent/agentFullPrompt';
import { relayStreamTokens, wrapAgentModelResult } from '@/services/agent/agentModelResult';
import { BOARDROOM_SINGLE_OWNER_TOOL_NAMES, authorizeAgentToolCall } from '@/services/agent/agentToolGate';
import { buildEnrichedAgentContext } from '@/services/agent/enrichedAgentContext';
import { answerCapabilityQuestion, applyOutputGuardrails, recoverAuthoritativeImageToolOutcome, screenStreamedAgentText } from '@/services/agent/agentOutputGuardrails';

export class BaseAgent implements SpecializedAgent {
    public id: string;
    public name: string;
    public description: string;
    public color: string;
    public category: 'manager' | 'department' | 'specialist';
    public systemPrompt: string;
    public tools: ToolDefinition[];
    /** Swarm identity card for A2A communication */
    public card?: AgentCard;
    protected functions: Record<string, AnyToolFunction> = {};
    /** Explicit allowlist of tool names. Populated from AgentConfig.authorizedTools.
     *  If undefined, all declared functionDeclarations are allowed. */
    protected authorizedTools?: string[];
    /** Fine-tuned Vertex endpoint for this agent. Agent execution must never
     *  silently downgrade to a base Gemini model. */
    protected modelId: string;
    /** Judgment layer: per-agent output-token cap, iteration cap, and thinking-level overrides. */
    private readonly maxOutputTokens?: number;
    private readonly maxIterations?: number;
    private readonly thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH' | 'XHIGH';
    private llmCallHistory: number[] = []; // Timestamps of LLM calls for rate limiting
    private toolSchemas: Map<string, ZodType> = new Map();

    // CRITICAL: Execution lock to prevent concurrent agent execution for same user/project
    // Prevents race conditions that cause agents to "dismantle" each other
    private static executionLocks: Map<string, Promise<AgentResponse>> = new Map();

    // Phase 2: Advanced loop detection to prevent stuck agents
    private loopDetector: LoopDetector = new LoopDetector();

    /**
     * Static WeakMaps for identity state — kept outside the instance
     * so that Object.freeze (from FreezeDiagnostic) doesn't block async minting
     * or identity card assignment.
     */
    private static identityMintPromises = new WeakMap<BaseAgent, Promise<AgentIdentityCard>>();
    private static identityCards = new WeakMap<BaseAgent, AgentIdentityCard>();

    /** Accessor for the cryptographic identity card (stored in static WeakMap to survive freeze) */
    protected get identityCard(): AgentIdentityCard | null {
        return BaseAgent.identityCards.get(this) ?? null;
    }
    protected set identityCard(card: AgentIdentityCard | null) {
        if (card) {
            BaseAgent.identityCards.set(this, card);
        } else {
            BaseAgent.identityCards.delete(this);
        }
    }

    constructor(config: AgentConfig) {
        this.id = config.id;
        this.name = config.name;
        this.description = config.description;
        this.color = config.color;
        this.category = config.category;
        this.systemPrompt = config.systemPrompt;
        this.maxOutputTokens = config.maxOutputTokens;
        this.maxIterations = config.maxIterations;
        this.thinkingLevel = config.thinkingLevel;

        // Phase 4: Use shallow clone for tools to preserve Zod schemas
        this.tools = config.tools ? [...config.tools] : [];

        // Store explicit tool allowlist from config (undefined = infer from declarations)
        this.authorizedTools = config.authorizedTools;

        // Store fine-tuned model ID if specified, otherwise resolve from the
        // strict registry. Missing entries are migration defects.
        const modelId = config.modelId || getFineTunedModel(config.id as ValidAgentId);
        if (!modelId) {
            throw new Error(`[BaseAgent] Missing fine-tuned model endpoint for agent "${config.id}"`);
        }
        this.modelId = modelId;

        // Accept pre-minted identity card if provided
        if (config.identityCard) {
            this.identityCard = config.identityCard;
        }

        // Populate tool schemas for validation
        this.tools.forEach(def => {
            def.functionDeclarations.forEach(fn => {
                if (fn.schema) {
                    this.toolSchemas.set(fn.name, fn.schema);
                }
            });
        });

        // Initialize functions
        // eslint-disable-next-line @typescript-eslint/no-this-alias -- the built-in tools read this agent's identity at call time
        const agent = this;
        this.functions = {
            ...createBuiltInAgentFunctions({
                get id() { return agent.id; },
                get name() { return agent.name; },
                get identityCard() { return agent.identityCard; },
            }),
            ...(config.functions || {} as Record<string, AnyToolFunction>)
        };
    }

    /**
     * Common method to execute a task using the agent's capabilities.
     * This method handles the Autonomous interaction loop, tool calls, and progress reporting.
     *
     * @param task The mission or objective to achieve
     * @param context Execution context (org, project, brand, etc.)
     * @param onProgress Callback for granular progress events (thought, tool use, tokens)
     * @param signal AbortSignal for cancellation
     * @param attachments Optional multimodal inputs (images, base64)
     * @returns Standardized AgentResponse
     */
    async execute(task: string, context?: AgentContext, onProgress?: AgentProgressCallback, signal?: AbortSignal, attachments?: { mimeType: string; base64: string }[]): Promise<AgentResponse> {
        // CRITICAL: Execution Lock Implementation
        // Prevents concurrent execution for same user/project/agent combination
        // This eliminates race conditions that cause "agent dismantling"
        const lockKey = `${context?.userId || 'unknown'}-${context?.projectId || 'unknown'}-${this.id}`;

        // Chain onto any in-flight execution for this key. The old
        // check-then-set pattern (await the held promise, THEN register your
        // own) had a check/act gap: between the held promise settling and this
        // caller registering, a fresh caller could observe no lock and start
        // executing concurrently. Chaining inside the promise body closes the
        // gap completely — every caller awaits the previous promise, and the
        // map always holds the NEWEST promise.
        const previousExecution = BaseAgent.executionLocks.get(lockKey);
        if (previousExecution) {
            logger.debug(`[BaseAgent] ${this.name} waiting for existing execution to complete...`);
        }

        const executionPromise = (async () => {
            if (previousExecution) {
                try {
                    await previousExecution;
                } catch (_err: unknown) {
                    // Previous execution failed, but we can proceed
                    logger.warn(`[BaseAgent] Previous execution failed for ${lockKey}, proceeding...`);
                }
            }
            try {
                return await this._executeInternal(task, context, onProgress, signal, attachments);
            } finally {
                // Only the NEWEST execution may release the lock — an older
                // execution finishing must not delete the key while a chained
                // successor is still queued behind it.
                if (BaseAgent.executionLocks.get(lockKey) === executionPromise) {
                    BaseAgent.executionLocks.delete(lockKey);
                }
            }
        })();

        BaseAgent.executionLocks.set(lockKey, executionPromise);
        return executionPromise;
    }

    /**
     * Stream agent response tokens in real-time via Server-Sent Events
     * Phase 2: Streaming integration for token-by-token rendering
     */
    async streamingExecute(
        task: string,
        context?: AgentContext,
        callbacks?: {
            onToken?: (token: string, index: number) => void;
            onComplete?: (response: string) => void;
            onError?: (error: Error) => void;
        }
    ): Promise<void> {
        try {
            const capabilityAnswer = await answerCapabilityQuestion(this.authorizedTools, this.functions, task, context);
            if (capabilityAnswer !== null) {
                callbacks?.onToken?.(capabilityAnswer, 0);
                callbacks?.onComplete?.(capabilityAnswer);
                return;
            }

            const streamingService = getAgentStreamingService();
            const reflectionService = getReflectionLoop();

            // Build context for streaming
            const contextData = {
                agentId: this.id,
                agentName: this.name,
                taskDescription: task,
                userContext: context
            };

            // Start streaming
            await streamingService.stream(
                task,
                this.id,
                context?.userId || 'unknown',
                contextData,
                {
                    onToken: (token, index) => {
                        callbacks?.onToken?.(token, index);
                    },
                    // eslint-disable-next-line @typescript-eslint/no-unused-vars
                    onComplete: async (metadata) => {
                        let fullText = streamingService.getState().tokens.join('');
                        fullText = await screenStreamedAgentText(this.id, fullText, task, context);

                        indexAgentResponse(this.name, fullText, context);

                        // Optionally evaluate with reflection (Phase 2 integration)
                        if (fullText.length > 0) {
                            try {
                                await reflectionService.reflect({
                                    originalPrompt: task,
                                    agentOutput: fullText,
                                    context: context as Record<string, unknown> | undefined
                                });
                            } catch (err) {
                                logger.warn('[BaseAgent] Reflection evaluation skipped', err);
                            }
                        }

                        callbacks?.onComplete?.(fullText);
                    },
                    onError: (error) => {
                        callbacks?.onError?.(error);
                    }
                }
            );
        } catch (error) {
            const err = error instanceof Error ? error : new Error(String(error));
            callbacks?.onError?.(err);
            logger.error('[BaseAgent] Streaming execution failed', err);
        }
    }

    /**
     * Internal execution method (separated to support locking mechanism)
     */
    protected async _executeInternal(task: string, context?: AgentContext, onProgress?: AgentProgressCallback, signal?: AbortSignal, attachments?: { mimeType: string; base64: string }[]): Promise<AgentResponse> {
        const capabilityAnswer = await answerCapabilityQuestion(this.authorizedTools, this.functions, task, context);
        if (capabilityAnswer !== null) return { text: capabilityAnswer, toolCalls: [] };

        // Lazy import Intelligence Service to prevent circular deps during registry loading
        const { AutonomousIntelligence } = await importWithRetry(() => import('@/services/intelligence/AutonomousIntelligence'));

        // GEAP Agent Identity: Mint cryptographic identity on first execution.
        // Uses static WeakMap for deduplication — survives Object.freeze (FreezeDiagnostic).
        if (!this.identityCard) {
            if (!BaseAgent.identityMintPromises.has(this)) {
                BaseAgent.identityMintPromises.set(this, agentIdentityService.mintIdentity(
                    this.id,
                    this.name,
                    this.systemPrompt,
                    this.authorizedTools,
                    this.modelId
                ));
            }
            this.identityCard = await BaseAgent.identityMintPromises.get(this)!;
        }

        // Report thinking start
        onProgress?.({ type: 'thought', content: `Analyzing request: "${task.substring(0, 50)}..."` });

        const { enrichedContext, tokenBudget } = await buildEnrichedAgentContext(this.id, this.identityCard, context, signal, attachments);

        // Phase 2: Clear loop detector for new task execution
        this.loopDetector.clear();

        // Tool gathering logic via ToolPoolAssembler (computed before prompt construction
        // so SUPERPOWER_PROMPT only advertises capabilities this agent is authorized to invoke)
        const specialistTools = (this.tools || []).flatMap(t => t.functionDeclarations || []);
        let activeModule = 'unknown';
        if (context) {
            const ctxParams = context as Record<string, unknown>;
            activeModule = (ctxParams.currentModule as string | undefined)
                || (ctxParams.route as string | undefined)
                || 'unknown';
        }

        const assembledFunctions: FunctionDeclaration[] = ToolPoolAssembler.assemble(
            specialistTools,
            {
                agentId: this.id,
                moduleContext: activeModule,
                localToolNames: new Set(Object.keys(this.functions)),
                authorizedTools: this.authorizedTools,
                isReadOnly: context?.isReadOnly === true,
                conversationMode: context?.conversationMode,
            }
        );
        const boardroomSideEffectOwner = context?.boardroomDispatchPlan?.sideEffectOwnerAgentId;
        const mayExecuteBoardroomSideEffects = !context?.boardroomDispatchPlan?.leaseId
            || boardroomSideEffectOwner === this.id;
        const allFunctions = mayExecuteBoardroomSideEffects
            ? assembledFunctions
            : assembledFunctions.filter(fn => !BOARDROOM_SINGLE_OWNER_TOOL_NAMES.has(fn.name));

        const availableToolNames = new Set(allFunctions.map(fn => fn.name));
        let fullPrompt = await buildAgentFullPrompt({
            id: this.id,
            name: this.name,
            systemPrompt: this.systemPrompt,
            authorizedTools: this.authorizedTools,
            functions: this.functions,
        }, task, context, enrichedContext, availableToolNames);

        // IMPORTANT: Tools must be deep-cloned on EACH iteration because model gateways may
        // freeze (Object.freeze) tool declaration objects while normalizing requests.
        // Reusing frozen objects on subsequent iterations causes:
        //   "Cannot assign to read only property 'parameters' of object '#<Object>'"
        // Solution: Build a fresh deep-clone inside the loop (see below).
        const buildToolsSnapshot = (): ToolDefinition[] => {
            if (allFunctions.length === 0) return [];
            return [{
                functionDeclarations: allFunctions.map(fn => ({
                    name: fn.name,
                    description: fn.description,
                    // structuredClone produces a fully mutable deep copy, immune to SDK freezing.
                    // Falls back to JSON round-trip for environments without structuredClone.
                    parameters: typeof structuredClone === 'function'
                        ? structuredClone(fn.parameters)
                        : JSON.parse(JSON.stringify(fn.parameters))
                }))
            }];
        };

        const _accumulatedResponse = '';
        let iterations = 0;
        let reportedUsage: { promptTokens: number; completionTokens: number; totalTokens: number } | undefined;
        const validTokenCount = (value: unknown): number =>
            typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0;
        const DEFAULT_MAX_ITERATIONS = 8; // Lowered from 15 for safety against runaway costs
        const configuredMaxIterations = this.maxIterations ?? DEFAULT_MAX_ITERATIONS;
        const boardroomMaxIterations = context?.conversationMode === 'boardroom'
            ? context.boardroomDispatchPlan?.maxIterationsPerAgent
            : undefined;
        const MAX_ITERATIONS = typeof boardroomMaxIterations === 'number'
            && Number.isInteger(boardroomMaxIterations)
            && boardroomMaxIterations > 0
            ? Math.min(configuredMaxIterations, boardroomMaxIterations)
            : configuredMaxIterations;
        // Judgment layer: verbosity/cost backstop & thinking level applied to every generateContent(Stream) call below
        const thinkingPreset = this.thinkingLevel
            ? INTELLIGENCE_CONFIG.THINKING[this.thinkingLevel]
            : INTELLIGENCE_CONFIG.THINKING.LOW;
        const generationConfig = {
            ...thinkingPreset,
            maxOutputTokens: this.maxOutputTokens ?? INTELLIGENCE_CONFIG.TEXT.MAX_OUTPUT_TOKENS_AGENT,
        };
        const toolCalls: Array<{ name: string; args: ToolFunctionArgs; result: ToolFunctionResult | string }> = [];
        let lastToolResult: ToolFunctionResult | undefined = undefined;
        let currentThoughtSignature: string | undefined = undefined;
        let withholdToolsNextStep = false;
        let readCacheStartIndex = 0;

        // Phase 2: Clear loop detector for new task execution
        this.loopDetector.clear();

        // Phase 3: Create isolated execution context for this agent run
        const executionContext = await ExecutionContextFactory.fromAgentContext(
            {
                userId: context?.userId,
                projectId: context?.projectId,
                traceId: context?.traceId
            },
            this.id
        );
        const toolContext = new ToolExecutionContext(executionContext);

        // Lazy import MembershipService for budget checks
        const { MembershipService } = await importWithRetry(() => import('@/services/MembershipService'));

        let tokenReservation: number | null = null;
        try {
            while (iterations < MAX_ITERATIONS) {
                const breakerHalt = await checkAgentCallBreakers(this.id, this.llmCallHistory, (history) => { this.llmCallHistory = history; }, MembershipService);
                if (breakerHalt) {
                    executionContext.rollback();
                    return { ...(reportedUsage ? { usage: reportedUsage } : {}), ...breakerHalt, toolCalls };
                }

                iterations++;
                onProgress?.({ type: 'thought', content: iterations === 1 ? 'Generating response...' : 'Processing tool result...' });

                // Judgment layer: final-step wrap-up nudge — graceful finish instead of
                // silently hitting "Maximum iterations reached."
                if (iterations === MAX_ITERATIONS) {
                    fullPrompt += `\n[SYSTEM — FINAL STEP] This is your last permitted step. Do not call any more tools. Compose your final answer now from what you already have. If something is incomplete, state it in one sentence rather than attempting it.\n`;
                }

                const prepared = await prepareAgentRequest(this.id, iterations, task, fullPrompt, enrichedContext, context);
                if (prepared.kind === 'halt') {
                    executionContext.rollback();
                    const { kind: _kind, ...halt } = prepared;
                    return { ...(reportedUsage ? { usage: reportedUsage } : {}), ...halt, toolCalls };
                }
                const { requestContents } = prepared;

                // Pre-flight Token Estimation (Primitive #5)
                const { TokenEstimator } = await importWithRetry(() => import('@/services/agent/governance/TokenEstimator'));
                const tokenEstimate = TokenEstimator.estimate(
                    requestContents,
                    undefined,
                    allFunctions,
                    1500000, // Per-request context ceiling; distinct from the run allowance.
                    generationConfig.maxOutputTokens // Reserve the full configured output allowance
                );

                if (tokenEstimate.willExceed) {
                    logger.warn(`[BaseAgent] Token Estimator halted execution in ${this.id}. Projected: ${tokenEstimate.totalProjected}`);
                    executionContext.rollback();
                    return {
                        ...(reportedUsage ? { usage: reportedUsage } : {}),
                        text: 'Task halted: Pre-flight token projection exceeded safe budget (1.5M tokens limit). Context compaction required.',
                        error: 'Projected Budget Exceeded',
                        toolCalls
                    };
                }

                const resolvedModel = this.modelId;
                if (iterations === 1) {
                    logger.info(`[${this.id}] Using configured Vertex model: ${resolvedModel}`);
                }

                // Build a fresh tool snapshot for each iteration to avoid SDK freeze contamination.
                // On the final permitted step of a multi-step run, withhold tools entirely so the
                // model must compose a text answer instead of spending the step on another tool
                // call and ending with a bare "Maximum iterations reached." (Boardroom caps
                // agents at two steps, so this was the common outcome for the Conductor.)
                const isFinalStepOfMultiStepRun = iterations === MAX_ITERATIONS && MAX_ITERATIONS > 1;
                const toolsWithheldForStep = isFinalStepOfMultiStepRun || withholdToolsNextStep;
                const iterationTools = toolsWithheldForStep ? [] : buildToolsSnapshot();

                if (signal?.aborted) {
                    throw new Error(signal.reason || 'Agent execution aborted via signal.');
                }

                logger.debug(`BaseAgent calling AutonomousIntelligence.generateContentStream for ${this.id}, iteration ${iterations}`);
                let streamResult: any;
                if (typeof AutonomousIntelligence.generateContentStream === 'function') {
                    tokenReservation = tokenBudget.reserve(tokenEstimate.totalProjected);
                    if (tokenReservation === null) {
                        executionContext.rollback();
                        return {
                            ...(reportedUsage ? { usage: reportedUsage } : {}),
                            text: 'Task halted: The cumulative token allowance for this execution is exhausted.',
                            error: 'Cumulative Token Budget Exceeded',
                            toolCalls
                        };
                    }
                    try {
                        streamResult = await AutonomousIntelligence.generateContentStream(
                            requestContents,
                            resolvedModel, // modelOverride — approved base model or registered fine-tuned endpoint
                            generationConfig, // config — includes judgment-layer maxOutputTokens
                            undefined, // systemInstruction
                            iterationTools as unknown as Parameters<import('@/services/intelligence/FirebaseIntelligenceService').FirebaseIntelligenceService['generateContentStream']>[4], // tools — bridges internal ToolDefinition to SDK type
                            {
                                thoughtSignature: currentThoughtSignature,
                                signal,
                                boardroomDispatchLeaseId: context?.boardroomDispatchPlan?.leaseId || undefined,
                                boardroomAgentId: context?.boardroomDispatchPlan?.leaseId ? this.id : undefined,
                            } as any // options
                        );
                    } catch (err: unknown) {
                        const recovered = recoverAuthoritativeImageToolOutcome(this.id, err, lastToolResult, toolCalls);
                        if (recovered) {
                            if (lastToolResult?.success && executionContext.hasUncommittedChanges()) {
                                await executionContext.commit();
                            } else if (!lastToolResult?.success) {
                                await executionContext.rollback();
                            }
                            return reportedUsage ? { ...recovered, usage: reportedUsage } : recovered;
                        }
                        throw err;
                    }
                }

                if (!streamResult || !streamResult.response) {
                    logger.debug(`[BaseAgent] generateContentStream returned empty or is not mocked. Falling back to generateContent for test compatibility.`);
                    // A failed or empty stream may still have been billed. Retain that
                    // reservation and reserve the fallback call independently.
                    if (tokenReservation !== null) tokenBudget.settle(tokenReservation, undefined);
                    tokenReservation = tokenBudget.reserve(tokenEstimate.totalProjected);
                    if (tokenReservation === null) {
                        executionContext.rollback();
                        return {
                            ...(reportedUsage ? { usage: reportedUsage } : {}),
                            text: 'Task halted: The cumulative token allowance for this execution is exhausted.',
                            error: 'Cumulative Token Budget Exceeded',
                            toolCalls
                        };
                    }
                    const contentResult = await AutonomousIntelligence.generateContent(
                        requestContents,
                        resolvedModel,
                        generationConfig,
                        undefined,
                        iterationTools as any,
                        {
                            thoughtSignature: currentThoughtSignature,
                            signal,
                            boardroomDispatchLeaseId: context?.boardroomDispatchPlan?.leaseId || undefined,
                            boardroomAgentId: context?.boardroomDispatchPlan?.leaseId ? this.id : undefined,
                        }
                    );
                    streamResult = {
                        stream: {
                            [Symbol.asyncIterator]: async function* () {
                                yield { text: () => contentResult?.response?.text?.() || '' };
                            }
                        },
                        response: Promise.resolve(contentResult)
                    };
                }

                const { stream, response: responsePromise } = streamResult;

                // Consume stream for tokens to fire onProgress
                await relayStreamTokens(stream, onProgress, this.id);

                const result = await responsePromise;

                // Wrap the raw result into a WrappedResponse-like shape for downstream use
                const response = wrapAgentModelResult(result);

                // Transfer thought signature for function calling continuity
                if (response.thoughtSignature) {
                    currentThoughtSignature = response.thoughtSignature;
                }

                // LEDGER: Record Spend based on Token Usage
                const usage = response.usage?.();
                if (tokenReservation !== null) tokenBudget.settle(tokenReservation, usage?.totalTokenCount);
                tokenReservation = null;
                if (usage) {
                    const callUsage = {
                        promptTokens: validTokenCount(usage.promptTokenCount),
                        completionTokens: validTokenCount(usage.candidatesTokenCount),
                        totalTokens: validTokenCount(usage.totalTokenCount),
                    };
                    reportedUsage ??= { promptTokens: 0, completionTokens: 0, totalTokens: 0 };
                    reportedUsage.promptTokens += callUsage.promptTokens;
                    reportedUsage.completionTokens += callUsage.completionTokens;
                    reportedUsage.totalTokens += callUsage.totalTokens;
                    onProgress?.({ type: 'usage', content: 'Token usage report', usage: callUsage });
                }
                if (usage && context?.userId) {
                    const totalCost = estimateCostUsd(resolvedModel, {
                        inputTokens: usage.promptTokenCount,
                        outputTokens: usage.candidatesTokenCount,
                    });
                    if (Number.isFinite(totalCost) && totalCost > 0) {
                        await MembershipService.recordSpend(context.userId, totalCost);
                    }
                }

                const functionCalls = response.functionCalls() || [];
                logger.debug(`[BaseAgent] Extracted ${functionCalls.length} function calls for agent ${this.id}`);

                if (functionCalls.length > 0) {
                    if (toolsWithheldForStep) {
                        const modelText = response.text?.()?.trim();
                        const reusableCalls = context?.boardroomExecution
                            ? toolCalls
                            : toolCalls.slice(readCacheStartIndex);
                        const allCallsAlreadyCompleted = functionCalls.every(
                            fc => completedBoardroomToolResult(fc.name, fc.args, reusableCalls) !== null
                        );
                        if (withholdToolsNextStep || Boolean(modelText) || allCallsAlreadyCompleted) {
                            const rawResponse = modelText ||
                                lastToolResult?.message?.trim() ||
                                'Completed the requested lookup.';
                            const finalResponse = await applyOutputGuardrails(this.id, rawResponse, toolCalls, tokenBudget, task);
                            if (executionContext.hasUncommittedChanges()) {
                                await executionContext.commit();
                            }
                            return {
                                text: finalResponse,
                                data: lastToolResult,
                                toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
                                thoughtSignature: currentThoughtSignature,
                                ...(reportedUsage ? { usage: reportedUsage } : {}),
                            };
                        }
                        // Final step with tools withheld and empty text + uncompleted tool call:
                        // never execute tools on a withheld step; fall through to Max iterations handling.
                        break;
                    }
                    const batchStart = toolCalls.length;
                    let reusedCountInBatch = 0;
                    for (const functionCall of functionCalls) {
                        const { name, args } = functionCall;

                        if ((name === 'seat_agent' || name === 'unseat_agent') && args && typeof args === 'object' && 'targetAgentId' in args) {
                            const targetAgentId = String((args as { targetAgentId: unknown }).targetAgentId);
                            const { useStore } = await importWithRetry(() => import('@/core/store'));
                            const isActive = useStore.getState().activeAgents.includes(targetAgentId);
                            if ((name === 'seat_agent' && isActive) || (name === 'unseat_agent' && !isActive)) {
                                const message = name === 'seat_agent'
                                    ? `${targetAgentId} is already seated in the Boardroom.`
                                    : `${targetAgentId} is already absent from the Boardroom.`;
                                const result: ToolFunctionResult = {
                                    success: true,
                                    message,
                                    data: {
                                        targetAgentId,
                                        idempotent: true,
                                    },
                                };
                                lastToolResult = result;
                                toolCalls.push({ name, args, result });
                                fullPrompt += `\n[Tool Call: ${name}(${elideBase64Payloads(JSON.stringify(args))})] Result: Success: ${message}\n`;
                                onProgress?.({
                                    type: 'tool_result',
                                    toolName: name,
                                    content: `Success: ${message}`,
                                });
                                continue;
                            }
                        }

                        // Phase 2: Advanced loop detection
                        const loopCheck = await this.loopDetector.detectLoop(name, args);
                        if (loopCheck.isLoop) {
                            logger.warn(`[BaseAgent] Loop detected in ${this.id}: ${loopCheck.reason}`);
                            logger.warn(`[BaseAgent] Pattern: ${loopCheck.pattern}`);
                            await executionContext.rollback();
                            return {
                                ...(reportedUsage ? { usage: reportedUsage } : {}),
                                text: `Task ended: ${loopCheck.reason}`,
                                error: 'Loop detected',
                                toolCalls
                            };
                        }

                        // Record this tool call for future loop detection
                        this.loopDetector.recordToolCall(name, args);

                        const gate = await authorizeAgentToolCall({
                            agentId: this.id, name, args, tools: this.tools, authorizedToolsPolicy: this.authorizedTools,
                            functions: this.functions, toolSchemas: this.toolSchemas, allFunctions, context, enrichedContext,
                            toolCalls, onProgress, executionContext, reportedUsage,
                        });
                        if (gate.kind === 'skip') {
                            fullPrompt += gate.promptNote;
                            continue;
                        }
                        if (gate.kind === 'halt') return gate.response;
                        const { riskMeta } = gate;

                        const argsStr = elideBase64Payloads(JSON.stringify(args));
                        const previousResult = context?.boardroomExecution
                            ? completedBoardroomToolResult(name, args, toolCalls)
                            : (riskMeta.riskTier === 'read'
                                ? completedBoardroomToolResult(name, args, toolCalls.slice(readCacheStartIndex))
                                : null);
                        if (previousResult) {
                            reusedCountInBatch++;
                            lastToolResult = previousResult;
                            toolCalls.push({ name, args, result: previousResult });
                            fullPrompt += `\n[Tool ${name}: this identical action already completed in this step. Reusing its actual receipt; do not execute it again.] ${elideBase64Payloads(JSON.stringify(previousResult))}\n`;
                            onProgress?.({ type: 'tool_result', toolName: name, content: 'Reused the completed action receipt. No duplicate action was executed.' });
                            continue;
                        }
                        onProgress?.({ type: 'tool', toolName: name, content: `Executing ${name}...` });

                        // EVENT: Tool Execution Start
                        const startTime = Date.now();
                        const toolCallId = crypto.randomUUID();
                        AgentEventBus.emitToolEvent('TOOL_EXECUTION_START', {
                            agentId: this.id,
                            toolName: name,
                            toolCallId,
                            timestamp: startTime
                        });

                        let result: ToolFunctionResult;
                        if (this.functions[name]) {
                            try {
                                const schema = this.toolSchemas.get(name);
                                if (schema) schema.parse(args);
                                // Phase 3.5: Pass execution context to tools for isolated state access
                                result = await this.functions[name](args, enrichedContext, toolContext);
                            } catch (err: unknown) {
                                const msg = err instanceof Error ? err.message : String(err);
                                result = { success: false, error: msg };
                            }
                        } else {
                            const { TOOL_REGISTRY } = await importWithRetry(() => import('@/services/agent/tools')).catch((error: unknown) => {
                                AgentEventBus.emitToolResult(this.id, name, startTime, {
                                    success: false,
                                    error: 'Tool registry could not be loaded.',
                                }, toolCallId);
                                throw error;
                            });
                            if (TOOL_REGISTRY[name]) {
                                try {
                                    // Phase 3.5: Pass execution context to TOOL_REGISTRY tools
                                    result = await (TOOL_REGISTRY[name] as AnyToolFunction)(args, enrichedContext, toolContext);
                                } catch (err: unknown) {
                                    const msg = err instanceof Error ? err.message : String(err);
                                    result = { success: false, error: msg };
                                }
                            } else {
                                result = { success: false, error: `Tool '${name}' not found.` };
                            }
                        }

                        recordToolCapabilityOutcome(name, result);

                        // Record every completed invocation before any terminal-result return.
                        // Audit uncertainty must never turn a completed external action into a retry.
                        const audit = await recordToolOutcome({
                            userId: enrichedContext.userId,
                            agentId: this.id,
                            toolName: name,
                            toolCallId,
                            success: result.success === true,
                            fingerprint: this.identityCard?.fingerprint,
                        });
                        result = { ...result, metadata: { ...result.metadata, audit } };

                        AgentEventBus.emitToolResult(this.id, name, startTime, result, toolCallId);

                        // Store tool call and result
                        lastToolResult = result;
                        toolCalls.push({ name, args, result });
                        if (riskMeta.riskTier !== 'read') {
                            readCacheStartIndex = toolCalls.length;
                        }
                        // Missing credential storage and uncertain memory writes require
                        // review, not another model attempt that could repeat an effect.
                        if (!result.success && (result.metadata?.errorCode === 'CREDENTIAL_STORAGE_UNAVAILABLE' || result.metadata?.errorCode === 'MEMORY_SAVE_UNCONFIRMED' || result.metadata?.errorCode === 'MEMORY_NOT_SAVED')) {
                            const message = result.error || 'Secure credential storage is unavailable in this environment.';
                            const failure = {
                                code: 'AGENT_EXECUTION_FAILED' as const,
                                retryable: false as const,
                                agentId: this.id,
                                toolName: name,
                                recovery: 'review_failure' as const,
                            };
                            onProgress?.({ type: 'tool_result', toolName: name, content: `Error: ${message}` });
                            await executionContext.rollback();
                            return { ...(reportedUsage ? { usage: reportedUsage } : {}), text: message, error: message, failure, data: result.data, toolCalls };
                        }
                        if (!result.success && result.failure?.retryable === false) {
                            await executionContext.rollback();
                            return {
                                ...(reportedUsage ? { usage: reportedUsage } : {}),
                                text: result.message || result.error || 'The delegated action stopped. Review the recorded failure before trying again.',
                                error: result.error || result.failure.code,
                                failure: result.failure, data: result.data, toolCalls,
                            };
                        }
                        if (!result.success) {
                            const priorFailures = toolCalls.slice(0, -1).filter(call =>
                                call.name === name &&
                                typeof call.result === 'object' &&
                                call.result !== null &&
                                (call.result as { success?: unknown }).success === false
                            );
                            const currentErrorKey = `${result.metadata?.errorCode ?? ''}:${result.error ?? ''}`;
                            const hasIdenticalPriorFailure = priorFailures.some(call => {
                                const prev = call.result as { error?: string; metadata?: { errorCode?: string } };
                                return `${prev.metadata?.errorCode ?? ''}:${prev.error ?? ''}` === currentErrorKey;
                            });
                            if (hasIdenticalPriorFailure || priorFailures.length >= 2) {
                                const message = result.message || result.error || `Tool '${name}' failed repeatedly and stopped to prevent an infinite retry loop.`;
                                const failure = {
                                    code: 'AGENT_EXECUTION_FAILED' as const,
                                    retryable: false as const,
                                    agentId: this.id,
                                    toolName: name,
                                    recovery: 'review_failure' as const,
                                };
                                onProgress?.({ type: 'tool_result', toolName: name, content: `Error: ${message}` });
                                await executionContext.rollback();
                                return { ...(reportedUsage ? { usage: reportedUsage } : {}), text: message, error: message, failure, data: result.data, toolCalls };
                            }
                        }

                        // Elide base64 payloads: image tools return generated
                        // artifacts as data-URLs in result.data/args — embedding
                        // them raw re-introduced the multi-megabyte payloads the
                        // stream guard blocks, as prompt text compression cannot
                        // reach (ERROR_LEDGER 2026-08-27 founder follow-up).
                        const outputText = typeof result === 'string'
                            ? elideBase64Payloads(result)
                            : (result.success === false
                                ? `Error: ${result.error || result.message}`
                                : (result.message
                                    ? `Success: ${result.message}\n\n[SYSTEM ONLY - DO NOT REPEAT THIS JSON TO THE USER]: ${elideBase64Payloads(JSON.stringify(result.data || result))}`
                                    : `Success: ${elideBase64Payloads(JSON.stringify(result.data || result))}`));

                        // Update prompt with tool result for next iteration
                        fullPrompt += `\n[Tool Call: ${name}(${argsStr})] Result: ${outputText}\n`;

                        // Emit tool result for UI/Persistence
                        onProgress?.({
                            type: 'tool_result',
                            toolName: name,
                            content: outputText
                        });

                        // Phase 2: DNA Infusion - Planning Mode Halting
                        const cancellation = cancelledPrintResponse(name, result, toolCalls);
                        if (cancellation) {
                            await executionContext.rollback();
                            return cancellation;
                        }
                        const finishedPrint = context?.boardroomExecution && finishedPrintResponse(name, result, toolCalls);
                        if (finishedPrint) {
                            if (executionContext.hasUncommittedChanges()) await executionContext.commit();
                            return finishedPrint;
                        }
                        const resultStatus = result && typeof result === 'object'
                            ? (result as { status?: unknown }).status
                            : undefined;
                        if (resultStatus === 'AWAITING_HUMAN' || resultStatus === 'awaiting_approval') {
                            logger.info(`[BaseAgent] Tool ${name} requested user approval. Halting execution loop.`);
                            await executionContext.rollback();
                            return {
                                ...(reportedUsage ? { usage: reportedUsage } : {}),
                                text: `Execution paused: The agent drafted an artifact or plan and is awaiting your explicit approval to proceed.`,
                                toolCalls,
                                error: 'AWAITING_USER_APPROVAL'
                            };
                        }

                        if (name === 'speak') {
                            // Keep going - don't let speak terminate the agent turn
                            continue;
                        }

                    } // end for loop over function calls

                    // report_bug has already persisted and returned an authoritative
                    // receipt. Do not ask the model to file it again. Mixed batches
                    // and failed reports still follow the normal execution loop.
                    const reportReceipt = getDurableReportReceipt(toolCalls.slice(batchStart));
                    if (reportReceipt) {
                        if (executionContext.hasUncommittedChanges()) await executionContext.commit();
                        return { ...(reportedUsage ? { usage: reportedUsage } : {}), text: reportReceipt, data: lastToolResult, toolCalls, thoughtSignature: currentThoughtSignature };
                    }

                    if (reusedCountInBatch === functionCalls.length && reusedCountInBatch > 0) {
                        withholdToolsNextStep = true;
                        fullPrompt += '\n[SYSTEM — DUPLICATE TOOL CALL SUPPRESSED] All tool calls in the previous step repeated already-completed lookups with identical arguments. Tools are withheld for the next step; synthesize your final answer now using the existing results.\n';
                    } else {
                        withholdToolsNextStep = false;
                    }

                    // For most tools, we continue to let the Autonomous process the result
                    continue;
                } else {
                    const finalResponse = await applyOutputGuardrails(this.id, response.text?.() || '', toolCalls, tokenBudget, task);

                    // Phase 3: Commit execution context changes on successful completion
                    if (executionContext.hasUncommittedChanges()) {
                        logger.debug(`[BaseAgent] Committing changes for ${this.id}: ${executionContext.getChangeSummary()}`);
                        await executionContext.commit();
                    }

                    return {
                        text: finalResponse,
                        data: lastToolResult,
                        toolCalls: toolCalls.length > 0 ? toolCalls : undefined,
                        thoughtSignature: currentThoughtSignature,
                        usage: reportedUsage
                    };
                }
            }

            // Phase 3: Max iterations reached - rollback any uncommitted changes
            if (executionContext.hasUncommittedChanges()) {
                logger.warn(`[BaseAgent] Max iterations reached, rolling back ${executionContext.getChangeSummary()}`);
                executionContext.rollback();
            }

            const succeededTools = [...new Set(toolCalls
                .filter(call => typeof call.result !== 'string' && call.result?.success === true)
                .map(call => call.name))];
            return {
                text: succeededTools.length > 0
                    ? `I reached my step limit before writing a final summary. Completed actions: ${succeededTools.join(', ')}. Ask me to continue if anything is still missing.`
                    : 'I reached my step limit before finishing this request. No action was completed. Ask me to continue and I will pick up from here.',
                data: lastToolResult,
                toolCalls,
                error: 'Max iterations reached',
                ...(reportedUsage ? { usage: reportedUsage } : {})
            };
        } catch (error: unknown) {
            // Phase 3: Error occurred - rollback any uncommitted changes
            if (executionContext.hasUncommittedChanges()) {
                logger.error(`[BaseAgent] Error occurred, rolling back ${executionContext.getChangeSummary()}`);
                executionContext.rollback();
            }

            const errorMessage = error instanceof Error ? error.message : String(error);
            return {
                text: `Error: ${errorMessage}`,
                error: errorMessage,
                ...(reportedUsage ? { usage: reportedUsage } : {}),
            };
        } finally {
            if (tokenReservation !== null) tokenBudget.settle(tokenReservation, undefined);
        }
    }
}
