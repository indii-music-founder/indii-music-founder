/** Infinite canvas edits: generative fill of a selected region, and flattening every image into one. */
import type { MutableRefObject, RefObject } from 'react';
import type { StoreState } from '@/core/store';
import type { CanvasImage } from '@/core/store/slices/creative/creativeHistorySlice';
import type { useToast } from '@/core/context/ToastContext';
import { ImageGeneration } from '@/services/image/ImageGenerationService';
import { Editing } from '@/services/image/EditingService';
import { logger } from '@/utils/logger';

/** What generative fill reads from the canvas. */
export interface CanvasFillContext {
    canvasRef: RefObject<HTMLCanvasElement | null>;
    scaleRef: MutableRefObject<number>;
    offsetRef: MutableRefObject<{ x: number; y: number }>;
    drawClean: () => void;
    requestDraw: () => void;
    canvasImages: StoreState['canvasImages'];
    selectedCanvasImageId: StoreState['selectedCanvasImageId'];
    currentProjectId: StoreState['currentProjectId'];
    addCanvasImage: StoreState['addCanvasImage'];
    addToHistory: StoreState['addToHistory'];
    setIsGenerating: (generating: boolean) => void;
    setTool: (tool: 'pan' | 'select' | 'generate' | 'crop') => void;
    toast: ReturnType<typeof useToast>;
}

/** Generate into the selected screen region (sx, sy, w, h) from a clean capture of the canvas, and place the result there. */
export async function fillCanvasRegion(sx: number, sy: number, w: number, h: number, prompt: string, ctx: CanvasFillContext): Promise<void> {
    const {
        canvasRef,
        scaleRef,
        offsetRef,
        drawClean,
        requestDraw,
        canvasImages,
        selectedCanvasImageId,
        currentProjectId,
        addCanvasImage,
        addToHistory,
        setIsGenerating,
        setTool,
        toast,
    } = ctx;
    setIsGenerating(true);
    const scale = scaleRef.current;
    const offset = offsetRef.current;

    try {
        // World Coords for new image
        const wx = (sx - offset.x) / scale;
        const wy = (sy - offset.y) / scale;
        const ww = w / scale;
        const wh = h / scale;

        // Capture Context — CRITICAL: draw a clean pass without overlays first
        const canvas = canvasRef.current;
        if (!canvas) throw new Error("No canvas");

        drawClean();

        const tempCanvas = document.createElement('canvas');
        tempCanvas.width = w;
        tempCanvas.height = h;
        const tCtx = tempCanvas.getContext('2d');
        if (!tCtx) throw new Error("No temp context");

        tCtx.drawImage(canvas, sx, sy, w, h, 0, 0, w, h);

        const contextDataUrl = tempCanvas.toDataURL('image/png');
        const base64Data = contextDataUrl.split(',')[1] ?? '';

        requestDraw();

        // Use ImageService for generation (Edit Mode / Magic Fill)
        const result = await Editing.editImage({
            image: { mimeType: 'image/png', data: base64Data },
            prompt: prompt
        });

        if (result) {
            addCanvasImage({
                id: result.id,
                base64: result.url,
                x: wx, y: wy, width: ww, height: wh,
                aspect: ww / wh,
                projectId: currentProjectId,
                prompt: prompt,
                parentId: selectedCanvasImageId || undefined,
                originalX: wx, originalY: wy,
                originalWidth: ww, originalHeight: wh,
                parentOffsetX: selectedCanvasImageId ? (wx - (canvasImages.find(i => i.id === selectedCanvasImageId)?.x || 0)) : undefined,
                parentOffsetY: selectedCanvasImageId ? (wy - (canvasImages.find(i => i.id === selectedCanvasImageId)?.y || 0)) : undefined,
            });

            addToHistory({
                id: result.id,
                url: result.url,
                type: 'image',
                prompt: prompt,
                timestamp: Date.now(),
                projectId: currentProjectId,
                origin: 'generated'
            });
        } else {
            // Fallback to pure generation if edit returns null (unlikely)
            const results = await ImageGeneration.generateImages({
                prompt: prompt,
                count: 1,
                aspectRatio: "1:1"
            });
            if (results.length > 0) {
                const res = results[0]!;
                addCanvasImage({
                    id: res.id,
                    base64: res.url,
                    x: wx, y: wy, width: ww, height: wh,
                    aspect: ww / wh,
                    projectId: currentProjectId,
                    prompt: prompt,
                    parentId: selectedCanvasImageId || undefined,
                    originalX: wx, originalY: wy,
                    originalWidth: ww, originalHeight: wh,
                    parentOffsetX: selectedCanvasImageId ? (wx - (canvasImages.find(i => i.id === selectedCanvasImageId)?.x || 0)) : undefined,
                    parentOffsetY: selectedCanvasImageId ? (wy - (canvasImages.find(i => i.id === selectedCanvasImageId)?.y || 0)) : undefined,
                });

                addToHistory({
                    id: res.id,
                    url: res.url,
                    type: 'image',
                    prompt: prompt,
                    timestamp: Date.now(),
                    projectId: currentProjectId,
                    origin: 'generated'
                });
            } else {
                // ISSUE-1395 (audit): both paths returned nothing and no
                // error was raised — the overlay closed silently with no
                // result, no history entry, and no feedback.
                toast.error('Generation returned no image. Please try again.');
            }
        }
    } catch (e: unknown) {
        logger.error(e instanceof Error ? e.message : String(e));
        const isQuota = e instanceof Error && (e.name === 'QuotaExceededError' || ('code' in e && (e as { code?: string }).code === 'QUOTA_EXCEEDED'));
        if (isQuota && e instanceof Error) {
            toast.error(e.message || 'Quota exceeded during generation.');
        } else if (e instanceof Error) {
            toast.error(`Generation failed: ${e.message}`);
        } else {
            toast.error('Generation failed: An unknown error occurred.');
        }
    } finally {
        setIsGenerating(false);
        setTool('select');
    }
}

