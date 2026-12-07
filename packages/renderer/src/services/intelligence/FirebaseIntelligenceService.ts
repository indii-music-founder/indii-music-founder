import { resolveModelThinkingConfig } from '@/services/intelligence/generators/thinkingConfig';
import { auth, remoteConfig } from '@/services/firebase';
import { fetchAndActivate, getValue } from 'firebase/remote-config';
import { AppErrorCode, AppException } from '@/shared/types/errors';
import { safeJsonParse } from '@/services/utils/json';
import { APPROVED_MODELS, INTELLIGENCE_MODELS, getModelKey } from '@/core/config/intelligence-models';
import { RemoteIntelligenceConfigSchema, DEFAULT_REMOTE_CONFIG, RemoteIntelligenceConfig } from '@/services/intelligence/config/RemoteIntelligenceConfig';
import {
    WrappedResponse,
    StreamChunk,
    GenerateVideoRequest,
    GenerateSpeechResponse,
    GenerateImageOptions,
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    EmbedContentOptions,
    GenerationConfig,
    ContentPart,
    SafetySetting,
    ToolConfig,
    GenerateContentOptions,
    Content,
    Part,
    Schema,
    Tool,
} from '@/shared/types/ai.dto';

import { CircuitBreaker } from '@/services/intelligence/utils/CircuitBreaker';
import { BREAKER_CONFIGS } from '@/services/intelligence/config/breaker-configs';
import { STANDARD_SAFETY_SETTINGS } from '@/services/intelligence/config/safety-settings';
import { TokenUsageService } from '@/services/intelligence/billing/TokenUsageService';
import { logger } from '@/utils/logger';
import { RateLimiter } from '@/services/intelligence/RateLimiter';
import { BOARDROOM_MAX_EXECUTED_AGENTS, GENERATION_RATE_LIMIT } from '@indii/shared';
import { estimateAgentStreamCost } from '@/services/intelligence/billing/estimateAgentStreamCost';

// Extracted sub-modules
import { isAppCheckError, isAppCheckConfigured } from '@/services/intelligence/appcheck';
import {
    generateText as hlGenerateText,
    generateStructuredData as hlGenerateStructuredData,
    chat as hlChat,
    analyzeImage as hlAnalyzeImage,
    analyzeMultimodal as hlAnalyzeMultimodal,
    generateGroundedContent as hlGenerateGroundedContent,
    captionImage as hlCaptionImage,
    analyzeAudio as hlAnalyzeAudio,
    analyzeFileURI as hlAnalyzeFileURI,
    parseJSON as hlParseJSON,
} from '@/services/intelligence/generators/HighLevelAPI';
import { generateImage as imgGenerate } from '@/services/intelligence/generators/ImageGenerator';
import { generateSpeech as speechGenerate } from '@/services/intelligence/generators/SpeechGenerator';
import {
    embedContent as embeddingEmbed,
    batchEmbedContents as embeddingBatchEmbed,
} from '@/services/intelligence/generators/EmbeddingGenerator';
import { GeminiFileService } from '@/services/intelligence/GeminiFileService';
import { backendStreamUrl, streamBackendGenerateContent } from '@/services/intelligence/backendGenerateContentStream';
import { backendRequestHeaders, reserveAgentStreamCost, voidAgentStreamReservation } from '@/services/intelligence/backendRequestAuth';
import { retryIntelligenceOperation, sanitizeIntelligencePrompt, toIntelligenceAppException } from '@/services/intelligence/intelligenceErrors';
import type { IntelligenceContext } from '@/services/intelligence/IntelligenceContext';
import type {
    FileDataPart,
    ExtendedGenerativeModel,
    ChatMessage,
} from '@/services/intelligence/types';

type GenerateContentResult = WrappedResponse;
type LiveGenerativeModel = never;

// Re-export ChatMessage for backward compatibility
export type { ChatMessage } from '@/services/intelligence/types';

// Default model if remote config fails
const FALLBACK_MODEL = INTELLIGENCE_MODELS.TEXT.FAST;
/** Client generation pacing; see the rateLimiter field below. Exported for parity tests. */
export const CLIENT_GENERATION_PACING = {
    burst: BOARDROOM_MAX_EXECUTED_AGENTS,
    ratePerMinute: GENERATION_RATE_LIMIT.maxRequests - BOARDROOM_MAX_EXECUTED_AGENTS,
} as const;

export class FirebaseIntelligenceService implements IntelligenceContext {
    public model: ExtendedGenerativeModel | null = null;
    private isInitialized = false;
    // Cost/runaway-output backstop: ~30 call sites across the agent/service layer
    // call generateContent(Stream) without their own maxOutputTokens, which left
    // every one of them with no ceiling at all (the Gemini API's own default is
    // effectively "as much as the model will produce"). Any caller that passes
    // its own maxOutputTokens still wins — this only fills the gap for the ones
    // that don't, via the `{ ...defaultConfig, ...config }` merge below.
    public defaultConfig: GenerationConfig = { maxOutputTokens: 8192 };

    public activeRequests: Map<string, Promise<GenerateContentResult>> = new Map();

    // File Service (Gemini API 2GB limit)
    public fileService = GeminiFileService.getInstance();

