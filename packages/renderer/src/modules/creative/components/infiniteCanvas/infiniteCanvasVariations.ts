/** Infinite canvas image variations: generate a batch around the selected image, and retry a failed batch. */
import type { StoreState } from '@/core/store';
import type { useToast } from '@/core/context/ToastContext';
import { ImageGeneration } from '@/services/image/ImageGenerationService';
import { fetchAsBase64 } from '@/services/storage/safeStorageFetch';
import { logger } from '@/utils/logger';

/** What generating variations reads from the canvas. */
export interface CanvasVariationsContext {
    selectedCanvasImageId: StoreState['selectedCanvasImageId'];
    canvasImages: StoreState['canvasImages'];
    currentProjectId: StoreState['currentProjectId'];
    addCanvasImage: StoreState['addCanvasImage'];
    addToHistory: StoreState['addToHistory'];
    setFailedVariationBatch: StoreState['setFailedVariationBatch'];
    setIsGenerating: (generating: boolean) => void;
    toast: ReturnType<typeof useToast>;
}

/** Generate variations of the selected image and place them around it. */
export async function generateCanvasVariations(ctx: CanvasVariationsContext): Promise<void> {
    const {
        selectedCanvasImageId,
        canvasImages,
        currentProjectId,
        addCanvasImage,
        addToHistory,
        setFailedVariationBatch,
        setIsGenerating,
        toast,
    } = ctx;
    if (!selectedCanvasImageId) return;
    const selectedImg = canvasImages.find(img => img.id === selectedCanvasImageId);
    if (!selectedImg) return;

    setIsGenerating(true);
    try {
        let base64Data = selectedImg.base64;
        let mimeType = 'image/png';

        if (base64Data.startsWith('http')) {
            const fetched = await fetchAsBase64(base64Data);
            base64Data = fetched.base64;
            mimeType = fetched.mimeType;
        } else if (base64Data.startsWith('data:')) {
            const parts = base64Data.split(',');
            mimeType = parts[0]?.split(':')[1]?.split(';')[0] || 'image/png';
            base64Data = parts[1] || '';
        }

        const prompt = selectedImg.prompt || "A visually stunning variation of this image, keeping the exact same structure and composition but enhancing the details.";

        // Run 4 parallel requests to bypass "Multiple candidates is not enabled for this model" error
        const requestNonce = `${Date.now()}-${crypto.randomUUID()}`;
        const generatePromises = Array.from({ length: 4 }).map((_, requestIndex) =>
            ImageGeneration.generateImages({
                prompt: prompt,
                count: 1,
                sourceImages: [{ mimeType, data: base64Data }],
                // ImageGenerationService coalesces identical concurrent calls.
                // A unique seed makes each requested variation a distinct job.
                seed: `${requestNonce}-${requestIndex}`,
            })
        );

        const settledResults = await Promise.allSettled(generatePromises);
        const successfulResults = settledResults.flatMap((settled, requestIndex) => (
            settled.status === 'fulfilled'
                ? settled.value.map((result) => ({ result, requestIndex }))
                : []
        ));
        const failedCount = settledResults.filter((settled) => (
            settled.status === 'rejected' || settled.value.length === 0
        )).length;
        const failedSlots = settledResults.flatMap((settled, requestIndex) => (
            settled.status === 'rejected' || settled.value.length === 0 ? [requestIndex] : []
        ));

        if (successfulResults.length > 0) {
            const padding = 40;
            const ww = selectedImg.width ?? 512;
            const wh = selectedImg.height ?? 512;
            
            const positions = [
                { x: selectedImg.x + ww + padding, y: selectedImg.y },
                { x: selectedImg.x + ww + padding, y: selectedImg.y + wh + padding },
                { x: selectedImg.x, y: selectedImg.y + wh + padding },
                { x: selectedImg.x + ww + padding + ww + padding, y: selectedImg.y }
            ];

            successfulResults.forEach(({ result: res, requestIndex }) => {
                const pos = positions[requestIndex % 4]!;
                addCanvasImage({
                    id: res.id,
                    base64: res.url,
                    x: pos.x, y: pos.y, width: ww, height: wh,
                    aspect: ww / wh,
                    projectId: currentProjectId,
                    prompt: prompt,
                    parentId: selectedCanvasImageId,
                    originalX: pos.x, originalY: pos.y,
                    originalWidth: ww, originalHeight: wh,
                    parentOffsetX: pos.x - selectedImg.x,
                    parentOffsetY: pos.y - selectedImg.y,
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
            });
            
            if (failedCount > 0) {
                setFailedVariationBatch({ source: { ...selectedImg }, prompt, mimeType, base64Data, projectId: currentProjectId, slots: failedSlots });
                toast.warning(`Generated ${successfulResults.length} variation${successfulResults.length === 1 ? '' : 's'}; ${failedCount} failed.`);
            } else {
                setFailedVariationBatch(null);
                toast.success(`Generated ${successfulResults.length} variations!`);
            }
        } else {
            setFailedVariationBatch({ source: { ...selectedImg }, prompt, mimeType, base64Data, projectId: currentProjectId, slots: failedSlots });
            toast.error('All variation requests failed. Your source image is unchanged.');
        }
    } catch (e: unknown) {
        logger.error(e instanceof Error ? e.message : String(e));
        toast.error('Failed to generate variations.');
    } finally {
        setIsGenerating(false);
    }
}

/** What retrying a failed variation batch reads from the canvas. */
export interface RetryVariationsContext {
    failedVariationBatch: StoreState['failedVariationBatch'];
    canvasImages: StoreState['canvasImages'];
    currentProjectId: StoreState['currentProjectId'];
    addCanvasImage: StoreState['addCanvasImage'];
    addToHistory: StoreState['addToHistory'];
    setFailedVariationBatch: StoreState['setFailedVariationBatch'];
    setIsGenerating: (generating: boolean) => void;
    toast: ReturnType<typeof useToast>;
}

/** Retry the variations of the last batch that failed, in the same project. */
export async function retryFailedCanvasVariations(ctx: RetryVariationsContext): Promise<void> {
    const {
        failedVariationBatch,
        canvasImages,
        currentProjectId,
        addCanvasImage,
        addToHistory,
        setFailedVariationBatch,
        setIsGenerating,
        toast,
    } = ctx;
    const batch = failedVariationBatch;
    if (!batch || batch.projectId !== currentProjectId) {
        toast.error('Failed variation batch belongs to a different project and cannot be retried here.');
        return;
    }
    if (!canvasImages.some(image => image.id === batch.source.id)) {
        toast.error('The original variation source is no longer on this canvas.');
        return;
    }
    setIsGenerating(true);
    try {
        const retryNonce = `${Date.now()}-${crypto.randomUUID()}`;
        const settled = await Promise.allSettled(batch.slots.map((slot) => ImageGeneration.generateImages({
            prompt: batch.prompt, count: 1, sourceImages: [{ mimeType: batch.mimeType, data: batch.base64Data }],
            seed: `${retryNonce}-${slot}`,
        })));
        const stillFailed: number[] = [];
        const padding = 40;
        const width = batch.source.width ?? 512;
        const height = batch.source.height ?? 512;
        const positions = [
            { x: batch.source.x + width + padding, y: batch.source.y },
            { x: batch.source.x + width + padding, y: batch.source.y + height + padding },
            { x: batch.source.x, y: batch.source.y + height + padding },
            { x: batch.source.x + width + padding + width + padding, y: batch.source.y },
        ];
        let recovered = 0;
        settled.forEach((result, retryIndex) => {
            const slot = batch.slots[retryIndex]!;
            if (result.status !== 'fulfilled' || result.value.length === 0) {
                stillFailed.push(slot);
                return;
            }
            result.value.forEach(asset => {
                const position = positions[slot]!;
                addCanvasImage({ id: asset.id, base64: asset.url, x: position.x, y: position.y, width, height, aspect: width / height, projectId: currentProjectId, prompt: batch.prompt, parentId: batch.source.id, originalX: position.x, originalY: position.y, originalWidth: width, originalHeight: height, parentOffsetX: position.x - batch.source.x, parentOffsetY: position.y - batch.source.y });
                addToHistory({ id: asset.id, url: asset.url, type: 'image', prompt: batch.prompt, timestamp: Date.now(), projectId: currentProjectId, origin: 'generated' });
                recovered += 1;
            });
        });
        setFailedVariationBatch(stillFailed.length ? { ...batch, slots: stillFailed } : null);
        if (recovered > 0) toast.success(`Recovered ${recovered} failed variation${recovered === 1 ? '' : 's'}.`);
        if (stillFailed.length) toast.warning(`${stillFailed.length} variation slot${stillFailed.length === 1 ? '' : 's'} still failed and can be retried.`);
    } catch (error) {
        logger.error('[InfiniteCanvas] Failed variation retry error:', error);
        toast.error('Failed variations could not be retried. Your completed variants are safe.');
    } finally {
        setIsGenerating(false);
    }
}
