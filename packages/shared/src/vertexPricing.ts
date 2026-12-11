/**
 * Vertex AI list prices that indii pays from January 1, 2027, in US dollars.
 *
 * Source: https://cloud.google.com/vertex-ai/generative-ai/pricing (read
 * 2026-12-11). The server and the studio both price requests from this one
 * table, so a reservation the studio makes always covers what the server
 * charges against the plan's monthly AI limit.
 *
 * Every estimate rounds UP to the next cent: under-pricing a request is how a
 * plan stops being profitable, over-pricing by under a cent is harmless.
 */

export type VeoModelTier = 'pro' | 'fast' | 'lite';
export type VeoResolution = '720p' | '1080p' | '4k';

/** USD per second of generated video, with and without generated sound. */
export const VEO_PRICE_PER_SECOND: Record<VeoModelTier, Record<'withAudio' | 'silent', Record<VeoResolution, number>>> = {
    // Veo 3.1
    pro: {
        withAudio: { '720p': 0.40, '1080p': 0.40, '4k': 0.60 },
        silent: { '720p': 0.20, '1080p': 0.20, '4k': 0.40 },
    },
    // Veo 3.1 Fast
    fast: {
        withAudio: { '720p': 0.10, '1080p': 0.12, '4k': 0.30 },
        silent: { '720p': 0.08, '1080p': 0.10, '4k': 0.25 },
    },
    // Veo 3.1 Lite has no 4K output; a 4K request is served at 1080p.
    lite: {
        withAudio: { '720p': 0.05, '1080p': 0.08, '4k': 0.08 },
        silent: { '720p': 0.03, '1080p': 0.05, '4k': 0.05 },
    },
};

/** Extra work some video modes do on top of a plain generation. */
const VIDEO_MODE_MULTIPLIER: Record<string, number> = {
    temporal_inpaint: 1.35,
    long_form: 1.2,
};

export function roundUpToCent(usd: number): number {
    // Subtract a hair before ceil so 0.12 * 8 = 0.9600000000000001 stays $0.96.
    return Math.ceil(usd * 100 - 1e-9) / 100;
}

/** Map a model tier keyword or full Veo model ID to its price tier. Unknown models price as Pro. */
export function veoModelTier(model?: string): VeoModelTier {
    const id = (model || '').toLowerCase();
    if (id.includes('lite')) return 'lite';
    if (id.includes('fast')) return 'fast';
    if (id === '') return 'fast';
    return 'pro';
}

export function normalizeVeoResolution(resolution?: string): VeoResolution {
    const value = (resolution || '').toLowerCase();
    if (value === '4k' || value === '3840x2160' || value === '2160p') return '4k';
    if (value === '1080p' || value === '1920x1080') return '1080p';
    return '720p';
}

/**
 * Cost of one Veo generation. Veo 3 generates sound unless told not to, so
 * `generateAudio` defaults to true.
 */
export function estimateVeoVideoCost(options: {
    model?: string;
    durationSeconds: number;
    resolution?: string;
    generateAudio?: boolean;
    mode?: string;
}): number {
    const tier = veoModelTier(options.model);
    const resolution = normalizeVeoResolution(options.resolution);
    const sound = options.generateAudio === false ? 'silent' : 'withAudio';
    const seconds = Math.max(1, Number.isFinite(options.durationSeconds) ? options.durationSeconds : 1);
    const multiplier = VIDEO_MODE_MULTIPLIER[options.mode ?? ''] ?? 1;
    return roundUpToCent(seconds * VEO_PRICE_PER_SECOND[tier][sound][resolution] * multiplier);
}

export type ImageModelTier = 'pro' | 'fast' | 'legacy';
export type ImageSize = '512' | '1K' | '2K' | '4K';

/** USD per generated image, by output size. */
export const IMAGE_PRICE_PER_IMAGE: Record<ImageModelTier, Record<ImageSize, number>> = {
    // Gemini 3 Pro Image: 1K and 2K share a price; there is no 512 tier.
    pro: { '512': 0.134, '1K': 0.134, '2K': 0.134, '4K': 0.24 },
    // Gemini 3.1 Flash Image
    fast: { '512': 0.045, '1K': 0.067, '2K': 0.101, '4K': 0.15 },
    // Gemini 2.5 Flash Image: $30 per 1M output tokens, 1,290 tokens per image.
    legacy: { '512': 0.039, '1K': 0.039, '2K': 0.039, '4K': 0.039 },
};

export function normalizeImageSizeForPricing(size?: string): ImageSize {
    const value = (size || '').toLowerCase();
    if (value === '512' || value === '0.5k') return '512';
    if (value === '2k') return '2K';
    if (value === '4k') return '4K';
    return '1K';
}

/** Cost of generating `count` images. Unknown models price as Pro. */
export function estimateImageGenerationCost(options: { model?: string; imageSize?: string; count?: number }): number {
    const id = (options.model || 'fast').toLowerCase();
    const tier: ImageModelTier = id === 'legacy' || id.includes('2.5-flash-image')
        ? 'legacy'
        : id === 'fast' || id === 'lite' || id.includes('flash')
            ? 'fast'
            : 'pro';
    const count = Math.max(1, Math.floor(options.count ?? 1));
    return roundUpToCent(count * IMAGE_PRICE_PER_IMAGE[tier][normalizeImageSizeForPricing(options.imageSize)]);
}

/**
 * Text models: non-global Standard list price per million tokens
 * [input, output] from January 1, 2027, without promotional credits.
 * Non-global is the global price plus 10%. Gemini 2.5 Pro and 3.1 Pro are
 * priced at their over-200K-token rate. Server admission and the studio's
 * reservation estimate both read this table.
 */
export const VERTEX_TEXT_RATES_PER_MILLION: Readonly<Record<string, readonly [number, number]>> = {
    'gemini-4-neon': [3.30, 16.50],
    'gemini-4-argon': [4.40, 22.00],
    'gemini-4-carbon': [4.40, 22.00],
    'gemini-4-hydrogen': [1.65, 8.25],
    'gemini-3.8-flash': [1.65, 8.25],
    'gemini-3.1-flash-lite': [0.275, 1.65],
    'gemini-3-flash-preview': [0.55, 3.30],
    'gemini-2.5-flash': [0.33, 2.75],
    'gemini-2.5-pro': [2.75, 16.50],
    'gemini-2.5-pro-preview': [2.75, 16.50],
    'gemini-3.1-pro-preview': [4.40, 19.80],
};

/**
 * Rate for a model the table does not list: the approved fine-tuned specialist
 * endpoints, which are tuned Flash models billed well under this rate.
 */
export const UNLISTED_TEXT_RATES_PER_MILLION: readonly [number, number] = [1.25, 10.00];

export function vertexTextRatesPerMillion(model: string): readonly [number, number] {
    return Object.prototype.hasOwnProperty.call(VERTEX_TEXT_RATES_PER_MILLION, model)
        ? VERTEX_TEXT_RATES_PER_MILLION[model]!
        : UNLISTED_TEXT_RATES_PER_MILLION;
}