    // Client admission pacing derived from the server's generation limit
    // (GENERATION_RATE_LIMIT: 30 requests per sliding 60s per endpoint).
    // A full Boardroom wave (up to BOARDROOM_MAX_EXECUTED_AGENTS) starts at
    // once; the refill rate is the remainder, so burst + rate x window never
    // exceeds the server limit (9 + 21 = 30) and cannot trip "at capacity".
    public rateLimiter: RateLimiter = new RateLimiter(
        CLIENT_GENERATION_PACING.ratePerMinute,
        CLIENT_GENERATION_PACING.burst,
    );

    // Circuit Breakers
    public contentBreaker = new CircuitBreaker(BREAKER_CONFIGS.CONTENT_GENERATION!);
    public mediaBreaker = new CircuitBreaker(BREAKER_CONFIGS.MEDIA_GENERATION!);
    public auxBreaker = new CircuitBreaker(BREAKER_CONFIGS.AUX_SERVICES!);

    // Dynamic Configuration
    public remoteConfig: RemoteIntelligenceConfig = DEFAULT_REMOTE_CONFIG;


    constructor() { }

    /**
     * Bootstrap the Intelligence service:
     * 1. Check if App Check is configured.
     * 2. Fetch Remote Config to get the latest model name.
     * 3. Initialize the GenerativeModel using the pre-configured Autonomous instance.
     */
    async bootstrap(): Promise<void> {
        if (this.isInitialized) return;

        // Check if App Check is configured. Do not fall back to raw browser keys.
        if (!isAppCheckConfigured()) {
            logger.warn('[FirebaseIntelligenceService] AI Verification Failed (App Check is not configured). Bypassing in local dev.');
        }

        try {
            // 1. Fetch Remote Config (Safe Mode) - NOW WITH DYNAMIC SCHEMA
            let modelName: string = FALLBACK_MODEL;
            try {
                if (!remoteConfig) {
                    throw new Error('remoteConfig not defined');
                }
                await fetchAndActivate(remoteConfig);

                // Get the old simple string (legacy)
                modelName = getValue(remoteConfig, 'model_name').asString() || FALLBACK_MODEL;

                // Get the new JSON config (modern)
                const jsonString = getValue(remoteConfig, 'ai_system_config').asString();
                if (jsonString) {
                    try {
                        const parsed = safeJsonParse(jsonString);
                        if (parsed) {
                            const validated = RemoteIntelligenceConfigSchema.safeParse(parsed);
                            if (validated.success) {
                                this.remoteConfig = validated.data;
                                logger.info('[FirebaseIntelligenceService] Loaded dynamic Autonomous config from Remote Config');
                            } else {
                                logger.warn('[FirebaseIntelligenceService] Invalid remote config schema:', validated.error);
                            }
                        }
                    } catch (e: unknown) {
                        logger.warn('[FirebaseIntelligenceService] Failed to parse ai_system_config JSON:', e);
                    }
                }
            } catch (configError: unknown) {
                if (isAppCheckError(configError)) {
                    if (import.meta.env.DEV) {
                        logger.warn('[FirebaseIntelligenceService] App Check Error fetching remote config. Bypassing in local dev.', configError);
                    } else {
                        logger.error('[FirebaseIntelligenceService] App Check failed in production. Failing closed.', configError);
                        throw configError;
                    }
                } else {
                    logger.warn('[FirebaseIntelligenceService] Failed to fetch remote config, using default model:', configError);
                }
            }

            // 2. Store the backend model name locally. The renderer no longer
            // initializes the Firebase AI SDK; all generation goes through the
            // secured Cloud Function gateway with Auth and App Check.
            this.model = { model: modelName };

            this.isInitialized = true;
            logger.info('[FirebaseIntelligenceService] Initialized with backend AI proxy');

        } catch (error: unknown) {
            logger.error('[FirebaseIntelligenceService] Bootstrap failed:', error);
            throw this.handleError(error);
        }
    }

