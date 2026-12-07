/**
 * AgentService base layer: run state, the orchestration components, response application,
 * the autoraters, and the send options, attachment manifests and boardroom limits the flows share.
 */
import { logger } from '@/utils/logger';
import { v4 as uuidv4 } from 'uuid';
import type { AgentMessage, AgentThought } from '@/core/store';
import { ContextPipeline } from '@/services/agent/components/ContextPipeline';
import { AgentOrchestrator } from '@/services/agent/components/AgentOrchestrator';
import { AgentExecutor } from '@/services/agent/components/AgentExecutor';
import {
    type AgentResponse,
} from '@/services/agent/types';
import { agentRegistry } from '@/services/agent/registry';

import { compressStreamImageAttachments } from '@/services/intelligence/StreamPayloadGuard';
import { moduleImportCache } from '@/services/agent/ModuleImportCache';
import { importWithRetry } from '@/utils/dynamicImport';
import {
    finalizePersonaAgentResponse,
    type PersonaAgentResponseFinalizer,
} from '@/services/persona/PersonaAgentResponseService';
import {
    PERSONA_RESPONSE_METADATA_KEY,
    getPersonaResponseMetadata,
} from '@/services/persona/PersonaResponseMetadata';
import { isTrivialInput } from '@/services/agent/utils/trivialInput';
import { appendRunMessage } from '@/services/agent/runSessionMessages';
import { MeetingRoomOrchestrator } from '@/services/agent/orchestration/MeetingRoomOrchestrator';
import { liveConversationService } from '@/services/intelligence/LiveConversationService';
import { buildGalleryManifestEntries } from '@/services/agent/galleryAssets';

/**
 * Per-send options. `conversationModeOverride` + `targetOverride` exist for
 * remote-originated sends: the phone picks Boardroom / Department / Direct +
* agent in ITS UI, and without an explicit override the run silently followed
 * whatever mode the desktop Studio happened to be sitting in.
 */
export interface AgentSendOptions {
    source?: 'desktop' | 'mobile-remote' | 'background' | 'api';
    originalBrief?: string;
    /** Remote mode selection; validated against the three concrete T1 modes before use. */
    conversationModeOverride?: 'boardroom' | 'department' | 'direct';
    /** Agent (direct) or department id chosen by the remote sender. */
    targetOverride?: string;
    /** Explicit Meeting Room session ID to dispatch into. */
    meetingRoomSessionId?: string;
}

/** Attachment payload accepted by agent orchestration flows. */
export interface AgentAttachment {
    mimeType: string;
    base64: string;
    filename?: string;
}

/** Guard so a malformed relay payload can never select an execution path. */
export function resolveRemoteConversationMode(raw: unknown): AgentSendOptions['conversationModeOverride'] | undefined {
    return raw === 'boardroom' || raw === 'department' || raw === 'direct' ? raw : undefined;
}

export const MAX_ASSET_PROMPT_CHARS = 200;
export const BOARDROOM_SWARM_CHUNK_SIZE = 3;
export const MAX_PRIOR_CONTEXT_CHARS = 2000;

export function buildBoardroomAssetManifest(
    attachments: AgentAttachment[],
    uploadedImages: readonly { prompt?: string; id: string }[] | undefined,
    generatedHistory: Parameters<typeof buildGalleryManifestEntries>[0],
) {
    return [
        ...buildAttachmentManifestEntries(attachments, 'attached to this message; you can see its pixels', 'attached to this message'),
        ...(uploadedImages ?? []).map((asset, index) => ({
            alias: `upload-${index}`,
            type: 'image',
            name: (asset.prompt || asset.id).slice(0, MAX_ASSET_PROMPT_CHARS),
        })),
        ...buildGalleryManifestEntries(generatedHistory),
    ];
}

/**
 * Formats attached files into Boardroom asset manifest entries preserving original index aliases.
 */
export function buildAttachmentManifestEntries(
    attachments: AgentAttachment[],
    imageSourceLabel: string,
    defaultSourceLabel: string
) {
    return attachments.map((attachment, index) => {
        const mimeType = attachment.mimeType || 'application/octet-stream';
        const type = mimeType.startsWith('image/')
            ? 'image'
            : mimeType.startsWith('audio/')
                ? 'audio'
                : 'file';
        return {
            alias: `attachment-${index}`,
            type,
            ...(attachment.filename ? { name: attachment.filename.slice(0, 200) } : {}),
            mimeType,
            source: type === 'image' ? imageSourceLabel : defaultSourceLabel,
        };
    });
}

