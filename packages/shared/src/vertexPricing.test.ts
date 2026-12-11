import { describe, expect, it } from 'vitest';

import { estimateImageGenerationCost, estimateVeoVideoCost, roundUpToCent } from './vertexPricing';

describe('Vertex AI January 1, 2027 prices', () => {
    it('prices Veo 3.1 Fast by resolution with sound', () => {
        expect(estimateVeoVideoCost({ model: 'veo-3.1-fast-generate-001', durationSeconds: 8, resolution: '720p' })).toBe(0.8);
        expect(estimateVeoVideoCost({ model: 'fast', durationSeconds: 8, resolution: '1080p' })).toBe(0.96);
        expect(estimateVeoVideoCost({ model: 'fast', durationSeconds: 8, resolution: '4k' })).toBe(2.4);
    });

    it('prices silent Veo 3.1 Lite and caps Lite at its 1080p price', () => {
        expect(estimateVeoVideoCost({ model: 'lite', durationSeconds: 10, resolution: '720p', generateAudio: false })).toBe(0.3);
        expect(estimateVeoVideoCost({ model: 'lite', durationSeconds: 10, resolution: '1080p', generateAudio: false })).toBe(0.5);
        expect(estimateVeoVideoCost({ model: 'lite', durationSeconds: 10, resolution: '4k' })).toBe(0.8);
    });

    it('prices unknown video models as Veo 3.1 Pro and applies mode multipliers', () => {
        expect(estimateVeoVideoCost({ model: 'veo-3.1-generate-001', durationSeconds: 4, resolution: '4k' })).toBe(2.4);
        expect(estimateVeoVideoCost({ model: 'pro', durationSeconds: 4, mode: 'temporal_inpaint' })).toBe(2.16);
    });

    it('prices images by model, size and count', () => {
        expect(estimateImageGenerationCost({ model: 'fast', count: 4 })).toBe(0.27);
        expect(estimateImageGenerationCost({ model: 'gemini-3.1-flash-image', imageSize: '2K' })).toBe(0.11);
        expect(estimateImageGenerationCost({ model: 'pro', imageSize: '4k', count: 2 })).toBe(0.48);
        expect(estimateImageGenerationCost({ model: 'pro', imageSize: '1K', count: 3 })).toBe(0.41);
        expect(estimateImageGenerationCost({ model: 'legacy', count: 1 })).toBe(0.04);
    });

    it('rounds up to the next cent without inflating exact cents', () => {
        expect(roundUpToCent(0.12 * 8)).toBe(0.96);
        expect(roundUpToCent(0.0401)).toBe(0.05);
    });
});