    /**
     * Get the model name, either from remote config or fallback
     * Handles DYNAMIC INTERCEPTION/REPLACEMENT of models.
     */
    /**
     * Decoupled, Capability-based Router and model resolver.
     * Resolves a capability name (e.g. 'text-conductor'), model key (e.g. 'TEXT_AGENT'),
     * or model ID (e.g. 'gemini-3.1-pro-preview') to the active model ID,
     * respecting any Remote Config overrides.
     */
    public getModelName(modelOrCapability?: string): string {
        const candidate = (modelOrCapability?.trim() || this.model?.model?.trim() || FALLBACK_MODEL);

        const CAPABILITY_TO_MODEL_KEY: Record<string, string> = {
            'text-conductor': 'TEXT_CONDUCTOR',
            'text-agent': 'TEXT_AGENT',
            'text-fast': 'TEXT_FAST',
            'text-lite': 'TEXT_LITE',
            'image-generation': 'IMAGE_GEN',
            'image-fast': 'IMAGE_FAST',
            'video-generation': 'VIDEO_PRO',
            'video-fast': 'VIDEO_FAST',
            'video-lite': 'VIDEO_LITE',
            'audio-transcription': 'AUDIO_PRO',
            'audio-tts': 'AUDIO_TTS',
            'embedding': 'EMBEDDING_DEFAULT',
            'image-understanding': 'TEXT_AGENT',
            'video-understanding': 'TEXT_AGENT',
            'omni-multimodal': 'TEXT_AGENT'
        };

        const normalized = candidate.trim().toLowerCase();

        // If unified multimodal capability is enabled via config, route media analysis capabilities to the main agent model
        if (this.remoteConfig.config?.supportsUnifiedMultimodal) {
            if (
                normalized === 'audio-transcription' ||
                normalized === 'image-understanding' ||
                normalized === 'video-understanding' ||
                normalized === 'omni-multimodal'
            ) {
                const unifiedModelKey = 'TEXT_AGENT';
                const remoteOverride = this.remoteConfig.overrides[unifiedModelKey];
                const resolvedModel = typeof remoteOverride === 'string' && remoteOverride.trim()
                    ? remoteOverride.trim()
                    : APPROVED_MODELS[unifiedModelKey];
                logger.info(`[FirebaseIntelligenceService] Routing multimodal capability "${normalized}" to unified model: ${resolvedModel}`);
                return resolvedModel;
            }
        }

        const normalizedModelKey = candidate.toUpperCase();

        let modelKey: string | undefined;

        // 1. Check if the candidate is directly a mapped capability
        if (Object.prototype.hasOwnProperty.call(CAPABILITY_TO_MODEL_KEY, normalized)) {
            modelKey = CAPABILITY_TO_MODEL_KEY[normalized];
        } else if (Object.prototype.hasOwnProperty.call(APPROVED_MODELS, normalizedModelKey)) {
            // 2. Check if the candidate is directly a model key (e.g., 'TEXT_AGENT')
            modelKey = normalizedModelKey;
        } else {
            // 3. Otherwise try to reverse-lookup the model key from the model ID
            modelKey = getModelKey(candidate);
        }

        // 4. Resolve overrides or fallback to APPROVED_MODELS default
        if (modelKey && Object.prototype.hasOwnProperty.call(APPROVED_MODELS, modelKey)) {
            const remoteOverride = this.remoteConfig.overrides[modelKey as keyof typeof APPROVED_MODELS];
            if (typeof remoteOverride === 'string' && remoteOverride.trim()) {
                return remoteOverride.trim();
            }
            return APPROVED_MODELS[modelKey as keyof typeof APPROVED_MODELS];
        }

        // 5. Fallback if not recognized as a capability or approved model
        return candidate;
    }

    private getBackendStreamUrl(): string {
        return backendStreamUrl();
    }

    private prepareBackendRequestHeaders(): Promise<Record<string, string>> {
        return backendRequestHeaders();
    }

    private voidUnclaimedAgentStreamReservation(operationId: string): Promise<void> {
        return voidAgentStreamReservation(operationId);
    }

    private reserveAgentStream(userId: string, model: string, streaming: boolean, estimatedCost: number, options?: GenerateContentOptions): Promise<string> {
        return reserveAgentStreamCost(userId, model, streaming, estimatedCost, options);
    }

    private callBackendGenerateContentStream(
        contents: Content[],
        modelName: string,
        config: Record<string, unknown>,
        costReservationId: string,
        headers: Record<string, string>,
        signal?: AbortSignal
    ): Promise<{ stream: ReadableStream<StreamChunk>; response: Promise<WrappedResponse> }> {
        return streamBackendGenerateContent(this.getBackendStreamUrl(), contents, modelName, config, costReservationId, headers, signal);
    }

