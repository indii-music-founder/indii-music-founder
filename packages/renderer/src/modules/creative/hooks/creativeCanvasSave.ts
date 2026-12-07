/**
 * Saving the Creative canvas: export the flattened artwork, add or update its
 * gallery item, and persist the editable layers and creative sessions.
 */
import type { MutableRefObject } from 'react';
import { useStore, type HistoryItem } from '@/core/store';
import type { useToast } from '@/core/context/ToastContext';
import { canvasOps } from '@/modules/creative/services/CanvasOperationsService';
import { saveAssetToStorage, saveCanvasStateToStorage } from '@/services/storage/repository';
import { logger } from '@/utils/logger';
import { getCreativeSessionId, type CreativeEditManifest } from '@/modules/creative/services/creativeManifest';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { serializeCanvasObjects } from '@/modules/creative/hooks/creativeCanvasHelpers';
import type { Candidate } from '@/modules/creative/components/CandidateReview';

type ToastApi = ReturnType<typeof useToast>;

/** What saving the canvas reads from the canvas hook. */
export interface SaveCanvasContext {
    item: HistoryItem;
    toast: ToastApi;
    setIsSavingCanvas: (saving: boolean) => void;
    currentUserStorageUri: (assetId: string) => string | undefined;
    currentProjectId: string;
    persistSession: (manifest?: CreativeEditManifest, extras?: Record<string, unknown>) => Promise<boolean>;
    editManifest: CreativeEditManifest;
    candidatePersistenceUri: (candidate?: Candidate | null) => string | null;
    generatedCandidates: Candidate[];
    baselineJsonRef: MutableRefObject<string | null>;
    dirtyRef: MutableRefObject<boolean>;
}

/** Save the canvas to the gallery and cloud; returns the exported URL, or null when nothing was saved. */
export async function saveCreativeCanvas(ctx: SaveCanvasContext): Promise<{ url: string; storageUri?: string } | null> {
    const {
        item,
        toast,
        setIsSavingCanvas,
        currentUserStorageUri,
        currentProjectId,
        persistSession,
        editManifest,
        candidatePersistenceUri,
        generatedCandidates,
        baselineJsonRef,
        dirtyRef,
    } = ctx;
    // Guard: prevent saving an empty canvas (e.g. image failed to load due to CORS)
    if (!canvasOps.hasContent()) {
        toast.error('Cannot save: canvas is empty. The image may have failed to load.');
        return null;
    }

    setIsSavingCanvas(true);
    // ISSUE-1708: phase timings, so a slow save names the phase that was slow.
    const saveStartedAt = performance.now();
    const phaseMs: Record<string, number> = {};
    const markPhase = (name: string) => { phaseMs[name] = Math.round(performance.now() - saveStartedAt); };
    try {
        // Capture the editable objects before uploads or gallery updates can
        // replace this canvas while the save is in flight.
        const json = await canvasOps.toJSON();
        // 1. Export flattened artwork directly to Blob when available to avoid
        // synchronous 3000x3000 base64 dataURL encode/decode on the main thread (ISSUE-1708).
        let dataUrl = '';
        let blob: Blob | null = null;
        if (typeof canvasOps.saveCanvasBlob === 'function') {
            blob = await canvasOps.saveCanvasBlob();
            markPhase('exportedPng');
            markPhase('blobReady');
        }
        if (!blob) {
            // Fallback for environments/mocks without toCanvasElement/toBlob (ISSUE-482)
            dataUrl = canvasOps.saveCanvas();
            if (!dataUrl) {
                toast.error('Could not export the canvas. Reopen the image and try again.');
                return null;
            }
            markPhase('exportedPng');
            blob = await canvasOps.getBlob(dataUrl);
            markPhase('blobReady');
        }
        let storageUri: string | undefined;
        let exportedAssetId: string | undefined;
        let exportedUrl: string | undefined;
        if (blob) {
            const assetId = await saveAssetToStorage(blob);
            markPhase('uploaded');
            exportedAssetId = assetId;
            storageUri = currentUserStorageUri(assetId);
            exportedUrl = storageUri ? await resolveStorageUrl(storageUri) : dataUrl;
            if (exportedUrl.startsWith('gs://')) throw new Error('The uploaded artwork could not be resolved for the gallery.');

            // 3. Create or update HistoryItem so the export appears in the gallery
            const { addToHistory, updateHistoryItem } = useStore.getState();
            
            if (item.origin === 'canvas-export') {
                updateHistoryItem(item.id, {
                    url: exportedUrl,
                    thumbnailUrl: exportedUrl,
                    storageUri,
                    timestamp: Date.now()
                });
            } else {
                const canvasAsset: HistoryItem = {
                    id: assetId,
                    url: exportedUrl,
                    thumbnailUrl: exportedUrl,
                    storageUri,
                    prompt: `Canvas edit of: ${item.prompt || 'untitled'}`,
                    type: 'image',
                    timestamp: Date.now(),
                    projectId: currentProjectId,
                    origin: 'canvas-export',
                    parentId: item.id,
                };
                addToHistory(canvasAsset);
            }
        }

        // 4. Persist canvas state (annotations / layers) and session records in parallel (ISSUE-1708)
        const draftSavesPromise: Promise<boolean> = json
            ? (async () => {
                const snapshot = JSON.stringify(json);
                const draftIds = new Set([item.id, ...(exportedAssetId ? [exportedAssetId] : [])]);
                const saves = await Promise.allSettled([...draftIds].map(id => saveCanvasStateToStorage(id, snapshot)));
                return saves.every(save => save.status === 'fulfilled');
            })()
            : Promise.resolve(true);

        const sessionSyncPromise = persistSession(editManifest, {
            lastAction: 'save_canvas',
            status: 'completed',
            selectedCandidateUri: candidatePersistenceUri(generatedCandidates[0]),
            outputUri: storageUri ?? item.url,
        });

        const exportSessionPromise = (exportedAssetId && exportedAssetId !== item.id)
            ? persistSession({
                ...editManifest,
                sessionId: getCreativeSessionId(exportedAssetId, currentProjectId),
                source: { ...editManifest.source, selectedItemId: exportedAssetId },
            }, { lastAction: 'save_canvas', status: 'completed', outputUri: storageUri })
            : Promise.resolve(true);

        const [layersSynced, sessionSynced, exportSessionSynced] = await Promise.all([
            draftSavesPromise,
            sessionSyncPromise,
            exportSessionPromise,
        ]);
        const draftSynced = layersSynced && sessionSynced && exportSessionSynced;
        markPhase('sessionsPersisted');
        logger.info('[CreativeStudio] Canvas save timings (ms since start)', { ...phaseMs, bytes: blob ? blob.size : 0 });
        // ISSUE-917 / ISSUE-1708: Only show success & clear dirty baseline if persistence succeeded
        if (storageUri && draftSynced) {
            baselineJsonRef.current = serializeCanvasObjects(json);
            dirtyRef.current = false;
            toast.success('Saved to gallery & cloud!');
        } else if (storageUri) {
            toast.warning('Image saved to gallery. Editable layers are saved on this device, but cloud sync failed.');
        } else {
            toast.warning('Canvas state saved, but export to gallery failed.');
        }
        return { url: exportedUrl || dataUrl || item.url, storageUri };
    } catch (error: unknown) {
        logger.error('[CreativeStudio] Canvas save failed', error);
        // ISSUE-917: No disk save actually happened in catch path
        toast.error('Canvas save failed. Changes are not persistent.');
        return null;
    } finally {
        setIsSavingCanvas(false);
    }
}
