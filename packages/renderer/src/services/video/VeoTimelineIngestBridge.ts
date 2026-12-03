import { doc, getDoc } from 'firebase/firestore';
import { auth, db } from '@/services/firebase';
import type { VideoProject } from '@/modules/creative/video/store/videoEditorStore';
import { v4 as uuidv4 } from 'uuid';
import { COLLECTIONS } from '@/core/config/collections';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { resolveMediaDurationSeconds } from '@/modules/creative/video/editor/utils/mediaMetadata';

export interface VeoIngestOptions {
    jobId: string;
    fps?: number;
    segmentDurationSeconds?: number;
    aspectRatio?: '16:9' | '9:16' | '1:1';
    title?: string;
    autoRender?: boolean;
    signal?: AbortSignal;
}

export class PrivateRenderUnsupportedError extends Error {
    readonly code = 'PRIVATE_RENDER_REQUIRES_CANONICAL_PROJECT';
    constructor() {
        super('Open the project editor and explicitly render with verified canonical sources.');
        this.name = 'PrivateRenderUnsupportedError';
    }
}

/** Produces an import draft. The caller owns account/project fencing and the undoable commit. */
export class VeoTimelineIngestBridge {
    async ingestVeoJob(options: VeoIngestOptions): Promise<VideoProject> {
        if (options.autoRender) throw new PrivateRenderUnsupportedError();
        const userId = auth.currentUser?.uid;
        if (!userId) throw new Error('Sign in before importing generated scenes.');
        options.signal?.throwIfAborted();
        const snapshot = await getDoc(doc(db, COLLECTIONS.VIDEO.JOBS, options.jobId));
        if (!snapshot.exists()) throw new Error('The generated video job could not be found.');
        const data = snapshot.data();
        if (data.userId !== userId) throw new Error('Only the owner can import this generated video.');
        if (data.status !== 'completed') throw new Error('Wait for the video to finish before importing scenes.');
        const sources: string[] = data.type === 'long_form' ? data.segmentUrls : [data.videoUrl || data.output?.url];
        if (!Array.isArray(sources) || sources.length === 0 || sources.some(url => typeof url !== 'string' || !url.trim())) {
            throw new Error('Original scenes are not available for this job. You can still edit its completed video.');
        }
        const urls: string[] = []; const durations: number[] = [];
        for (const source of sources) {
            options.signal?.throwIfAborted();
            const url = await resolveStorageUrl(source);
            const duration = await resolveMediaDurationSeconds(url, 'video');
            if (!Number.isFinite(duration) || duration <= 0) throw new Error('Could not measure a scene. The timeline was not changed.');
            urls.push(url); durations.push(duration);
        }
        options.signal?.throwIfAborted();
        if (auth.currentUser?.uid !== userId) throw new Error('The account changed. Import the scenes again.');
        return this.buildProjectFromUrls(urls, {
            fps: options.fps,
            durationsSeconds: durations,
            canonicalSources: sources,
            aspectRatio: options.aspectRatio ?? data.options?.aspectRatio,
            title: options.title || data.prompt || 'Generated scenes',
        });
    }

    buildProjectFromUrls(urls: string[], options: {
        fps?: number;
        segmentDurationSeconds?: number;
        durationsSeconds?: number[];
        canonicalSources?: string[];
        aspectRatio?: '16:9' | '9:16' | '1:1';
        title?: string;
    } = {}): VideoProject {
        const fps = options.fps ?? 30;
        const durations = options.durationsSeconds ?? urls.map(() => options.segmentDurationSeconds);
        if (!Number.isInteger(fps) || fps < 1 || fps > 240 || urls.length === 0 || durations.length !== urls.length
            || durations.some(value => typeof value !== 'number' || !Number.isFinite(value) || value <= 0)
            || urls.some(value => typeof value !== 'string' || !value.trim())) {
            throw new Error('Every scene needs a URL and a measured positive duration, with a valid project frame rate.');
        }
        const trackId = `generated_${uuidv4()}`;
        let start = 0;
        const clips = urls.map((src, index) => {
            const duration = durations[index] as number;
            const frames = Math.max(1, Math.round(duration * fps));
            const clip = {
                id: uuidv4(), type: 'video' as const, src, startFrame: start, durationInFrames: frames, trackId,
                name: `Generated scene ${index + 1}`, sourceInUs: 0, sourceOutUs: Math.round(duration * 1_000_000),
                ...(options.canonicalSources?.[index] ? { canonicalSourceUri: options.canonicalSources[index] } : {}),
            };
            start += frames; return clip;
        });
        const portrait = options.aspectRatio === '9:16';
        return {
            id: uuidv4(), name: options.title || 'Generated scenes', fps, durationInFrames: start,
            width: portrait || options.aspectRatio === '1:1' ? 1080 : 1920,
            height: portrait ? 1920 : 1080,
            tracks: [{ id: trackId, name: 'Generated scenes', type: 'video' }], clips,
        };
    }
}
export const veoTimelineIngestBridge = new VeoTimelineIngestBridge();