    async rawGenerateContent(
        prompt: string | Content[],
        modelOverride?: string,
        config?: GenerationConfig,
        systemInstruction?: string,
        tools?: Tool[],
        options?: {
            signal?: AbortSignal;
            cachedContent?: string;
            safetySettings?: SafetySetting[];
            toolConfig?: ToolConfig;
            thoughtSignature?: string;
            skipCache?: boolean;
            timeout?: number;
            boardroomDispatchLeaseId?: string;
            boardroomAgentId?: string;
        }
    ): Promise<GenerateContentResult> {
        const modelName = this.getModelName(modelOverride);
        const mergedConfig = { ...this.defaultConfig, ...config };

        // SAFETY: Extract non-generation fields that callers may have mixed into config.
        // e.g. onboardingService passes { systemInstruction, tools, ...thinkingConfig } as config.
        // These must NOT end up in generationConfig or the API will reject with 400.
        const configRecord = mergedConfig as Record<string, unknown>;
        if (!systemInstruction && typeof configRecord.systemInstruction === 'string') {
            systemInstruction = configRecord.systemInstruction as string;
        }
        if (!tools && Array.isArray(configRecord.tools)) {
            tools = configRecord.tools as Tool[];
        }
        // Legacy callers may place request options inside generation config.
        // Explicit request options take precedence.
        if (!options?.safetySettings && Array.isArray(configRecord.safetySettings)) {
            options = { ...options, safetySettings: configRecord.safetySettings as SafetySetting[] };
        }
        if (!options?.toolConfig && configRecord.toolConfig && typeof configRecord.toolConfig === 'object' && !Array.isArray(configRecord.toolConfig)) {
            options = { ...options, toolConfig: configRecord.toolConfig as ToolConfig };
        }
        delete configRecord.systemInstruction;
        delete configRecord.tools;
        delete configRecord.toolConfig;
        delete configRecord.safetySettings;

        const resolvedThinking = resolveModelThinkingConfig(modelName, configRecord.thinkingConfig);
        if (resolvedThinking === undefined) delete configRecord.thinkingConfig;
        else configRecord.thinkingConfig = resolvedThinking;

        // 1. Request Coalescing & Cache Key
        // Create a lean key that avoids stringifying large binary data
        const leanPrompt = Array.isArray(prompt)
            ? prompt.map(p => ({
                ...p,
                parts: p.parts.map(part => {
                    if ('inlineData' in part && part.inlineData) {
                        const { mimeType, data } = part.inlineData;
                        const dataLen = data?.length || 0;
                        const snippet = dataLen > 32
                            ? `${data.substring(0, 16)}...${data.substring(dataLen - 16)}`
                            : data;
                        return { ...part, inlineData: { mimeType, data: `[REDACTED:${mimeType}:${dataLen}:${snippet}]` } };
                    }
                    return part;
                })
            }))
            : typeof prompt === 'string' ? prompt : '[COMPLEX_OBJECT]';

        // Never share in-flight requests across users or across distinct tool,
        // cancellation, billing, or safety contexts.
        const requestUserId = auth.currentUser?.uid;
        const canCoalesce = Boolean(requestUserId)
            && !options?.skipCache
            && !options?.signal
            && !options?.cachedContent
            && !options?.thoughtSignature
            && !options?.toolConfig
            && !options?.safetySettings
            && !options?.boardroomDispatchLeaseId
            && !options?.boardroomAgentId
            && options?.timeout === undefined
            && !tools?.length
            && (typeof prompt === 'string' || (Array.isArray(prompt) &&
                prompt.every(content => content.parts.every(part =>
                    'text' in part && typeof part.text === 'string'))));
        const cacheKey = JSON.stringify({ requestUserId, leanPrompt, modelName, config: mergedConfig, systemInstruction });

        if (canCoalesce && this.activeRequests.has(cacheKey)) {
            // logger.debug(`[FirebaseIntelligenceService] Coalescing request for ${modelName}`);
            return this.activeRequests.get(cacheKey)!;
        }

        const executeRequest = async (): Promise<GenerateContentResult> => {
            // Create an internal AbortController for timeout if specified
            const timeoutController = new AbortController();
            let timeoutId: NodeJS.Timeout | number | undefined;
            let externalAbortHandler: (() => void) | undefined;

            // ISSUE-1367 (founder-live): the old 25s default aborted agent
            // reasoning streams mid-flight — the timer covers the WHOLE stream
            // (rate-limiter queue wait + pre-flight + token stream), and the
            // server contract for generateContentStream is timeoutSeconds: 300.
            // A 3-seat swarm turn or a slow Vertex model routinely exceeds 25s;
            // the abort surfaced as "Request timed out after 25000ms" and the
            // agent misattributed it to the image engine (generateImageV3 never
            // received the request). 120s bounds runaway calls while fitting the
            // real server capability.
            const requestTimeout = options?.timeout ?? 120_000;
            if (requestTimeout > 0) {
                timeoutId = setTimeout(() => {
                    timeoutController.abort('TIMEOUT');
                }, requestTimeout);
            }

            // Combine with user signal if provided
            if (options?.signal) {
                if (options.signal.aborted) {
                    timeoutController.abort(options.signal.reason || 'CANCELLED');
                } else {
                    externalAbortHandler = () => timeoutController.abort(options.signal?.reason || 'CANCELLED');
                    options.signal.addEventListener('abort', externalAbortHandler, { once: true });
                }
            }

            const internalSignal = timeoutController.signal;
            let costReservationId: string | undefined;
            let headers: Record<string, string> | undefined;

            try {
                await this.rateLimiter.acquire(300_000, internalSignal);
                // Must await: returning the bare promise ran `finally` immediately, which
                // cleared the timeout and detached the user's Stop listener (ISSUE-1654).
                return await this.contentBreaker.execute(async () => {
                    return this.withRetry(async () => {
                        // Check if already aborted
                        if (internalSignal.aborted) {
                            if (internalSignal.reason === 'TIMEOUT') {
                                throw new AppException(AppErrorCode.TIMEOUT, `Request timed out after ${requestTimeout}ms`);
                            }
                            throw new AppException(AppErrorCode.CANCELLED, 'Request was cancelled by user');
                        }
                        await this.ensureInitialized();

                        // 1. Explicit mock mode is not a supported runtime path.
                        if (import.meta.env.VITE_INTELLIGENCE_MOCK_MODE === 'true') {
                            throw new AppException(AppErrorCode.INTERNAL_ERROR, 'VITE_INTELLIGENCE_MOCK_MODE=true is no longer supported. Configure live intelligence services.');
                        }

                        // 2. Quota & Rate Limit
                        const userId = auth.currentUser?.uid;
                        if (!userId) throw new AppException(AppErrorCode.UNAUTHORIZED, 'User must be authenticated for this request.', { retryable: false });
                        {
                            // Quota and rate limit checks are independent.
                            const [_quotaResult, _rateLimitResult] = await Promise.all([
                                TokenUsageService.checkQuota(userId),
                                TokenUsageService.checkRateLimit(userId),
                            ]);
                        }

                        // 4. Sanitize & Prepare Prompt
                        const sanitizedPrompt = this.sanitizePrompt(prompt);

                        // 5. Inject thoughtSignature if present (Critical for Gemini 3 function calling)
                        if (options?.thoughtSignature && Array.isArray(sanitizedPrompt) && sanitizedPrompt.length > 0) {
                            const lastContent = sanitizedPrompt[sanitizedPrompt.length - 1]!;
                            if (lastContent.parts.length > 0) {
                                const lastPartIdx = lastContent.parts.length - 1;
                                (lastContent.parts[lastPartIdx] as ContentPart).thoughtSignature = options.thoughtSignature;
                            }
                        }

                        // 6. Auto-detect high-fidelity media requirements for audio payloads
                        let hasAudio = false;
                        const contentsToCheck = Array.isArray(sanitizedPrompt)
                            ? sanitizedPrompt
                            : [{ parts: [{ text: sanitizedPrompt as string }] }];

                        for (const c of contentsToCheck as Content[]) {
                            if (c.parts) {
                                for (const p of c.parts) {
                                    if (('inlineData' in p && p.inlineData && p.inlineData.mimeType?.startsWith('audio/')) ||
                                        ('fileData' in p && (p as unknown as FileDataPart).fileData && (p as unknown as FileDataPart).fileData.mimeType?.startsWith('audio/'))) {
                                        hasAudio = true;
                                        break;
                                    }
                                }
                            }
                            if (hasAudio) break;
                        }

                        if (hasAudio && !mergedConfig.mediaResolution) {
                            mergedConfig.mediaResolution = 'MEDIA_RESOLUTION_HIGH';
                        }

                        const contents: Content[] = typeof sanitizedPrompt === 'string'
                            ? [{ role: 'user' as const, parts: [{ text: sanitizedPrompt }] }]
                            : sanitizedPrompt as Content[];
                        const backendConfig: Record<string, unknown> = {
                            ...mergedConfig,
                            systemInstruction,
                            tools,
                            toolConfig: options?.toolConfig,
                            safetySettings: options?.safetySettings || STANDARD_SAFETY_SETTINGS
                        };
                        headers = await this.prepareBackendRequestHeaders();
                        costReservationId = await this.reserveAgentStream(userId, modelName, false,
                            estimateAgentStreamCost(contents, systemInstruction, tools, modelName, backendConfig.maxOutputTokens), options);
                        const streamResult = await this.callBackendGenerateContentStream(contents, modelName, backendConfig, costReservationId, headers, internalSignal);
                        const reader = streamResult.stream.getReader();
                        while (!(await reader.read()).done) {
                            // Drain the stream so the backend response promise has the final text.
                        }
                        const result = await streamResult.response;

                        // 8. Track Usage
                        if (userId && result?.response?.usageMetadata) {
                            await TokenUsageService.trackUsage(
                                userId,
                                modelName,
                                result.response.usageMetadata.promptTokenCount || 0,
                                result.response.usageMetadata.candidatesTokenCount || 0
                            );
                        }

                        return result;
                    }, 0, 1000, internalSignal);
                });
            } catch (error) {
                if (costReservationId) {
                    try { await this.voidUnclaimedAgentStreamReservation(costReservationId); }
                    catch (releaseError) { logger.warn('[FirebaseIntelligenceService] Reservation release deferred to gateway recovery.', { operationId: costReservationId, releaseError }); }
                }
                if (internalSignal.aborted) {
                    if (internalSignal.reason === 'TIMEOUT') {
                        throw new AppException(AppErrorCode.TIMEOUT, `Request timed out after ${requestTimeout}ms`);
                    }
                    throw new AppException(AppErrorCode.CANCELLED, 'Request was cancelled by user');
                }
                throw error;
            } finally {
                if (timeoutId) {
                    clearTimeout(timeoutId);
                }
                if (externalAbortHandler && options?.signal) {
                    options.signal.removeEventListener('abort', externalAbortHandler);
                }
            }
        };

        const requestPromise = executeRequest();
        if (canCoalesce) this.activeRequests.set(cacheKey, requestPromise);
        // Attach a secondary .catch to the .finally() chain to suppress duplicate
        // UnhandledPromiseRejection — the error is already surfaced via the returned
        // requestPromise. This suppression is intentional, not a silent swallow.
        requestPromise.finally(() => {
            if (this.activeRequests.get(cacheKey) === requestPromise) {
                this.activeRequests.delete(cacheKey);
            }
        }).catch((err: unknown) => {
            // Error already propagated to caller; suppress secondary rejection on the
            // .finally() sub-chain to avoid duplicate UnhandledPromiseRejection events.
            logger.debug('[FirebaseIntelligenceService] Suppressed duplicate rejection on pool cleanup:', err);
        });

        return requestPromise;
    }

