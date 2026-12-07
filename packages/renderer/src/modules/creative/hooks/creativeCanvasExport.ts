/**
 * Sending the edited Creative canvas onward: staging it on the board (exporting
 * it first only when it changed) and exporting the channel-sized batch formats.
 */
import type { MutableRefObject } from 'react';
import { useStore, type HistoryItem } from '@/core/store';
import type { useToast } from '@/core/context/ToastContext';
import { canvasOps } from '@/modules/creative/services/CanvasOperationsService';
import { saveAssetToStorage } from '@/services/storage/repository';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { CloudStorageService } from '@/services/CloudStorageService';
import { serializeCanvasObjects } from '@/modules/creative/hooks/creativeCanvasHelpers';

type ToastApi = ReturnType<typeof useToast>;

/** What staging the canvas on the board reads from the canvas hook. */
export interface SendToCanvasContext {
    item: HistoryItem;
    dirtyRef: MutableRefObject<boolean>;
    baselineJsonRef: MutableRefObject<string | null>;
    restoredContentRef: MutableRefObject<boolean>;
    lastExportRef: MutableRefObject<{ url: string; storageUri?: string } | null>;
    saveCanvas: () => Promise<{ url: string; storageUri?: string } | null>;
    onClose: () => void;
    toast: ToastApi;
}

/** Stage the canvas artwork on the board, close the editor and switch to the board. */
export async function sendCanvasToBoard(ctx: SendToCanvasContext): Promise<void> {
    const {
        item,
        dirtyRef,
        baselineJsonRef,
        restoredContentRef,
        lastExportRef,
        saveCanvas,
        onClose,
        toast,
    } = ctx;
    const { addCanvasImage, setViewMode, currentProjectId, canvasImages } = useStore.getState();
    const { readNaturalDimensions } = await import('@/core/store/slices/creative/creativeHistorySlice');

    // ISSUE-1395: export + stage the EDITED output only when the canvas
    // actually differs from its baseline — a canvas whose edits were all
    // undone, or one never touched, is staged as-is with zero gallery
    // duplication. Restored annotation content travels on the first send.
    let sourceUrl = item.storageUri || item.url;
    const currentJson = serializeCanvasObjects(await canvasOps.toJSON());
    const canvasChanged = dirtyRef.current && currentJson !== baselineJsonRef.current;
    if (canvasChanged || restoredContentRef.current) {
        const saved = await saveCanvas();
        // Saving failed: keep the editor and edits in place. Never stage
        // the original image while claiming the edited handoff succeeded.
        if (!saved?.storageUri) return;
        lastExportRef.current = saved;
        sourceUrl = saved.storageUri;
        restoredContentRef.current = false;
    } else if (lastExportRef.current) {
        // Repeat sends of an unchanged canvas keep staging the same
        // exported artifact instead of reverting to the original.
        sourceUrl = lastExportRef.current.storageUri || lastExportRef.current.url;
    }

    // gs:// URIs cannot be decoded by Image() — resolve to a download URL
    // so the staged asset keeps its true dimensions instead of collapsing
    // to the legacy 512×512 box.
    const dimensionUrl = await resolveStorageUrl(sourceUrl);
    const { width, height } = await readNaturalDimensions(dimensionUrl);
    const naturalWidth = width > 0 ? width : 512;
    const naturalHeight = height > 0 ? height : 512;
    const aspect = naturalWidth / naturalHeight;

    const existing = canvasImages || [];
    const CASCADE_STEP = 32;
    const last = existing[existing.length - 1];
    const baseX = 100;
    const baseY = 100;
    let x = baseX;
    let y = baseY;
    if (last && typeof last.x === 'number' && typeof last.y === 'number') {
        x = last.x + CASCADE_STEP;
        y = last.y + CASCADE_STEP;
    }
    if (x > 1400 || y > 1400) {
        x = baseX + CASCADE_STEP;
        y = baseY + CASCADE_STEP;
    }

    addCanvasImage({
        id: `editor_${item.id}_${Date.now()}`,
        base64: sourceUrl,
        x,
        y,
        width: naturalWidth,
        height: naturalHeight,
        aspect,
        projectId: currentProjectId || 'default',
        prompt: `Canvas edit of: ${item.prompt || 'untitled'}`,
        parentId: item.id,
    });
    onClose();
    setViewMode('canvas');
    toast.success('Sent to canvas!');
}

/** What the batch format export reads from the canvas hook. */
export interface BatchExportContext {
    item: HistoryItem;
    setIsProcessing: (processing: boolean) => void;
    setProcessingStatus: (status: string) => void;
    currentUserStorageUri: (assetId: string) => string | undefined;
    currentProjectId: string;
    toast: ToastApi;
}

/** Export the canvas as 9:16, 4:5 and 16:9 formats and add each to the gallery. */
export async function exportCanvasBatchFormats(ctx: BatchExportContext): Promise<void> {
    const {
        item,
        setIsProcessing,
        setProcessingStatus,
        currentUserStorageUri,
        currentProjectId,
        toast,
    } = ctx;
    setIsProcessing(true);
    setProcessingStatus("Generating Batch Formats...");
    try {
        const results = await canvasOps.exportBatchDimensions();
        if (results) {
            const { addToHistory } = useStore.getState();
            
            const saveToCloud = async (url: string, suffix: string) => {
                // `url` is a canvas.toDataURL() result (a data: URI), not a network
                // URL — fetch() on a data: URI is blocked by this app's CSP
                // connect-src directive, which made every batch export fail.
                const blob = await CloudStorageService.dataURItoBlob(url);
                const assetId = await saveAssetToStorage(blob);
                const storageUri = currentUserStorageUri(assetId);
                
                const formatAsset: HistoryItem = {
                    id: assetId,
                    url: url, // Assuming URL is a blob URL or base64. Ideally we'd use the uploaded URL if saveAssetToStorage returned it, but we can stick to the local URL for instant display
                    storageUri,
                    prompt: `${item.prompt || 'untitled'} (${suffix})`,
                    type: 'image',
                    timestamp: Date.now(),
                    projectId: currentProjectId,
                    origin: 'canvas-export',
                    parentId: item.id,
                };
                addToHistory(formatAsset);
            };

            await Promise.all([
                saveToCloud(results.tiktok, '9-16-reels-stories-live'),
                saveToCloud(results.instagram, '4-5-instagram-feed'),
                saveToCloud(results.youtube, '16-9-yt')
            ]);

            toast.success("Channel-ready formats saved to gallery! (Feed, Vertical, YouTube)");
        }
    } catch (_error: unknown) {
        toast.error("Batch export failed.");
    } finally {
        setIsProcessing(false);
        setProcessingStatus('');
    }
}