/**
 * Builds a synthetic non-empty prompt when the user sends attachments with no message text.
 */
export function buildAttachmentFallbackPrompt(attachments?: AgentAttachment[]): string {
    if (!attachments || attachments.length === 0) {
        return '';
    }
    const descriptions = attachments.map((att, index) => {
        const mimeType = att.mimeType || 'application/octet-stream';
        const kind = mimeType.startsWith('audio/')
            ? 'audio track'
            : mimeType.startsWith('image/')
                ? 'image'
                : 'file';
        const label = att.filename ? `"${att.filename}"` : `#${index + 1}`;
        return `${kind} ${label} (${mimeType})`;
    });
    return `The user shared ${descriptions.join(', ')} with no accompanying text. Acknowledge what they attached and help them with it.`;
}

/** Base of the AgentService layers; see AgentService for the public entry points. */
export abstract class AgentServiceCore {
    protected abstract sendMessage(text: string, attachments?: AgentAttachment[], forcedAgentId?: string, options?: AgentSendOptions): Promise<'queued' | void>;

    protected isProcessing = false;

    /**
     * True while a run is active. Callers that need to distinguish accepted
     * from queued work must use sendMessage()'s explicit return disposition;
     * this mutable snapshot is only for preflight UI/dispatch guards.
     */
    get isAgentBusy(): boolean {
        return this.isProcessing;
    }

    /**
     * Bounded FIFO queue for messages typed while a previous run is still
     * finishing in the background (its timeout fired but the flow kept
     * executing). Queued messages are dispatched in order when the run
     * settles — otherwise the timeout isolation change would silently drop
     * user input for up to a full run duration. This was a single slot, which
     * silently discarded every queued message except the most recent one.
     */
    protected static readonly MAX_PENDING_SENDS = 25;

    protected pendingSends: {
        text: string;
        attachments?: AgentAttachment[];
        forcedAgentId?: string;
        options?: AgentSendOptions;
    }[] = [];

    protected isWarmedUp = false;

    protected contextPipeline: ContextPipeline;
    protected orchestrator: AgentOrchestrator;
    protected executor: AgentExecutor;
    protected meetingRoomOrchestrator: MeetingRoomOrchestrator;

    protected useStoreCache?: typeof import('@/core/store').useStore;

    protected async getStore(): Promise<typeof import('@/core/store').useStore> {
        if (!this.useStoreCache) {
            const { useStore } = await moduleImportCache.import('@/core/store', () => import('@/core/store'));
            this.useStoreCache = useStore;
        }
        return this.useStoreCache;
    }

    constructor(
        protected readonly personaResponseFinalizer: PersonaAgentResponseFinalizer = finalizePersonaAgentResponse,
    ) {
        // Components initialized. Agents are auto-registered in AgentRegistry singleton.
        this.contextPipeline = new ContextPipeline();
        this.orchestrator = new AgentOrchestrator();
        this.executor = new AgentExecutor(agentRegistry);
        this.meetingRoomOrchestrator = new MeetingRoomOrchestrator({
            executor: this.executor,
            orchestrator: this.orchestrator,
            appendRunMessage,
            notifyLiveConversationIfActive: (agentId, msgText, resId) => this.notifyLiveConversationIfActive(agentId, msgText, resId),
            applyCompletedResponse: (agentId, question, resId, res, updateFn, getMsgFn, extra) =>
                this.applyCompletedResponse(agentId, question, resId, res, updateFn, getMsgFn, extra),
        });
    }

