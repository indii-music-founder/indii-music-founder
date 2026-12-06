/**
 * The client side of the generateContentStream Cloud Function: its URL, the SSE
 * payload parsing, and the stream that turns backend chunks into StreamChunks and
 * one aggregated WrappedResponse. FirebaseIntelligenceService delegates here.
 */
import { auth } from '@/services/firebase';
import { AppErrorCode, AppException } from '@/shared/types/errors';
import { safeJsonParse } from '@/services/utils/json';
import { assertContentsWithinStreamBudget } from '@/services/intelligence/StreamPayloadGuard';
import { logger } from '@/utils/logger';
import type { Content, ContentPart, FunctionCallPart, GenerateContentResponse, StreamChunk, WebGroundingMetadata, WrappedResponse } from '@/shared/types/ai.dto';

export type BackendStreamPayload = {
    text?: string;
    functionCalls?: FunctionCallPart['functionCall'][];
    thoughtSignature?: string;
    complete?: boolean;
    grounding?: WebGroundingMetadata;
    candidates?: Array<{ content?: { parts?: ContentPart[] } }>;
    error?: {
        code?: string;
        message?: string;
        retryable?: boolean;
        category?: string;
        nextActions?: string[];
        retryAfterSeconds?: number;
        providerSubmitted?: boolean;
    };
};

const generationCapacityFromPayload = (
    payload: BackendStreamPayload | null,
): AppException | null => {
    if (payload?.error?.code !== 'GENERATION_CAPACITY_LIMITED') return null;

    const retryAfterSeconds = payload.error.retryAfterSeconds;
    return new AppException(
        AppErrorCode.GENERATION_CAPACITY_LIMITED,
        payload.error.message
            || 'Too many requests in the last minute. Please wait about 60 seconds and try again.',
        {
            retryable: payload.error.retryable === true,
            retryAfterMs: typeof retryAfterSeconds === 'number'
                ? retryAfterSeconds * 1000
                : undefined,
            reason: payload.error.category,
            context: {
                nextActions: payload.error.nextActions || ['retry_after_wait'],
                providerSubmitted: payload.error.providerSubmitted === true,
            },
        },
    );
};

const specialistUnavailableFromPayload = (
    payload: BackendStreamPayload | null,
): AppException | null => {
    if (payload?.error?.code !== 'SPECIALIST_UNAVAILABLE') return null;

    return new AppException(
        AppErrorCode.SPECIALIST_UNAVAILABLE,
        payload.error.message
            || 'This specialist is temporarily unavailable. Your request was not processed by another model.',
        {
            retryable: payload.error.retryable === true,
            reason: payload.error.category,
            context: {
                nextActions: payload.error.nextActions || ['retry_later'],
            },
        },
    );
};

const stripSseDataPrefix = (line: string): string | null => {
    const trimmed = line.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('data:')) {
        const data = trimmed.slice(5).trim();
        return data === '[DONE]' ? null : data;
    }
    return trimmed;
};

/**
 * ISSUE-1359: normalize mid-stream failures so undici engine internals
 * ("BodyStreamBuffer was aborted") never reach the user. A stream that dies
 * mid-body — server instance recycle, dropped connection, proxy timeout —
 * should surface as a clean retryable network error; an explicit caller
 * cancellation stays a cancellation.
 */
export const normalizeStreamInterruption = (error: unknown, signal?: AbortSignal): unknown => {
    if (error instanceof AppException) return error;

    const isDomAbort = typeof DOMException !== 'undefined'
        && error instanceof DOMException
        && (error.name === 'AbortError' || error.name === 'NetworkError');
    const message = error instanceof Error ? error.message : String(error);
    const isBodyStreamAbort = /aborted|body stream|BodyStreamBuffer|network|fetch failed|terminated/i.test(message);

    if (signal?.aborted) {
        if (signal.reason === 'TIMEOUT') {
            return new AppException(AppErrorCode.TIMEOUT, 'Request timed out.', { retryable: true });
        }
        return new AppException(AppErrorCode.CANCELLED, 'Request was cancelled.', { retryable: false });
    }

    if (isDomAbort || isBodyStreamAbort) {
        logger.warn('[FirebaseIntelligenceService] Stream interrupted mid-body; surfacing retryable network error.', {
            err_name: error instanceof Error ? error.name : typeof error,
            err_msg: message.slice(0, 200),
        });
        return new AppException(
            AppErrorCode.NETWORK_ERROR,
            'The response stream was interrupted. Please retry.',
            { retryable: true, originalError: message },
        );
    }

    return error;
};