    /**
     * CORE: Raw generate content stream
     */
    async rawGenerateContentStream(
        prompt: string | Content[],
        modelOverride?: string,
        config?: GenerationConfig,
        systemInstruction?: string,
        tools?: Tool[],
        options?: {
            signal?: AbortSignal;
            safetySettings?: SafetySetting[];
            toolConfig?: ToolConfig;
            thoughtSignature?: string;
            timeout?: number;
            boardroomDispatchLeaseId?: string;
            boardroomAgentId?: string;
        }
    ): Promise<{ stream: ReadableStream<StreamChunk>; response: Promise<WrappedResponse> }> {
        const modelName = this.getModelName(modelOverride);
        const mergedConfig = { ...this.defaultConfig, ...config };

        // SAFETY: Extract non-generation fields that callers may have mixed into config.
        const streamConfigRecord = mergedConfig as Record<string, unknown>;
        if (!systemInstruction && typeof streamConfigRecord.systemInstruction === 'string') {
            systemInstruction = streamConfigRecord.systemInstruction as string;
        }
        if (!tools && Array.isArray(streamConfigRecord.tools)) {
            tools = streamConfigRecord.tools as Tool[];
        }
        // Legacy callers may place request options inside generation config.
        // Explicit request options take precedence.
        if (!options?.safetySettings && Array.isArray(streamConfigRecord.safetySettings)) {
            options = { ...options, safetySettings: streamConfigRecord.safetySettings as SafetySetting[] };
        }
        if (!options?.toolConfig && streamConfigRecord.toolConfig && typeof streamConfigRecord.toolConfig === 'object' && !Array.isArray(streamConfigRecord.toolConfig)) {
            options = { ...options, toolConfig: streamConfigRecord.toolConfig as ToolConfig };
        }
        delete streamConfigRecord.systemInstruction;
        delete streamConfigRecord.tools;
        delete streamConfigRecord.toolConfig;
        delete streamConfigRecord.safetySettings;

        const resolvedThinking = resolveModelThinkingConfig(modelName, streamConfigRecord.thinkingConfig);
        if (resolvedThinking === undefined) delete streamConfigRecord.thinkingConfig;
        else streamConfigRecord.thinkingConfig = resolvedThinking;

        // Create an internal AbortController for timeout if specified
        const timeoutController = new AbortController();
        let timeoutId: NodeJS.Timeout | number | undefined;
        let externalAbortHandler: (() => void) | undefined;

        // ISSUE-1367: same 25s→120s raise as the non-stream path — this timer
        // covers the entire stream (queue + pre-flight + tokens), and the
        // generateContentStream callable allows 300s server-side.
        const requestTimeout = options?.timeout ?? 120_000;
        if (requestTimeout > 0) {
            timeoutId = setTimeout(() => {
                timeoutController.abort('TIMEOUT');
            }, requestTimeout);
        }

        // Combine with user signal if provided
        if (options?.signal) {
            if (options.signal.aborted) {
                timeoutController.abort(options.signal.reason || 'CANCELLED');
            } else {
                externalAbortHandler = () => timeoutController.abort(options.signal?.reason || 'CANCELLED');
                options.signal.addEventListener('abort', externalAbortHandler, { once: true });
            }
        }

        const internalSignal = timeoutController.signal;
        let costReservationId: string | undefined;
        let headers: Record<string, string> | undefined;
        const cleanupRequestLifecycle = () => {
            if (timeoutId) {
                clearTimeout(timeoutId);
                timeoutId = undefined;
            }
            if (externalAbortHandler && options?.signal) {
                options.signal.removeEventListener('abort', externalAbortHandler);
                externalAbortHandler = undefined;
            }
        };

        try {
            await this.rateLimiter.acquire(300_000, internalSignal);
            const streamResult = await this.contentBreaker.execute(async () => {
                return this.withRetry(async () => {
                    if (internalSignal.aborted) {
                        if (internalSignal.reason === 'TIMEOUT') {
                            throw new AppException(AppErrorCode.TIMEOUT, `Request timed out after ${requestTimeout}ms`);
                        }
                        throw new AppException(AppErrorCode.CANCELLED, 'Request was cancelled by user');
                    }
                    await this.ensureInitialized();

                    // 1. Explicit mock mode is not a supported runtime path.
                    if (import.meta.env.VITE_INTELLIGENCE_MOCK_MODE === 'true') {
                        throw new AppException(AppErrorCode.INTERNAL_ERROR, 'VITE_INTELLIGENCE_MOCK_MODE=true is no longer supported. Configure live intelligence services.');
                    }

                    // 2. Quota & Rate Limit (Backend)
                    const userId = auth.currentUser?.uid;
                    if (!userId) throw new AppException(AppErrorCode.UNAUTHORIZED, 'User must be authenticated for this request.', { retryable: false });
                    // Header preparation and admission checks can run concurrently.
                    [headers] = await Promise.all([
                        this.prepareBackendRequestHeaders(),
                        TokenUsageService.checkQuota(userId),
                        TokenUsageService.checkRateLimit(userId),
                    ]);
                    internalSignal.throwIfAborted();

                    // 2. Sanitize & Prepare Prompt
                    const sanitizedPrompt = this.sanitizePrompt(prompt);

                    // 3. Inject thoughtSignature if present
                    if (options?.thoughtSignature && Array.isArray(sanitizedPrompt) && sanitizedPrompt.length > 0) {
                        const lastContent = sanitizedPrompt[sanitizedPrompt.length - 1]!;
                        if (lastContent.parts.length > 0) {
                            const lastPartIdx = lastContent.parts.length - 1;
                            (lastContent.parts[lastPartIdx] as ContentPart).thoughtSignature = options.thoughtSignature;
                        }
                    }

                    const contents: Content[] = typeof sanitizedPrompt === 'string'
                        ? [{ role: 'user' as const, parts: [{ text: sanitizedPrompt }] }]
                        : sanitizedPrompt as Content[];
                    const backendConfig: Record<string, unknown> = {
                        ...mergedConfig,
                        systemInstruction,
                        tools,
                        toolConfig: options?.toolConfig,
                        safetySettings: options?.safetySettings || STANDARD_SAFETY_SETTINGS
                    };
                    costReservationId = await this.reserveAgentStream(userId, modelName, true,
                        estimateAgentStreamCost(contents, systemInstruction, tools, modelName, backendConfig.maxOutputTokens), options);
                    return this.callBackendGenerateContentStream(contents, modelName, backendConfig, costReservationId, headers, internalSignal);
                }, 0, 1000, internalSignal);
            });
            return {
                stream: streamResult.stream,
                response: streamResult.response.finally(cleanupRequestLifecycle),
            };
        } catch (error) {
            cleanupRequestLifecycle();
            if (costReservationId) {
                try { await this.voidUnclaimedAgentStreamReservation(costReservationId); }
                catch (releaseError) { logger.warn('[FirebaseIntelligenceService] Reservation release deferred to gateway recovery.', { operationId: costReservationId, releaseError }); }
            }
            if (internalSignal.aborted) {
                if (internalSignal.reason === 'TIMEOUT') {
                    throw new AppException(AppErrorCode.TIMEOUT, `Request timed out after ${requestTimeout}ms`);
                }
                throw new AppException(AppErrorCode.CANCELLED, 'Request was cancelled by user');
            }
            throw error;
        }
    }