    protected async applyCompletedResponse(
        agentId: string,
        question: string,
        responseId: string,
        response: AgentResponse,
        updateAgentMessage: (id: string, updates: Partial<AgentMessage>) => void,
        getCurrentMessage: () => AgentMessage | undefined,
        additionalUpdates: Partial<AgentMessage> = {},
    ): Promise<string> {
        const finalized = await this.personaResponseFinalizer({
            agentId,
            question,
            responseId,
            response,
        });

        const currentMetadata = getCurrentMessage()?.metadata;
        const initialUpdate: Partial<AgentMessage> = {
            ...additionalUpdates,
            text: finalized.text,
            thoughtSignature: response.thoughtSignature,
            ...(finalized.tracking ? {
                metadata: {
                    ...(currentMetadata || {}),
                    [PERSONA_RESPONSE_METADATA_KEY]: finalized.tracking,
                },
            } : {}),
        };
        updateAgentMessage(responseId, initialUpdate);

        if (finalized.tracking && finalized.measurementRecorded) {
            void finalized.measurementRecorded.then((recorded) => {
                const latestMessage = getCurrentMessage();
                const latestTracking = getPersonaResponseMetadata(latestMessage?.metadata);
                if (latestTracking?.responseId !== responseId) return;

                updateAgentMessage(responseId, {
                    metadata: {
                        ...(latestMessage?.metadata || {}),
                        [PERSONA_RESPONSE_METADATA_KEY]: {
                            ...latestTracking,
                            measurementStatus: recorded ? 'recorded' : 'failed',
                        },
                    },
                });
            }).catch((error) => {
                logger.warn('[AgentService] Persona measurement status could not be persisted.', {
                    agentId,
                    reason: error instanceof Error ? error.name : 'unknown',
                });
            });
        }

        this.notifyLiveConversationIfActive(agentId, finalized.text, responseId);
        return finalized.text;
    }

    protected notifyLiveConversationIfActive(agentId: string, text: string, responseId: string): void {
        try {
            void liveConversationService.notifyAgentResponse(agentId, text, responseId);
        } catch (error) {
            logger.warn('[AgentService] Failed to notify live conversation of agent response', {
                agentId,
                responseId,
                error: error instanceof Error ? error.message : String(error),
            });
        }
    }

    static isTrivialInput(text: string): boolean {
        return isTrivialInput(text);
    }

    /**
     * Returns an instant, zero-latency greeting string without any LLM call.
     * Incorporates time-of-day awareness and session absence context.
     *
     * @param agentId - The ID of the responding agent.
     * @param seatedAgentNames - Comma-separated names of agents seated (boardroom only).
     * @param mode - Current conversation mode for context framing.
     * @param lastMessageTimestamp - Optional timestamp of previous message to detect absence/return.
     */
    static buildInstantGreeting(
        agentId: string,
        seatedAgentNames?: string,
        mode?: string,
        lastMessageTimestamp?: number
    ): string {
        const agentName = agentRegistry.get(agentId)?.name || 'indii Conductor';
        const hour = new Date().getHours();
        const timeOfDay = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
        
        const isReturning = !lastMessageTimestamp || (Date.now() - lastMessageTimestamp > 2 * 60 * 60 * 1000);

        if (mode === 'boardroom' && seatedAgentNames) {
            if (isReturning) {
                return `${timeOfDay}! Good to have you back at the table. Seated today: **${seatedAgentNames}**. What's our agenda?`;
            }
            return `Hey! The board is assembled: **${seatedAgentNames}**. What would you like us to tackle?`;
        }

        if (isReturning) {
            return `${timeOfDay}! Good to hear from you — ${agentName} ready. What are we working on today?`;
        }

        const activeReplies = [
            `Hey! ${agentName} right here — what's next?`,
            `Right here! What do you need?`,
            `Hey! Let's keep moving — what are we tackling?`,
        ];
        return activeReplies[agentId.length % activeReplies.length]!;
    }

    protected sanitizeBoardroomUtterance(text: string): string {
        const systemicDelimiters = [
            /\(SYSTEM NOTE\):/g,
            /\[SEATED_AGENTS\]:/g,
            /\(PRIOR CONTEXT\):/g,
            /<<<SYSTEM_ORCHESTRATION>>>/g,
        ];
        return systemicDelimiters.reduce(
            (sanitized, pattern) => sanitized.replace(pattern, '[REDACTED_SPOOF]'),
            text,
        );
    }

    protected async addSystemMessage(text: string): Promise<void> {
        const useStore = await this.getStore();
        const state = useStore.getState();
        const msg = { id: uuidv4(), role: 'system' as const, text, timestamp: Date.now() };
        if (state.conversationMode === 'boardroom') {
            state.addAgentMessage(msg);
        } else {
            state.addAgentMessage(msg);
        }
    }

