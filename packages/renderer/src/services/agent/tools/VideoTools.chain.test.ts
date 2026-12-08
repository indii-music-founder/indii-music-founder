import { describe, it, expect, vi, beforeEach } from 'vitest';

const generateLongFormVideo = vi.fn();
vi.mock('@/services/video/VideoGenerationService', () => ({
    VideoGeneration: { generateLongFormVideo: (...args: unknown[]) => generateLongFormVideo(...args) },
}));
vi.mock('@/services/video/PerformanceVideoService', () => ({ performanceVideoService: {} }));

const storeState = {
    userProfile: { id: 'artist-1' },
    whiskState: null,
    generatedHistory: [
        { id: 'img-1', url: 'https://storage.example/cover.png', type: 'image', prompt: 'cover' },
        { id: 'vid-1', url: 'https://storage.example/clip.mp4', type: 'video' },
    ],
    uploadedImages: [],
    addAgentMessage: vi.fn(),
};
vi.mock('@/core/store', () => ({ useStore: { getState: () => storeState } }));

import { VideoTools } from '@/services/agent/tools/VideoTools';

type ToolResult = { success: boolean; message?: string; error?: string; data?: { jobId?: string }; metadata?: { errorCode?: string } };
const run = (args: Record<string, unknown>) =>
    (VideoTools.generate_video_chain as unknown as (a: Record<string, unknown>) => Promise<ToolResult>)(args);

describe('generate_video_chain first frame (ISSUE-1773)', () => {
    beforeEach(() => {
        generateLongFormVideo.mockReset();
        generateLongFormVideo.mockResolvedValue([{ id: 'long_job_1', url: '', prompt: 'p' }]);
    });

    it('starts the job from a saved image named by id', async () => {
        const result = await run({ prompt: 'slow push in', assetId: 'img-1', totalDuration: 30 });
        expect(result.success).toBe(true);
        expect(generateLongFormVideo).toHaveBeenCalledTimes(1);
        expect(generateLongFormVideo.mock.calls[0]![0]).toMatchObject({
            firstFrame: 'https://storage.example/cover.png',
            totalDuration: 30,
        });
    });

    it('refuses an id that is not a saved image, without starting a job', async () => {
        const result = await run({ prompt: 'slow push in', assetId: 'vid-1', totalDuration: 30 });
        expect(result.success).toBe(false);
        expect(JSON.stringify(result)).toContain('IMAGE_ASSET_NOT_FOUND');
        expect(generateLongFormVideo).not.toHaveBeenCalled();
    });

    it('asks for a starting image when none is named', async () => {
        const result = await run({ prompt: 'slow push in', totalDuration: 30 });
        expect(result.success).toBe(false);
        expect(JSON.stringify(result)).toContain('starting image is required');
        expect(generateLongFormVideo).not.toHaveBeenCalled();
    });

    it('still accepts image data and still rejects a malformed startImage', async () => {
        const ok = await run({ prompt: 'p', startImage: 'data:image/png;base64,AAAA', totalDuration: 20 });
        expect(ok.success).toBe(true);
        expect(generateLongFormVideo.mock.calls[0]![0]).toMatchObject({ firstFrame: 'data:image/png;base64,AAAA' });

        generateLongFormVideo.mockClear();
        const bad = await run({ prompt: 'p', startImage: 'not-an-image', totalDuration: 20 });
        expect(bad.success).toBe(false);
        expect(generateLongFormVideo).not.toHaveBeenCalled();
    });
});