    /**
     * CORE: Generate content and return Result Object (Used by AIService)
     */
    async generateContent(
        prompt: string | Content[],
        modelOverride?: string,
        config?: GenerationConfig,
        systemInstruction?: string,
        tools?: Tool[],
        options?: { signal?: AbortSignal, safetySettings?: SafetySetting[], toolConfig?: ToolConfig, thoughtSignature?: string, timeout?: number, boardroomDispatchLeaseId?: string, boardroomAgentId?: string }
    ): Promise<GenerateContentResult> {
        logger.debug('[FirebaseIntelligenceService] generateContent request');

        return this.rawGenerateContent(prompt, modelOverride, config, systemInstruction, tools, options);
    }

    /**
     * CORE: Generate content stream(Used by AIService)
     */
    async generateContentStream(
        prompt: string | Content[],
        modelOverride?: string,
        config?: GenerationConfig,
        systemInstruction?: string,
        tools?: Tool[],
        options?: { signal?: AbortSignal, safetySettings?: SafetySetting[], toolConfig?: ToolConfig, thoughtSignature?: string, timeout?: number, boardroomDispatchLeaseId?: string, boardroomAgentId?: string }
    ): Promise<{ stream: ReadableStream<StreamChunk>, response: Promise<WrappedResponse> }> {
        return this.rawGenerateContentStream(prompt, modelOverride, config, systemInstruction, tools, options);
    }