    protected redactPII(text: string): string {
        const creditCardRegex = /\b(?:\d[ -]*?){13,16}\b/g;
        const passwordRegex = /(password(?:\s+is)?[:\s=]+)([^\s.,;!]+)/gi;

        let redacted = text.replace(creditCardRegex, (match) => {
            if (match.replace(/\D/g, '').length < 13) return match;
            return '[REDACTED_CREDIT_CARD]';
        });

        redacted = redacted.replace(passwordRegex, (match, prefix, _value) => {
            return `${prefix}[REDACTED_PASSWORD]`;
        });

        return redacted;
    }

    protected createProgressHandler(
        useStore: Awaited<ReturnType<AgentServiceCore['getStore']>>,
        resId: string,
        checkLive: (isLiveFn: () => boolean) => boolean,
        appendText: (delta: string) => void,
        getText: () => string,
        findMessage: () => AgentMessage | undefined,
    ) {
        return (event: { type: string; content?: string; toolName?: string }, isLive: () => boolean) => {
            if (!checkLive(isLive)) return;
            if (event.type === 'token' && event.content) {
                appendText(event.content);
                useStore.getState().updateAgentMessage(resId, { text: getText() });
                return;
            }
            if (event.type === 'thought' || event.type === 'tool' || event.type === 'tool_result') {
                const currentMsg = findMessage();
                if (!currentMsg) return;
                const newThought: AgentThought = {
                    id: uuidv4(),
                    text: event.content || '',
                    timestamp: Date.now(),
                    type: event.type as AgentThought['type'],
                    ...(event.toolName && (event.type === 'tool' || event.type === 'tool_result')
                        ? { toolName: event.toolName }
                        : {}),
                };
                useStore.getState().updateAgentMessage(resId, {
                    thoughts: [...(currentMsg.thoughts || []), newThought],
                });
            }
        };
    }

    /**
     * Executes the MultiTurnAutorater post-completion to evaluate the conversation quality.
     * High-quality traces will automatically be registered for future fine-tuning.
     */
    protected async triggerAutorater(userId: string, agentId: string, traceId: string, _isBoardroomMode: boolean): Promise<void> {
        try {
            const useStore = await this.getStore();
            const state = useStore.getState();
            const history = state.agentHistory;
            
            // Extract the last 10 messages for context evaluation
            const recentMessages = history
                .slice(-10)
                .map(m => ({
                    role: (m.role === 'user' || m.role === 'model' || m.role === 'system') ? m.role : 'system',
                    content: m.text || ''
                }));

            const { MultiTurnAutorater } = await importWithRetry(() => import('@/services/agent/governance/MultiTurnAutorater'));
            
            // Fire-and-forget evaluation to not block the user interface
            await MultiTurnAutorater.evaluateAndRegister(
                userId,
                // eslint-disable-next-line @typescript-eslint/no-explicit-any
                agentId as any,
                traceId,
                recentMessages,
                "Fulfill the user's creative and technical requests efficiently without looping.",
                [
                    "Adhere strictly to the requested schema or output format",
                    "Do not ask unnecessary clarifying questions if context is sufficient",
                    "Use tools correctly and interpret tool outputs properly"
                ]
            );
        } catch (e) {
            logger.warn('[AgentService] Post-completion autorater failed:', e);
        }
    }

