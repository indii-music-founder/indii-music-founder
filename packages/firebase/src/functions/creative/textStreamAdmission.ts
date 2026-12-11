import { SubscriptionTier } from '../../shared/subscription/types';
import { vertexTextRatesPerMillion } from '@indii/shared';

const FREE_MAX_OUTPUT_TOKENS = 1_024;
const PAID_MAX_OUTPUT_TOKENS = 8_192;

/** Clamp client hints to a server-owned tier limit; missing hints still cap output. */
export function clampTextStreamOutputTokens(value: unknown, tier: SubscriptionTier): number {
    const cap = tier === SubscriptionTier.FREE ? FREE_MAX_OUTPUT_TOKENS : PAID_MAX_OUTPUT_TOKENS;
    if (typeof value !== 'number' || !Number.isFinite(value)) return cap;
    return Math.min(cap, Math.max(1, Math.floor(value)));
}

const GEMINI_4_THINKING_LEVELS: Readonly<Partial<Record<string, readonly string[]>>> = {
    'gemini-4-neon': ['LOW', 'MEDIUM', 'HIGH', 'XHIGH'],
    'gemini-4-argon': ['LOW', 'MEDIUM', 'HIGH'],
    'gemini-4-carbon': ['LOW', 'MEDIUM', 'HIGH'],
    'gemini-4-hydrogen': ['LOW', 'MEDIUM', 'HIGH', 'XHIGH'],
};

/**
 * Server-side thinkingConfig alignment for Gemini 4 models (e.g. gemini-4-neon).
 * Strips unsupported legacy `thinkingBudget`, maps `MINIMAL` or `thinkingBudget: 0`
 * to `LOW`, and rejects unsupported thinking levels before Vertex AI rejects with 400.
 */
export function sanitizeTextStreamThinkingConfig(model: string, value: unknown): Record<string, unknown> | undefined {
    const supportedLevels = Object.prototype.hasOwnProperty.call(GEMINI_4_THINKING_LEVELS, model)
        ? GEMINI_4_THINKING_LEVELS[model]
        : undefined;
    if (!supportedLevels) {
        return value && typeof value === 'object' && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : undefined;
    }
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const { thinkingBudget, thinkingLevel, ...preferences } = value as Record<string, unknown>;
    const level = typeof thinkingLevel === 'string' ? thinkingLevel.toUpperCase() : undefined;
    if (thinkingLevel !== undefined && (level === undefined || (!supportedLevels.includes(level) && level !== 'MINIMAL'))) {
        throw new Error(`Unsupported thinking level for ${model}; use ${supportedLevels.join(', ')}.`);
    }
    const supportedLevel = level !== undefined && supportedLevels.includes(level)
        ? level
        : level === 'MINIMAL' || thinkingBudget === 0
            ? 'LOW'
            : undefined;
    return { ...preferences, ...(supportedLevel ? { thinkingLevel: supportedLevel } : {}) };
}

/** January 1, 2027 per-million-token rates for a text model (see @indii/shared). */
export function textStreamRatesPerMillion(model: string): readonly [number, number] {
    return vertexTextRatesPerMillion(model);
}

/** Lower bound that a claimed reservation must cover before provider submission. */
export function minimumTextStreamReservationCost(contents: unknown, config: Record<string, unknown>, model: string): number {
    const serialized = JSON.stringify({ contents, systemInstruction: config.systemInstruction, tools: config.tools });
    if (typeof serialized !== 'string') throw new Error('Invalid stream request for cost estimation');
    const [inputRate, outputRate] = textStreamRatesPerMillion(model);
    const outputTokens = config.maxOutputTokens;
    if (typeof outputTokens !== 'number' || !Number.isSafeInteger(outputTokens) || outputTokens < 1) {
        throw new Error('Invalid bounded stream output limit');
    }
    const estimate = (Math.ceil(serialized.length / 4) * inputRate + outputTokens * outputRate) / 1_000_000;
    return Math.max(0.001, Math.ceil(estimate * 100_000) / 100_000);
}

export function reservationCoversTextStreamCost(reserved: unknown, required: number): boolean {
    return typeof reserved === 'number' && Number.isFinite(reserved) && reserved + 0.000001 >= required;
}