    /**
     * HIGH LEVEL: Generate text with optional thinking budget and system instruction.
     * @see generators/HighLevelAPI.ts
     */
    async generateText(
        prompt: string | Part[],
        thinkingBudgetOrModelOrConfig?: number | string | Record<string, unknown>,
        systemInstructionOrConfig?: string | Record<string, unknown>
    ): Promise<string> {
        return hlGenerateText(this, prompt, thinkingBudgetOrModelOrConfig, systemInstructionOrConfig);
    }

    /**
     * HIGH LEVEL: Generate structured data from a prompt/parts and schema.
     * @see generators/HighLevelAPI.ts
     */
    async generateStructuredData<T>(
        promptOrOptions: string | Part[] | GenerateContentOptions,
        schemaOrConfig?: Schema | Record<string, unknown>,
        thinkingBudgetOrConfig?: number | Record<string, unknown>,
        systemInstruction?: string,
        modelOverride?: string
    ): Promise<T> {
        return hlGenerateStructuredData<T>(this, promptOrOptions, schemaOrConfig, thinkingBudgetOrConfig, systemInstruction, modelOverride);
    }

    /**
     * HIGH LEVEL: Multi-turn chat.
     * @see generators/HighLevelAPI.ts
     */
    async chat(
        history: ChatMessage[],
        newMessage: string,
        systemInstruction?: string
    ): Promise<string> {
        return hlChat(this, history, newMessage, systemInstruction);
    }

    /**
     * MULTIMODAL: Analyze an image (base64).
     * @see generators/HighLevelAPI.ts
     */
    async analyzeImage(
        prompt: string,
        imageBase64: string,
        mimeType: string = 'image/jpeg'
    ): Promise<string> {
        return hlAnalyzeImage(this, prompt, imageBase64, mimeType);
    }

    /**
     * MULTIMODAL: Analyze generic parts (Video, Audio, PDF).
     * @see generators/HighLevelAPI.ts
     */
    async analyzeMultimodal(
        prompt: string,
        parts: Part[]
    ): Promise<string> {
        return hlAnalyzeMultimodal(this, prompt, parts);
    }

    /**
     * ADVANCED: Grounding with Google Search.
     * @see generators/HighLevelAPI.ts
     */
    async generateGroundedContent(prompt: string, options?: { dynamicThreshold?: number; signal?: AbortSignal }): Promise<GenerateContentResult> {
        return hlGenerateGroundedContent(this, prompt, options);
    }

