import { toolError } from '@/services/agent/utils/ToolUtils';
import { AppErrorCode } from '@/shared/types/errors';

/**
 * Standardized error handler for image generation tools.
 * Maps common API errors to actionable hints for the agent.
 */
export function handleGenerationError(err: unknown, toolName: string) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const error = err as any;
    const message = error.message || String(err);
    const lowerMessage = message.toLowerCase();

    if (error.code === AppErrorCode.GENERATION_CAPACITY_LIMITED) {
        const details = error.details && typeof error.details === 'object'
            ? error.details as Record<string, unknown>
            : {};
        const context = details.context && typeof details.context === 'object'
            ? details.context as Record<string, unknown>
            : {};
        return toolError(
            'Image generation is temporarily at capacity. Your request was not sent for generation. Please wait and try again.',
            AppErrorCode.GENERATION_CAPACITY_LIMITED,
            {
                retryable: details.retryable === true,
                retryAfterMs: typeof details.retryAfterMs === 'number' ? details.retryAfterMs : undefined,
                reason: typeof details.reason === 'string' ? details.reason : 'application_rate_limit',
                nextActions: Array.isArray(context.nextActions) ? context.nextActions : ['retry_after_wait'],
                providerSubmitted: context.providerSubmitted === true,
            }
        );
    }

    if (error.name === 'QuotaExceededError' || error.code === 'QUOTA_EXCEEDED' || message.includes('429') || lowerMessage.includes('quota') || lowerMessage.includes('rate limit')) {
        return toolError(
            `Quota exceeded for ${toolName}. Please wait a moment or try a lower-resolution setting.`,
            'QUOTA_EXCEEDED',
            { hint: "Suggest the user try again in 1 minute or switch to 'fast' model." }
        );
    }

    // Check for Authentication/Subscription
    if (message.includes('401') || message.includes('403') || message.includes('unauthorized') || message.includes('subscription')) {
        return toolError(
            `Authentication or subscription error during ${toolName}.`,
            'AUTH_REQUIRED',
            { hint: "Check user subscription status. If they are on a free tier, they may have hit a hard limit." }
        );
    }

    // Fallback
    return toolError(`Image generation failed during ${toolName}: ${message}`, 'GENERATION_ERROR');
}