/** What flattening reads from the canvas. */
export interface CanvasFlattenContext {
    canvasImages: StoreState['canvasImages'];
    imageCache: MutableRefObject<Map<string, HTMLImageElement>>;
    currentProjectId: StoreState['currentProjectId'];
    addCanvasImage: StoreState['addCanvasImage'];
    removeCanvasImage: StoreState['removeCanvasImage'];
    selectCanvasImage: StoreState['selectCanvasImage'];
    saveDesignVersion: StoreState['saveDesignVersion'];
    setFlattenRevision: (revision: { flattenedId: string; sources: CanvasImage[] } | null) => void;
    toast: ReturnType<typeof useToast>;
}

/** Merge every canvas image into one, keeping the sources so the flatten can be undone. */
export async function flattenInfiniteCanvas(ctx: CanvasFlattenContext): Promise<void> {
    const {
        canvasImages,
        imageCache,
        currentProjectId,
        addCanvasImage,
        removeCanvasImage,
        selectCanvasImage,
        saveDesignVersion,
        setFlattenRevision,
        toast,
    } = ctx;
    if (canvasImages.length <= 1) {
        toast.success("Nothing to flatten");
        return;
    }

    const unavailableLayer = canvasImages.find((img) => {
        const image = imageCache.current.get(img.id);
        return !image || !image.complete || image.naturalWidth <= 0;
    });
    if (unavailableLayer) {
        toast.error(`Cannot flatten yet: layer ${unavailableLayer.id.slice(0, 8)} is still loading or unavailable.`);
        return;
    }

    // A flatten replaces every source layer. Persist the exact pre-flatten
    // document before the destructive state change so recovery survives a
    // reload, unlike the short-lived in-component Undo control.
    try {
        const durable = await saveDesignVersion(`Before flatten — ${new Date().toLocaleString()}`);
        if (!durable) {
            // ISSUE-1395 (audit): the cloud revision failed (e.g. the
            // full-res canvas state exceeds the Firestore document
            // limit). Proceed with an honest warning — the in-session
            // Undo still works, but reload recovery will not.
            logger.warn('Pre-flatten revision was not persisted to the cloud.');
            toast.warning('Pre-flatten revision could not be saved to the cloud — Undo works only until you leave this page.');
        }
    } catch (error) {
        logger.error('Could not save a recoverable pre-flatten revision:', error);
        toast.error('Flatten was not performed because its recovery revision could not be saved.');
        return;
    }

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    canvasImages.forEach(img => {
        const w = img.width ?? 0;
        const h = img.height ?? 0;
        if (img.x < minX) minX = img.x;
        if (img.y < minY) minY = img.y;
        if (img.x + w > maxX) maxX = img.x + w;
        if (img.y + h > maxY) maxY = img.y + h;
    });

    if (minX === Infinity) return;

    const w = maxX - minX;
    const h = maxY - minY;

    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = w;
    tempCanvas.height = h;
    const tCtx = tempCanvas.getContext('2d');
    if (!tCtx) return;

    // Ensure we draw in the right order (z-index is array order)
    canvasImages.forEach(img => {
        const image = imageCache.current.get(img.id);
        if (image && image.complete && image.naturalWidth > 0) {
            tCtx.drawImage(image, img.x - minX, img.y - minY, img.width ?? 0, img.height ?? 0);
        }
    });

    let dataUrl: string;
    try {
        dataUrl = tempCanvas.toDataURL('image/png');
    } catch (error: unknown) {
        logger.error('Failed to flatten canvas:', error);
        toast.error('Could not flatten layers. The original layers were preserved.');
        return;
    }
    
    // Create the replacement only after every source was rendered. Keep an
    // in-memory revision so this destructive-looking action has an immediate undo.
    const sourceRevision = canvasImages.map(image => ({ ...image }));
    const newId = crypto.randomUUID();
    canvasImages.forEach(img => removeCanvasImage(img.id));
    addCanvasImage({
        id: newId,
        base64: dataUrl,
        x: minX,
        y: minY,
        width: w,
        height: h,
        aspect: w / h,
        projectId: currentProjectId,
        prompt: "Flattened Canvas"
    });
    setFlattenRevision({ flattenedId: newId, sources: sourceRevision });
    selectCanvasImage(newId);
    toast.success("Layers flattened successfully. Undo is available until the next flatten.");
}