    /**
     * MULTIMODAL: Caption an image.
     * @see generators/HighLevelAPI.ts
     */
    async captionImage(image: string | ArrayBuffer, prompt: string = 'Describe this image in detail...'): Promise<string> {
        return hlCaptionImage(this, image, prompt);
    }

    /**
     * HIGH LEVEL: Analyze audio content.
     * @see generators/HighLevelAPI.ts
     */
    async analyzeAudio(audio: string | ArrayBuffer, prompt: string = 'Analyze this audio content in detail...'): Promise<string> {
        return hlAnalyzeAudio(this, audio, prompt);
    }

    /**
     * MULTIMODAL: Analyze a file URI (Gemini Files API).
     * @see generators/HighLevelAPI.ts
     */
    async analyzeFileURI(
        fileUri: string,
        mimeType: string,
        prompt: string = 'Analyze this document in detail...'
    ): Promise<string> {
        return hlAnalyzeFileURI(this, fileUri, mimeType, prompt);
    }

    /**
     * UTILITY: Parse JSON from Intelligence response, handling markdown code blocks.
     * @see generators/HighLevelAPI.ts
     */
    parseJSON<T = Record<string, unknown>>(text: string | undefined): T | Record<string, never> {
        return hlParseJSON<T>(text);
    }

    /**
     * ADVANCED: Live API for real-time bi-directional communication.
     * NOTE: Live API is not available in fallback mode (requires Firebase Autonomous SDK with App Check)
     */
    async getLiveModel(systemInstruction?: string): Promise<LiveGenerativeModel> {
        void systemInstruction;
        await this.ensureInitialized();
        throw new AppException(
            AppErrorCode.UNAUTHORIZED,
            'Browser-side Firebase AI Live API is disabled. Use a secured backend realtime gateway.',
            { retryable: false }
        );
    }

    /**
     * Browser-side direct video generation is disabled. Use
     * VideoGenerationService, which routes through the secured generateVideoV3
     * callable Cloud Function.
     */
    async generateVideo(options: GenerateVideoRequest & { 
        timeoutMs?: number; 
        onProgress?: (status: 'queued' | 'processing', attempt: number, maxAttempts: number) => void;
    }): Promise<string> {
        logger.warn('[FirebaseAI] Blocked browser-side direct video generation request.', {
            model: options.model || '(default)',
            promptLength: options.prompt?.length ?? 0,
        });
        throw new AppException(
            AppErrorCode.UNAUTHORIZED,
            'Client-side video generation is disabled. Use the secured generateVideoV3 Cloud Function gateway.',
            { retryable: false }
        );
    }

    /**
     * BATCHING: Embed multiple documents in parallel.
     * @see generators/EmbeddingGenerator.ts
     */
    async batchEmbedContents(
        contentsOrStrings: Content[] | string[],
        modelOverride?: string
    ): Promise<number[][]> {
        return embeddingBatchEmbed(this, contentsOrStrings, modelOverride);
    }

    /**
     * HIGH LEVEL: Generate image using Gemini 3 native image generation.
     * @see generators/ImageGenerator.ts
     */
    async generateImage(promptOrOptions: string | GenerateImageOptions, modelOverride?: string, configOverride?: GenerationConfig): Promise<string> {
        return imgGenerate(this, promptOrOptions, modelOverride, configOverride);
    }

    /**
     * TTS: Generate speech from text.
     * @see generators/SpeechGenerator.ts
     */
    async generateSpeech(
        text: string,
        voice: string = 'Kore',
        modelOverride?: string
    ): Promise<GenerateSpeechResponse> {
        return speechGenerate(this, text, voice, modelOverride);
    }

    /**
     * CORE: Embed content.
     * @see generators/EmbeddingGenerator.ts
     */
    async embedContent(options: { model: string; content: Content }): Promise<{ values: number[] }> {
        return embeddingEmbed(this, options);
    }

    public async ensureInitialized() {
        if (!this.isInitialized) {
            await this.bootstrap();
        }
        if (!this.model) {
            throw new AppException(AppErrorCode.INTERNAL_ERROR, 'Intelligence Service not properly initialized');
        }
    }

    public handleError(error: unknown): AppException {
        return toIntelligenceAppException(error);
    }

    public withRetry<T>(
        operation: () => Promise<T>,
        retries = 3,
        initialDelay = 1000,
        signal?: AbortSignal
    ): Promise<T> {
        return retryIntelligenceOperation(operation, error => this.handleError(error), retries, initialDelay, signal);
    }

    public sanitizePrompt(prompt: string | Content[]): string | Content[] {
        return sanitizeIntelligencePrompt(prompt);
    }

    /**
     * Get circuit state for monitoring (internal/admin use)
     */
    public getCircuitStates(): Record<string, string> {
        return {
            content: this.contentBreaker.getState(),
            media: this.mediaBreaker.getState(),
            aux: this.auxBreaker.getState()
        };
    }

    private static instance: FirebaseIntelligenceService;
    public static getInstance(): FirebaseIntelligenceService {
        if (!FirebaseIntelligenceService.instance) {
            FirebaseIntelligenceService.instance = new FirebaseIntelligenceService();
        }
        return FirebaseIntelligenceService.instance;
    }
}

export const firebaseAI = FirebaseIntelligenceService.getInstance();
