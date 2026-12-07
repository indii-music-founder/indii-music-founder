/* eslint-disable @typescript-eslint/no-explicit-any -- provider results arrive in several SDK and mock shapes */
/**
 * Reading an agent model call: relaying streamed tokens to progress, and wrapping the raw
 * result (stream response, SDK response or test mock) in one text / functionCalls / usage /
 * thoughtSignature shape for the agent loop.
 */
import type { AgentProgressCallback } from '@/services/agent/types';
import type { ContentPart, FunctionCallPart } from '@/shared/types/ai.dto';
import { logger } from '@/utils/logger';

/** Relay each streamed chunk's text to onProgress as a token event; a broken stream is logged, not thrown. */
export async function relayStreamTokens(stream: unknown, onProgress: AgentProgressCallback | undefined, agentId: string): Promise<void> {
    const streamIterator = {
        [Symbol.asyncIterator]: async function* () {
            const rawStream = stream as unknown;
            if (rawStream && typeof (rawStream as ReadableStream).getReader === 'function') {
                const reader = (rawStream as ReadableStream).getReader();
                try {
                    while (true) {
                        const { done, value } = await reader.read();
                        if (done) return;
                        yield value;
                    }
                } finally {
                    reader.releaseLock();
                }
            } else if (rawStream && typeof rawStream === 'object' && Symbol.asyncIterator in (rawStream as object)) {
                yield* rawStream as AsyncIterable<{ text: () => string }>;
            }
        }
    };

    try {
        for await (const value of streamIterator) {
            const chunkText = typeof value.text === 'function' ? value.text() : '';
            if (chunkText) {
                onProgress?.({ type: 'token', content: chunkText });
            }
        }
    } catch (streamError: unknown) {
        logger.warn(`[BaseAgent] Stream read interrupted in ${agentId}:`, streamError);
    }
}

/** Wrap a raw model result in the shape the agent loop reads. */
export function wrapAgentModelResult(result: any) {
    return {
        text: () => {
            if (typeof result.text === 'function') {
                try {
                    return result.text();
                } catch (_e) {
                    // Fallback to property access
                }
            }
            return (result as any).response?.text?.() || '';
        },
        functionCalls: () => {
            if (typeof result.functionCalls === 'function') {
                const calls = result.functionCalls();
                if (Array.isArray(calls)) return calls;
            }
            // Support mocked results or SDK results that provide a direct functionCalls helper
            const res = (result as any).response as { functionCalls?: () => Array<{ name: string; args: Record<string, unknown> }>; candidates?: Array<{ content?: { parts?: ContentPart[] } }> };
            if (res && typeof res.functionCalls === 'function') {
                const calls = res.functionCalls();
                return Array.isArray(calls) ? calls : [];
            }

            const candidates = res?.candidates;
            const parts = (candidates?.[0]?.content?.parts || []) as ContentPart[];
            return parts
                .filter((p): p is FunctionCallPart => !!p && typeof p === 'object' && 'functionCall' in p)
                .map((p) => p.functionCall);
        },
        usage: () => {
            if (typeof result.usage === 'function') {
                return result.usage();
            }
            return (result as any).response?.usageMetadata;
        },
        thoughtSignature: (() => {
            // Extract thoughtSignature from the last part of the response
            const parts = ((result as any).response?.candidates?.[0]?.content?.parts || []) as ContentPart[];
            for (const p of parts) {
                if (p.thoughtSignature) return p.thoughtSignature;
            }
            return undefined;
        })()
    };
}