    /**
     * Phase 3: Visual Output Autorater — fires after any image-producing tool completes.
     * Compares the generated image against the user's original brief, scores adherence,
     * and dispatches corrective prompts if the score falls below threshold.
     *
     * Hard cap: MAX_CORRECTION_ATTEMPTS per image to prevent runaway loops.
     */
    protected async triggerVisualAutorater(
        originalBrief: string,
        agentId: string,
        responseId: string,
        runSessionId: string | null,
        userMessageId: string
    ): Promise<void> {
        try {
            const { VisualOutputAutorater, visualToolOutput } = await importWithRetry(() => import('@/services/agent/governance/VisualOutputAutorater'));
            const useStore = await this.getStore();
            const state = useStore.getState();
            if ((state.activeSessionId ?? null) !== runSessionId) return;

            const message = (state.agentHistory as AgentMessage[]).find(item => item.id === responseId);
            const lastImageResult = message?.thoughts?.slice().reverse().find(thought =>
                thought.type === 'tool_result' && VisualOutputAutorater.isImageTool(thought.toolName ?? ''));
            const output = lastImageResult && visualToolOutput(lastImageResult);
            if (!output) return;

            const traceId = `visual-${responseId}`;
            const originalImageId = this.getVisualAutoraterRetryKey(agentId, originalBrief);
            if (VisualOutputAutorater.hasReachedCap(originalImageId)) return;

            const artifact = state.generatedHistory?.find(item => item.id === output.id && item.type === 'image');
            const url = [artifact?.url, output.url, artifact?.storageUri].find(candidate =>
                candidate && !candidate.includes('[elided ') && /^(?:data:image\/|https?:|blob:|gs:)/i.test(candidate));
            if (!url) return;

            const { fetchAsBase64 } = await importWithRetry(() => import('@/services/storage/safeStorageFetch'));
            const { base64, mimeType: sourceMimeType } = await fetchAsBase64(url);
            if (!base64 || !sourceMimeType.startsWith('image/')) return;
            const [image] = await compressStreamImageAttachments([{ base64, mimeType: sourceMimeType }]);
            if (!image) return;
            const { base64: imageBytes, mimeType } = image;

            const input = {
                imageBytes,
                originalBrief,
                agentId,
                traceId,
                originalImageId,
                mimeType
            };

            const score = await VisualOutputAutorater.evaluateImage(input);

            if (!score) {
                logger.warn(`[AgentService] Visual autorater returned null score for ${traceId}`);
                // Log audit even on null score (evaluation failure)
                await VisualOutputAutorater.logAuditRecord(input, null, false, VisualOutputAutorater.getAttemptCount(originalImageId));
                return;
            }

            const passed = VisualOutputAutorater.doesPass(score);

            // Log to Firestore audit trail
            const attemptNumber = VisualOutputAutorater.getAttemptCount(originalImageId) + 1;
            await VisualOutputAutorater.logAuditRecord(input, score, passed, attemptNumber);

            if (passed) {
                logger.info(
                    `[AgentService] Visual autorater PASSED: subject=${score.subjectMatch}, scene=${score.sceneMatch}, trace=${traceId}`
                );
                return;
            }

            const current = useStore.getState();
            if ((current.activeSessionId ?? null) !== runSessionId ||
                current.agentHistory.slice().reverse().find(item => item.role === 'user')?.id !== userMessageId) return;

            VisualOutputAutorater.recordAttempt(originalImageId);

            if (VisualOutputAutorater.hasReachedCap(originalImageId)) {
                // Cap reached — surface manual review message
                logger.warn(`[AgentService] Visual autorater: cap reached after ${attemptNumber} attempts for ${originalImageId}`);

                const manualReviewMsg = {
                    id: uuidv4(),
                    role: 'system' as const,
                    text: `**Image correction stopped for manual review** — The autorater could not reach a passing score after ${attemptNumber} self-correction attempts, so no more automatic regenerations will run for this brief. Remaining gaps: ${score.gapsFound}. Next step: revise the prompt manually or accept the latest image with those limitations.`,
                    timestamp: Date.now(),
                };

                current.addAgentMessage(manualReviewMsg);
                return;
            }

            // Dispatch corrective prompt to the producing agent
            logger.info(
                `[AgentService] Visual autorater FAILED (attempt ${attemptNumber}): dispatching correction. Gaps: ${score.gapsFound}`
            );

            const correctiveMessage = `[Visual Autorater Correction ${attemptNumber}/${VisualOutputAutorater.MAX_CORRECTION_ATTEMPTS}] The previously generated image did not match the brief. Remaining gaps: ${score.gapsFound}. Regenerate one corrected image using these corrections: ${score.correctivePrompt}. Original brief: "${originalBrief}"`;

            // Re-enter sendMessage to trigger a corrective generation
            await this.sendMessage(correctiveMessage, undefined, agentId, { source: 'background', originalBrief });
        } catch (error) {
            logger.error('[AgentService] Visual autorater failed:', error);
        }
    }

    protected getVisualAutoraterRetryKey(agentId: string, originalBrief: string): string {
        let hash = 0;
        const normalizedBrief = originalBrief.trim().toLowerCase();

        for (let i = 0; i < normalizedBrief.length; i += 1) {
            hash = ((hash << 5) - hash) + normalizedBrief.charCodeAt(i);
            hash |= 0;
        }

        return `${agentId}:${Math.abs(hash).toString(36)}`;
    }
}
