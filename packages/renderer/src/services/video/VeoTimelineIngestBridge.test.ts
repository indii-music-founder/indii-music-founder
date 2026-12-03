import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDoc } from 'firebase/firestore';
import { auth } from '@/services/firebase';
import { resolveMediaDurationSeconds } from '@/modules/creative/video/editor/utils/mediaMetadata';
import { veoTimelineIngestBridge as bridge } from '@/services/video/VeoTimelineIngestBridge';

vi.mock('@/services/firebase', () => ({ db: {}, auth: { currentUser: { uid: 'owner' } } }));
vi.mock('firebase/firestore', () => ({ doc: vi.fn(), getDoc: vi.fn() }));
vi.mock('@/services/storage/resolveStorageUrl', () => ({ resolveStorageUrl: vi.fn(async source => `https://example.test/${source.split('/').pop()}`) }));
vi.mock('@/modules/creative/video/editor/utils/mediaMetadata', () => ({ resolveMediaDurationSeconds: vi.fn() }));

describe('measured generated scene import', () => {
    beforeEach(() => {
        vi.clearAllMocks(); Object.assign(auth, { currentUser: { uid: 'owner' } });
        vi.mocked(getDoc).mockResolvedValue({ exists: () => true, data: () => ({ userId: 'owner', status: 'completed', type: 'long_form', segmentUrls: ['gs://bucket/one.mp4', 'gs://bucket/two.mp4'] }) } as never);
        vi.mocked(resolveMediaDurationSeconds).mockImplementation(async url => url.endsWith('one.mp4') ? 5 : 3.5);
    });
    it('lays unequal measured clips end-to-end and retains canonical identities', async () => {
        const project = await bridge.ingestVeoJob({ jobId: 'job-1', fps: 30 });
        expect(project.clips).toEqual([
            expect.objectContaining({ startFrame: 0, durationInFrames: 150, sourceOutUs: 5_000_000, canonicalSourceUri: 'gs://bucket/one.mp4' }),
            expect.objectContaining({ startFrame: 150, durationInFrames: 105, sourceOutUs: 3_500_000 }),
        ]);
        expect(project.durationInFrames).toBe(255);
    });
    it('refuses unknown durations and never auto-renders or mutates an editor store', async () => {
        vi.mocked(resolveMediaDurationSeconds).mockResolvedValue(0);
        await expect(bridge.ingestVeoJob({ jobId: 'job-1' })).rejects.toThrow('measure a scene');
        vi.mocked(getDoc).mockClear();
        await expect(bridge.ingestVeoJob({ jobId: 'job-1', autoRender: true })).rejects.toThrow('explicitly render');
        expect(getDoc).not.toHaveBeenCalled();
        expect(() => bridge.buildProjectFromUrls(['x'])).toThrow('measured positive duration');
        expect(() => bridge.buildProjectFromUrls(['x'], { segmentDurationSeconds: Infinity })).toThrow();
    });
    it('refuses a job owned by a different person before resolving its media', async () => {
        vi.mocked(getDoc).mockResolvedValue({ exists: () => true, data: () => ({ userId: 'someone-else', status: 'completed', videoUrl: 'x' }) } as never);
        await expect(bridge.ingestVeoJob({ jobId: 'job-1' })).rejects.toThrow('Only the owner');
        expect(resolveMediaDurationSeconds).not.toHaveBeenCalled();
    });
});
