import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    cancelVideoGenerationJob,
    getCanonicalStorageRefUri,
    invokeOmniRemixV3,
    subscribeVideoJobStatus,
    subscribeVideoSessionRecord,
} from '@/services/video/VideoWorkflowFirebaseService';

const mocks = vi.hoisted(() => ({
    doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
    onSnapshot: vi.fn(),
    cancelJobFn: vi.fn(),
    omniRemixFn: vi.fn(),
    storageRef: vi.fn((_storage, path: string) => ({
        toString: () => `gs://indii-bucket/${path}`,
    })),
}));

vi.mock('@/services/firebase', () => ({
    db: {},
    functions: {},
    storage: {},
}));

vi.mock('firebase/firestore', () => ({
    doc: mocks.doc,
    onSnapshot: mocks.onSnapshot,
}));

vi.mock('firebase/functions', () => ({
    httpsCallable: vi.fn((_fn, name: string) => {
        if (name === 'cancelVideoJob') return mocks.cancelJobFn;
        if (name === 'generateOmniRemixV3') return mocks.omniRemixFn;
        throw new Error(`Unexpected callable: ${name}`);
    }),
}));

vi.mock('firebase/storage', () => ({
    ref: mocks.storageRef,
}));

describe('VideoWorkflowFirebaseService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('subscribes to video job status documents and ignores non-existent snapshots', () => {
        const unsub = vi.fn();
        mocks.onSnapshot.mockReturnValue(unsub);
        const onUpdate = vi.fn();

        const stop = subscribeVideoJobStatus('job-99', onUpdate);
        expect(stop).toBe(unsub);

        const [, cb] = mocks.onSnapshot.mock.calls[0]!;
        cb({ exists: () => false, data: () => undefined });
        expect(onUpdate).not.toHaveBeenCalled();

        cb({ exists: () => true, data: () => ({ status: 'completed', videoUrl: 'https://cdn.test/out.mp4' }) });
        expect(onUpdate).toHaveBeenCalledWith({ status: 'completed', videoUrl: 'https://cdn.test/out.mp4' });
    });

    it('subscribes to videoSessions documents and forwards snapshot errors', () => {
        const unsub = vi.fn();
        mocks.onSnapshot.mockReturnValue(unsub);
        const onData = vi.fn();
        const onError = vi.fn();

        const stop = subscribeVideoSessionRecord('sess-1', onData, onError);
        expect(stop).toBe(unsub);
        expect(mocks.doc).toHaveBeenCalledWith({}, 'videoSessions', 'sess-1');

        const [, cb, errCb] = mocks.onSnapshot.mock.calls[0]!;
        cb({ data: () => ({ sessionId: 'sess-1', status: 'uploading' }) });
        expect(onData).toHaveBeenCalledWith({ sessionId: 'sess-1', status: 'uploading' });

        errCb(new Error('Permission denied'));
        expect(onError).toHaveBeenCalledWith('Permission denied');
    });

    it('invokes cancelVideoJob, generateOmniRemixV3, and formats canonical storage URIs', async () => {
        mocks.cancelJobFn.mockResolvedValue({ data: { cancelled: true } });
        mocks.omniRemixFn.mockResolvedValue({ data: { jobId: 'omni-1' } });

        await cancelVideoGenerationJob('job-12');
        expect(mocks.cancelJobFn).toHaveBeenCalledWith({ jobId: 'job-12' });

        const remixData = await invokeOmniRemixV3({ prompt: 'neon stage' });
        expect(mocks.omniRemixFn).toHaveBeenCalledWith({ prompt: 'neon stage' });
        expect(remixData).toEqual({ jobId: 'omni-1' });

        expect(getCanonicalStorageRefUri('masters/u1/song.wav')).toBe('gs://indii-bucket/masters/u1/song.wav');
    });
});