const extractFunctionCalls = (payload: BackendStreamPayload): FunctionCallPart['functionCall'][] => {
    if (Array.isArray(payload.functionCalls)) return payload.functionCalls;
    const parts = payload.candidates?.flatMap(candidate => candidate.content?.parts || []) || [];
    return parts
        .filter((part): part is FunctionCallPart => !!part && typeof part === 'object' && 'functionCall' in part)
        .map(part => part.functionCall);
};

const extractText = (payload: BackendStreamPayload): string => {
    if (typeof payload.text === 'string') return payload.text;
    const parts = payload.candidates?.flatMap(candidate => candidate.content?.parts || []) || [];
    return parts
        .map(part => ('text' in part && typeof part.text === 'string' ? part.text : ''))
        .join('');
};

export function backendStreamUrl(): string {
    const projectId = auth.app?.options?.projectId || 'indii-music-founder';
    const isDev = import.meta.env.DEV;
    const useEmulator = import.meta.env.VITE_USE_FUNCTIONS_EMULATOR === 'true';
    
    if (isDev && useEmulator) {
        return `http://127.0.0.1:5001/${projectId}/us-central1/generateContentStream`;
    }
    return `https://us-central1-${projectId}.cloudfunctions.net/generateContentStream`;
}

export async function streamBackendGenerateContent(
    url: string,
    contents: Content[],
    modelName: string,
    config: Record<string, unknown>,
    costReservationId: string,
    headers: Record<string, string>,
    signal?: AbortSignal
): Promise<{ stream: ReadableStream<StreamChunk>; response: Promise<WrappedResponse> }> {
    // Mirror the server's 200K-char contents guard locally so oversized
    // requests fail here with a specific PAYLOAD_TOO_LARGE instead of an
    // opaque HTTP 413 INTERNAL_ERROR round trip (ERROR_LEDGER 2026-08-27).
    assertContentsWithinStreamBudget(contents, 'generateContentStream');
    const response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({ model: modelName, contents, config, costReservationId }),
        signal
    });

    if (!response.ok || !response.body) {
        const message = await response.text().catch(() => response.statusText);
        const specialistUnavailable = specialistUnavailableFromPayload(
            safeJsonParse(message) as BackendStreamPayload | null,
        );
        if (specialistUnavailable) throw specialistUnavailable;
        const generationCapacity = generationCapacityFromPayload(
            safeJsonParse(message) as BackendStreamPayload | null,
        );
        if (generationCapacity) throw generationCapacity;
        if (response.status === 413) {
            // The server's contents guard rejected the serialized request.
            // Name the actual failure instead of masking it as INTERNAL_ERROR.
            throw new AppException(AppErrorCode.PAYLOAD_TOO_LARGE,
                message || 'Request payload exceeded the backend size limit.',
                { retryable: false, context: { httpStatus: response.status } });
        }
        if (response.status === 429) {
            throw new AppException(AppErrorCode.QUOTA_EXCEEDED,
                message || 'Intelligence service quota exhausted. Please try again shortly.',
                { retryable: true, context: { httpStatus: 429 } });
        }
        if (response.status === 401 || response.status === 403) {
            throw new AppException(AppErrorCode.UNAUTHORIZED, message || 'Intelligence service authentication failed', { retryable: false });
        }
        throw new AppException(AppErrorCode.INTERNAL_ERROR, message || `Intelligence service failed with HTTP ${response.status}`);
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finalText = '';
    let groundingMetadata: WebGroundingMetadata | undefined;
    let receivedComplete = false;
    const chunks: StreamChunk[] = [];
    let resolveWrappedResponse!: (response: WrappedResponse) => void;
    let rejectWrappedResponse!: (error: unknown) => void;
    const wrappedResponsePromise = new Promise<WrappedResponse>((resolve, reject) => {
        resolveWrappedResponse = resolve;
        rejectWrappedResponse = reject;
    });

    const buildWrappedResponse = (): WrappedResponse => {
        const responsePayload: GenerateContentResponse = {
            candidates: [{
                ...(groundingMetadata ? { groundingMetadata } : {}),
                content: {
                    role: 'model',
                    parts: finalText ? [{ text: finalText }] : []
                }
            }],
            text: () => finalText,
            functionCalls: () => chunks.flatMap(chunk => chunk.functionCalls?.() || [])
        };

        return {
            response: responsePayload,
            text: () => finalText,
            functionCalls: () => chunks.flatMap(chunk => chunk.functionCalls?.() || []),
            usage: () => undefined,
            thoughtSignature: chunks.find(chunk => chunk.thoughtSignature)?.thoughtSignature
        };
    };

    const STREAM_CHUNK_IDLE_TIMEOUT_MS = 45_000;
    const readNextWithWatchdog = async (): Promise<ReadableStreamReadResult<Uint8Array>> => {
        if (signal?.aborted) {
            throw new DOMException(
                typeof signal.reason === 'string' ? signal.reason : 'Aborted',
                'AbortError',
            );
        }
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        try {
            return await Promise.race([
                reader.read(),
                new Promise<never>((_resolve, reject) => {
                    idleTimer = setTimeout(() => {
                        void reader.cancel('IDLE_TIMEOUT').catch(() => {});
                        reject(new AppException(
                            AppErrorCode.TIMEOUT,
                            `The response stream stalled with no data for ${STREAM_CHUNK_IDLE_TIMEOUT_MS}ms`,
                            { retryable: true },
                        ));
                    }, STREAM_CHUNK_IDLE_TIMEOUT_MS);
                }),
            ]);
        } finally {
            if (idleTimer !== undefined) clearTimeout(idleTimer);
        }
    };

    const transformedStream = new ReadableStream<StreamChunk>({
        async start(controller) {
            const onAbort = () => {
                void reader.cancel(signal?.reason ?? 'ABORTED').catch(() => {});
            };
            if (signal) {
                if (signal.aborted) {
                    onAbort();
                } else {
                    signal.addEventListener('abort', onAbort, { once: true });
                }
            }
            try {
                while (!receivedComplete) {
                    const { done, value } = await readNextWithWatchdog();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop() || '';

                    for (const line of lines) {
                        if (!line.trim()) continue;
                        const jsonLine = stripSseDataPrefix(line);
                        if (!jsonLine) continue;
                        const parsed = safeJsonParse(jsonLine) as BackendStreamPayload | null;
                        if (!parsed) continue;
                        // ISSUE-1688: stop reading immediately once the server signals
                        // stream completion so lingering HTTP/2 keep-alive sockets cannot
                        // stall reader.read() until the 120s request timeout fires.
                        if (parsed.complete === true) {
                            receivedComplete = true;
                            break;
                        }
                        const specialistUnavailable = specialistUnavailableFromPayload(parsed);
                        if (specialistUnavailable) throw specialistUnavailable;
                        if (parsed.grounding) {
                            groundingMetadata = { ...groundingMetadata, ...parsed.grounding };
                        }
                        const text = extractText(parsed);
                        finalText += text;
                        const chunk: StreamChunk = {
                            text: () => text,
                            functionCalls: () => extractFunctionCalls(parsed),
                            thoughtSignature: parsed.thoughtSignature
                        };
                        chunks.push(chunk);
                        controller.enqueue(chunk);
                    }
                }
                if (receivedComplete) {
                    void reader.cancel().catch(() => {});
                }
                if (!receivedComplete && buffer.trim()) {
                    const jsonLine = stripSseDataPrefix(buffer);
                    const parsed = jsonLine ? safeJsonParse(jsonLine) as BackendStreamPayload | null : null;
                    if (parsed) {
                        if (parsed.complete === true) { receivedComplete = true; }
                        else {
                            const specialistUnavailable = specialistUnavailableFromPayload(parsed);
                            if (specialistUnavailable) throw specialistUnavailable;
                            if (parsed.grounding) {
                                groundingMetadata = { ...groundingMetadata, ...parsed.grounding };
                            }
                            const text = extractText(parsed);
                            finalText += text;
                            const chunk: StreamChunk = {
                                text: () => text,
                                functionCalls: () => extractFunctionCalls(parsed),
                                thoughtSignature: parsed.thoughtSignature
                            };
                            chunks.push(chunk);
                            controller.enqueue(chunk);
                        }
                    }
                }
                if (!receivedComplete) throw new AppException(AppErrorCode.NETWORK_ERROR, 'Response ended before billing settlement completed.', { retryable: true });
                controller.close();
                const finalResponse = buildWrappedResponse();
                logger.debug(`[FirebaseIntelligenceService] Stream completed with ${finalResponse.functionCalls()?.length ?? 0} function calls`);
                resolveWrappedResponse(finalResponse);
            } catch (error) {
                // ISSUE-1359: a stream that dies mid-body (server instance
                // recycle, network drop, proxy timeout) surfaces undici's
                // raw "BodyStreamBuffer was aborted" DOMException. That raw
                // engine text leaked into Boardroom verdicts as a confusing
                // "system error" instead of a clean, retryable message.
                // Normalize stream-interruption errors here so the agent
                // never renders undici internals to the user.
                const normalized = normalizeStreamInterruption(error, signal);
                try { controller.error(normalized); } catch { /* cancellation already closed controller */ }
                rejectWrappedResponse(normalized);
            } finally {
                if (signal) {
                    signal.removeEventListener('abort', onAbort);
                }
            }
        },
        async cancel(reason) {
            await reader.cancel(reason);
        }
    });

    return { stream: transformedStream, response: wrappedResponsePromise };
}
