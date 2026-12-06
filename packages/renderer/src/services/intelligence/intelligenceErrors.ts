/**
 * Error mapping, retry with backoff, and prompt sanitizing for the intelligence
 * service. FirebaseIntelligenceService's handleError, withRetry and sanitizePrompt
 * delegate here.
 */
import { AppErrorCode, AppException } from '@/shared/types/errors';
import { InputSanitizer } from '@/services/intelligence/utils/InputSanitizer';
import { normalizeStreamInterruption } from '@/services/intelligence/backendGenerateContentStream';
import { secureRandomInt } from '@/utils/crypto-random';
import { logger } from '@/utils/logger';
import type { Content } from '@/shared/types/ai.dto';

export function toIntelligenceAppException(error: unknown): AppException {
    if (error instanceof AppException) return error;
    const msg = error instanceof Error ? error.message : String(error);

    // Cancellation ends this attempt; never resubmit work after an abort.
    if ((error instanceof Error && error.name === 'AbortError') || msg.includes('aborted') || msg.includes('signal is aborted') || msg.includes('AbortError')) {
        return new AppException(
            AppErrorCode.CANCELLED,
            'Request was cancelled.',
            { retryable: false }
        );
    }

    // Handle Firebase Installations API specific errors (missing API config)
    if (msg.includes('Installations') || msg.includes('installations')) {
        return new AppException(
            AppErrorCode.INTERNAL_ERROR,
            'Firebase Installations API is disabled or restricted. Please enable it in Google Cloud Console.',
            { originalError: msg }
        );
    }

    const lowerMsg = msg.toLowerCase();
    if (
        lowerMsg.includes('permission-denied') ||
        lowerMsg.includes('permission_denied') ||
        lowerMsg.includes('app-check-token') ||
        lowerMsg.includes('unauthorized')
    ) {
        return new AppException(AppErrorCode.UNAUTHORIZED, 'Verification Failed (App Check/Auth)', { retryable: false });
    }
    if (msg.includes('Recaptcha')) {
        return new AppException(AppErrorCode.UNAUTHORIZED, 'Client Verification Failed (ReCaptcha)');
    }

    // Detailed Quota & Rate Limit Mapping
    if (msg.includes('quota') || msg.includes('resource-exhausted')) {
        return new AppException(AppErrorCode.QUOTA_EXCEEDED, 'Quota Exceeded');
    }
    if (msg.includes('429') || lowerMsg.includes('rate limit')) {
        return new AppException(AppErrorCode.RATE_LIMITED, 'Rate Limit Exceeded', { retryable: true });
    }

    // Service Availability
    if (msg.includes('503') || msg.includes('500') || lowerMsg.includes('service unavailable') || lowerMsg.includes('overloaded') || lowerMsg.includes('internal error')) {
        return new AppException(AppErrorCode.NETWORK_ERROR, 'Intelligence Service Temporarily Unavailable or Internal Error', { retryable: true });
    }

    // Backend/provider API errors — check HTTP status code directly
    const httpStatus = (error as { status?: number })?.status;
    if (httpStatus === 404) {
        return new AppException(
            AppErrorCode.INTERNAL_ERROR,
            'Model Not Found — the requested model is not available on this API endpoint. Check model configuration.',
            { retryable: false, originalError: msg }
        );
    }
    if (httpStatus === 400) {
        return new AppException(
            AppErrorCode.INTERNAL_ERROR,
            `Bad Request — invalid model or request configuration. ${msg}`,
            { retryable: false, originalError: msg }
        );
    }
    if (httpStatus === 429) {
        return new AppException(AppErrorCode.RATE_LIMITED, 'Rate Limit Exceeded', { retryable: true });
    }
    if (httpStatus === 503 || httpStatus === 500) {
        return new AppException(AppErrorCode.NETWORK_ERROR, 'Intelligence Service Temporarily Unavailable', { retryable: true });
    }

    return new AppException(AppErrorCode.INTERNAL_ERROR, `Intelligence Service Failure: ${msg}`, { retryable: false });
}

export async function retryIntelligenceOperation<T>(
    operation: () => Promise<T>,
    toException: (error: unknown) => AppException,
    retries = 3,
    initialDelay = 1000,
    signal?: AbortSignal
): Promise<T> {
    let lastError: unknown;

    for (let attempt = 0; attempt <= retries; attempt++) {
        try {
            if (signal?.aborted) {
                throw normalizeStreamInterruption(new Error('Request aborted before submission'), signal);
            }
            return await operation();
        } catch (error: unknown) {
            lastError = error;

            if (signal?.aborted) {
                throw normalizeStreamInterruption(new Error('Request aborted'), signal);
            }

            const appException = toException(error);
            // Specialist availability is manually retryable, but automatic
            // retries could resubmit a prompt after the provider accepted it
            // and failed before the first chunk. Preserve the user's request
            // for an explicit retry instead of risking duplicate spend/work.
            const isRetryable = appException.details?.retryable
                && appException.code !== AppErrorCode.CANCELLED
                && appException.code !== AppErrorCode.SPECIALIST_UNAVAILABLE
                && appException.code !== AppErrorCode.GENERATION_CAPACITY_LIMITED;

            if (attempt < retries && isRetryable) {
                // Exponential backoff with jitter
                const backoff = (initialDelay * Math.pow(2, attempt)) + secureRandomInt(0, 200);
                const waitTime = Math.min(backoff, 15000); // Absolute cap at 15s

                logger.warn(`[FirebaseIntelligenceService] Transient error, retrying in ${Math.round(waitTime)}ms... (Attempt ${attempt + 1}/${retries})`);

                await new Promise<void>((resolve, reject) => {
                    let settled = false;
                    const handleAbort = () => {
                        if (settled) return;
                        settled = true;
                        clearTimeout(timer);
                        signal?.removeEventListener('abort', handleAbort);
                        reject(normalizeStreamInterruption(new Error('Request aborted during backoff'), signal));
                    };
                    const timer = setTimeout(() => {
                        if (settled) return;
                        settled = true;
                        signal?.removeEventListener('abort', handleAbort);
                        resolve();
                    }, waitTime);
                    if (signal) {
                        signal.addEventListener('abort', handleAbort, { once: true });
                        if (signal.aborted) handleAbort();
                    }
                });

                continue;
            }
            throw appException;
        }
    }
    throw toException(lastError);
}

export function sanitizeIntelligencePrompt(prompt: string | Content[]): string | Content[] {
    if (typeof prompt === 'string') {
        return InputSanitizer.sanitize(prompt);
    }

    if (Array.isArray(prompt)) {
        return prompt.map(content => ({
            ...content,
            role: content.role || 'user',
            parts: content.parts.map((part) => {
                if ('text' in part && typeof part.text === 'string') {
                    return { ...part, text: InputSanitizer.sanitize(part.text) };
                }
                return part;
            })
        })) as Content[];
    }

    return prompt;
}
