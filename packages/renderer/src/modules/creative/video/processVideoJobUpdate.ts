import { logger } from '@/utils/logger';
import { useStore, type HistoryItem } from '@/core/store';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { resolveStorageUri } from '@/services/storage/storageUri';
import type { ToastContextType } from '@/core/context/ToastContext';

/** Valid job status values for video generation */
export type JobStatus = 'idle' | 'queued' | 'processing' | 'completed' | 'failed' | 'stitching' | 'cancelled';

/** Data shape from Firestore video job listener */
export interface VideoJobUpdateData {
    status?: string;
    type?: string;
    progress?: number;
    videoUrl?: string;
    prompt?: string;
    stitchError?: string;
    metadata?: Record<string, unknown>;
    directorSettings?: Record<string, unknown>;
    inputUris?: string[];
    firstFrameUri?: string;
    lastFrameUri?: string;
    output?: {
        url?: string;
        metadata?: Record<string, unknown>;
    };
}

export function extractVideoAnchorUris(source: {
    directorSettings?: unknown;
    inputUris?: unknown;
    firstFrameUri?: unknown;
    lastFrameUri?: unknown;
} | null | undefined): {
    directorSettings?: Record<string, unknown>;
    firstFrameUri?: string;
    lastFrameUri?: string;
} {
    const directorSettings = source?.directorSettings && typeof source.directorSettings === 'object' && !Array.isArray(source.directorSettings)
        ? source.directorSettings as Record<string, unknown>
        : undefined;
    const inputUris = Array.isArray(source?.inputUris) ? source.inputUris : [];

    const firstFrameUri = typeof directorSettings?.firstFrameUri === 'string'
        ? directorSettings.firstFrameUri
        : typeof source?.firstFrameUri === 'string'
            ? source.firstFrameUri
            : typeof inputUris[0] === 'string'
                ? inputUris[0]
                : undefined;

    const lastFrameUri = typeof directorSettings?.lastFrameUri === 'string'
        ? directorSettings.lastFrameUri
        : typeof source?.lastFrameUri === 'string'
            ? source.lastFrameUri
            : typeof inputUris[1] === 'string'
                ? inputUris[1]
                : undefined;

    return {
        directorSettings,
        firstFrameUri,
        lastFrameUri,
    };
}

export const processJobUpdate = async (
    data: VideoJobUpdateData | null,
    currentJobId: string,
    deps: {
        currentProjectId: string | null,
        currentOrganizationId: string | undefined,
        localPrompt: string,
        addToHistory: (item: HistoryItem) => void,
        updateHistoryItem: (id: string, updates: Partial<HistoryItem>) => void,
        setActiveVideo: (item: HistoryItem) => void,
        setJobId: (id: string | null) => void,
        setJobStatus: (status: JobStatus) => void,
        setJobProgress: (progress: number) => void,
        toast: ToastContextType,
        resetEditorProgress: () => void,
        getCurrentStatus: () => JobStatus
    }
) => {
    if (data) {
        const newStatus = data.status;

        // Check current status to avoid unnecessary updates
        const currentStatus = deps.getCurrentStatus();
        if (newStatus && newStatus !== currentStatus) {
            // Type guard for valid job statuses
            const validStatuses: JobStatus[] = ['idle', 'queued', 'processing', 'completed', 'failed', 'stitching', 'cancelled'];
            if (validStatuses.includes(newStatus as JobStatus)) {
                deps.setJobStatus(newStatus as JobStatus);
            }
        }

        if (data.progress !== undefined) {
            deps.setJobProgress(data.progress);
            useStore.getState().updateJobProgress(currentJobId, data.progress);
        }

        if (newStatus === 'completed' && (data.videoUrl || data.output?.url)) {
            useStore.getState().updateJobStatus(currentJobId, 'success');
            const rawVideoUrl = data.videoUrl || data.output?.url || '';
            const playableVideoUrl = await resolveStorageUrl(rawVideoUrl);
            const storageUri = resolveStorageUri(rawVideoUrl);
            // ⚡ Automatic Local Save (Veo 3.1 Requirement)
            // The Autonomous community/app needs access to this file locally first.
            const filename = `veo_${currentJobId}.mp4`;

            // Trigger background download via Electron
            // We don't await this to avoid blocking the UI update, but we log it
            if (window.electronAPI?.video?.saveAsset) {
                window.electronAPI.video.saveAsset(playableVideoUrl, filename)
                    // eslint-disable-next-line @typescript-eslint/no-explicit-any
                    .then((path: any) => {
                        logger.debug('Video saved locally to:', path);
                        deps.updateHistoryItem(currentJobId, { localPath: path });
                    })
                    .catch((err: unknown) => {
                        logger.error('Failed to save to local folder:', err);
                        deps.toast.error('Failed to save video to local disk.');
                    });
            }

            const metadata = data.output?.metadata || data.metadata;
            const anchorUris = extractVideoAnchorUris(data);
            const normalizedMetadata: Record<string, unknown> = { ...metadata };
            for (const [key, value] of Object.entries(anchorUris)) {
                if (value !== undefined) normalizedMetadata[key] = value;
            }
            if (data.type === 'long_form') {
                normalizedMetadata.videoJobType = data.type;
                normalizedMetadata.videoJobId = currentJobId;
            }
            if (data.inputUris?.length) {
                normalizedMetadata.inputUris = data.inputUris;
            }

            const newAsset = {
                id: currentJobId,
                url: playableVideoUrl,
                storageUri,
                localPath: '', // Will be updated async
                prompt: data.prompt || deps.localPrompt,
                type: 'video' as const,
                timestamp: Date.now(),
                projectId: deps.currentProjectId || 'default',
                orgId: deps.currentOrganizationId,
                meta: Object.values(normalizedMetadata).some(value => value !== undefined) ? JSON.stringify(normalizedMetadata) : undefined
            };
            deps.addToHistory(newAsset);
            deps.setActiveVideo(newAsset);
            deps.toast.success('Scene generated!');
            deps.setJobId(null);
            deps.setJobStatus('idle');
            deps.resetEditorProgress();
        } else if (newStatus === 'completed') {
            // ISSUE-1395 (audit): a terminal 'completed' job without any
            // output URL used to fall through every branch — the listener
            // stayed subscribed, the spinner state lingered, and no error
            // surfaced. Treat it as a failure like waitForJob now does.
            useStore.getState().updateJobStatus(currentJobId, 'error', 'Video job completed without an output URL.');
            deps.toast.error('The video completed without an output URL. Please retry.');
            deps.setJobId(null);
            deps.setJobStatus('idle');
            deps.resetEditorProgress();
        } else if (newStatus === 'failed') {
            useStore.getState().updateJobStatus(currentJobId, 'error', data.stitchError || 'Generation failed');
            deps.toast.error(data.stitchError ? `Stitching failed: ${data.stitchError}` : 'Generation failed');
            deps.setJobId(null);
            deps.setJobStatus('failed');
            deps.resetEditorProgress();
        } else if (newStatus === 'cancelled') {
            useStore.getState().updateJobStatus(currentJobId, 'cancelled', data.stitchError || 'Generation cancelled');
            deps.toast.info('Generation cancelled.');
            deps.setJobId(null);
            deps.setJobStatus('cancelled');
            deps.resetEditorProgress();
        }
    }
}
