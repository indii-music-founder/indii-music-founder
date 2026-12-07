/** Infinite canvas painting: the full scene (grid, images, handles, selection, detections) and the clean capture pass. */
import type { MutableRefObject, RefObject } from 'react';
import type { StoreState } from '@/core/store';
import type { DetectedObject } from '@/services/image/ImageAnalysisService';
import { fetchAsBase64 } from '@/services/storage/safeStorageFetch';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { logger } from '@/utils/logger';

/** Draw the world-space grid behind the images. */
function drawGrid(ctx: CanvasRenderingContext2D, w: number, h: number, scale: number, offset: { x: number, y: number }) {
    const gridSize = 100;
    const startX = (-offset.x / scale) - 100;
    const startY = (-offset.y / scale) - 100;
    const endX = ((w - offset.x) / scale) + 100;
    const endY = ((h - offset.y) / scale) + 100;

    ctx.strokeStyle = '#2a2a2a';
    ctx.lineWidth = 1 / scale;
    ctx.beginPath();

    for (let x = Math.floor(startX / gridSize) * gridSize; x <= endX; x += gridSize) {
        ctx.moveTo(x, startY);
        ctx.lineTo(x, endY);
    }
    for (let y = Math.floor(startY / gridSize) * gridSize; y <= endY; y += gridSize) {
        ctx.moveTo(startX, y);
        ctx.lineTo(endX, y);
    }
    ctx.stroke();
}

/** The canvas, camera, images and interaction state the scene painter reads. */
export interface InfiniteCanvasScene {
    canvasRef: RefObject<HTMLCanvasElement | null>;
    scaleRef: MutableRefObject<number>;
    offsetRef: MutableRefObject<{ x: number; y: number }>;
    imageCache: MutableRefObject<Map<string, HTMLImageElement>>;
    requestDraw: () => void;
    canvasImages: StoreState['canvasImages'];
    selectedCanvasImageId: StoreState['selectedCanvasImageId'];
    dragImageId: MutableRefObject<string | null>;
    isResizing: MutableRefObject<string | null>;
    resizeAccumulator: MutableRefObject<{ x: number; y: number; w: number; h: number }>;
    dragAccumulator: MutableRefObject<{ x: number; y: number }>;
    selectionStart: MutableRefObject<{ x: number; y: number } | null>;
    lastPos: MutableRefObject<{ x: number; y: number }>;
    tool: 'pan' | 'select' | 'generate' | 'crop';
    detectedObjects: { sourceImageId: string; objects: DetectedObject[] } | null;
}

/** Paint the whole scene: grid, images (with live drag/resize offsets), selection handles, the selection box and detected objects. */
export function drawInfiniteCanvasScene(scene: InfiniteCanvasScene): void {
    const {
        canvasRef,
        scaleRef,
        offsetRef,
        imageCache,
        requestDraw,
        canvasImages,
        selectedCanvasImageId,
        dragImageId,
        isResizing,
        resizeAccumulator,
        dragAccumulator,
        selectionStart,
        lastPos,
        tool,
        detectedObjects,
    } = scene;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scale = scaleRef.current;
    const offset = offsetRef.current;

    // Clear
    ctx.fillStyle = '#151515';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    // Calculate visible viewport in world coordinates
    const viewportLeft = -offset.x / scale;
    const viewportTop = -offset.y / scale;
    const viewportRight = (canvas.width - offset.x) / scale;
    const viewportBottom = (canvas.height - offset.y) / scale;

    ctx.save();
    ctx.translate(offset.x, offset.y);
    ctx.scale(scale, scale);

    // Grid
    drawGrid(ctx, canvas.width, canvas.height, scale, offset);

    // Images
    canvasImages.forEach(img => {
        let image = imageCache.current.get(img.id);
        if (!image) {
            image = new window.Image();
            imageCache.current.set(img.id, image);
            
            const src = img.base64;
            if (src.startsWith('gs://')) {
                // ISSUE-1395 (audit): a gs:// URI in canvasImages.base64
                // (e.g. staged by the editor send-to-canvas flow) was
                // assigned straight to image.src — browsers cannot decode
                // it, silently breaking the layer. Resolve to a download
                // URL first.
                resolveStorageUrl(src)
                    .then((resolved) => {
                        if (resolved.startsWith('gs://')) {
                            throw new Error(`Could not resolve ${src}`);
                        }
                        return fetchAsBase64(resolved);
                    })
                    .then(({ base64, mimeType }) => {
                        if (typeof image!.removeAttribute === 'function') image!.removeAttribute('crossOrigin');
                        image!.src = `data:${mimeType};base64,${base64}`;
                    })
                    .catch(err => {
                        logger.error("Failed to load canvas image via safe fetch:", src, err);
                        if (typeof image!.removeAttribute === 'function') image!.removeAttribute('crossOrigin');
                        image!.src = src;
                    });
            } else if (src.startsWith('http')) {
                // Fetch as base64 to avoid CORS tainting issues
                fetchAsBase64(src).then(({ base64, mimeType }) => {
                    if (typeof image!.removeAttribute === 'function') image!.removeAttribute('crossOrigin');
                    image!.src = `data:${mimeType};base64,${base64}`;
                }).catch(err => {
                    logger.error("Failed to load canvas image via safe fetch:", src, err);
                    // Fallback
                    image!.crossOrigin = 'anonymous';
                    image!.src = src + (src.includes('?') ? '&' : '?') + 'cb=' + Date.now();
                });
            } else {
                if (typeof image.removeAttribute === 'function') image.removeAttribute('crossOrigin');
                image.src = src;
            }

            image.onload = () => requestDraw();
            image.onerror = () => {
                logger.error("Failed to load canvas image:", src);
            };
        }

        if (image.complete && image.naturalWidth > 0) {
            // Ensure width/height are numbers
            const w = img.width ?? 0;
            const h = img.height ?? 0;

            let drawX = img.x;
            let drawY = img.y;
            let drawW = w;
            let drawH = h;

            if (img.id === dragImageId.current) {
                if (isResizing.current) {
                    drawX += resizeAccumulator.current.x;
                    drawY += resizeAccumulator.current.y;
                    drawW += resizeAccumulator.current.w;
                    drawH += resizeAccumulator.current.h;
                } else {
                    drawX += dragAccumulator.current.x;
                    drawY += dragAccumulator.current.y;
                }
            } else if (img.parentId === dragImageId.current && !isResizing.current) {
                drawX += dragAccumulator.current.x;
                drawY += dragAccumulator.current.y;
            }

            if (drawX + drawW < viewportLeft || drawX > viewportRight ||
                drawY + drawH < viewportTop || drawY > viewportBottom) {
                return;
            }

            ctx.drawImage(image, drawX, drawY, drawW, drawH);

            if (img.id === selectedCanvasImageId) {
                ctx.strokeStyle = '#3b82f6';
                ctx.lineWidth = 4 / scale;
                ctx.strokeRect(drawX, drawY, drawW, drawH);
                
                // Draw resize handles
                ctx.fillStyle = '#ffffff';
                const hs = 10 / scale; // handle size
                ctx.fillRect(drawX - hs/2, drawY - hs/2, hs, hs); // tl
                ctx.fillRect(drawX + drawW - hs/2, drawY - hs/2, hs, hs); // tr
                ctx.fillRect(drawX - hs/2, drawY + drawH - hs/2, hs, hs); // bl
                ctx.fillRect(drawX + drawW - hs/2, drawY + drawH - hs/2, hs, hs); // br
                
                ctx.lineWidth = 1.5 / scale;
                ctx.strokeRect(drawX - hs/2, drawY - hs/2, hs, hs);
                ctx.strokeRect(drawX + drawW - hs/2, drawY - hs/2, hs, hs);
                ctx.strokeRect(drawX - hs/2, drawY + drawH - hs/2, hs, hs);
                ctx.strokeRect(drawX + drawW - hs/2, drawY + drawH - hs/2, hs, hs);
            }
        }
    });

    // ISSUE-1395 (audit): detected-object overlays were drawn AFTER
    // ctx.restore() with world coordinates — they only lined up at
    // scale=1/offset=(0,0) and drifted off position/size after any
    // pan/zoom. Draw them inside the transformed context instead.
    if (detectedObjects) {
        const sourceImage = canvasImages.find(img => img.id === detectedObjects.sourceImageId);
        if (sourceImage) {
            const labelPadX = 8 / scale;
            const labelPadY = 4 / scale;
            const labelHeight = 18 / scale;

            ctx.save();
            ctx.strokeStyle = 'rgba(168, 85, 247, 0.95)';
            ctx.fillStyle = 'rgba(168, 85, 247, 0.16)';
            ctx.lineWidth = 2 / scale;
            ctx.font = `${12 / scale}px ui-sans-serif, system-ui, sans-serif`;

            detectedObjects.objects.forEach((detected) => {
                const x = sourceImage.x + ((detected.box.xmin / 1000) * sourceImage.width);
                const y = sourceImage.y + ((detected.box.ymin / 1000) * sourceImage.height);
                const w = ((detected.box.xmax - detected.box.xmin) / 1000) * sourceImage.width;
                const h = ((detected.box.ymax - detected.box.ymin) / 1000) * sourceImage.height;

                if (w <= 0 || h <= 0) return;

                ctx.fillRect(x, y, w, h);
                ctx.strokeRect(x, y, w, h);

                const labelWidth = ctx.measureText(detected.label).width + labelPadX * 2;
                const labelY = Math.max(sourceImage.y, y - labelHeight - (2 / scale));

                ctx.fillStyle = 'rgba(17, 24, 39, 0.92)';
                ctx.fillRect(x, labelY, labelWidth, labelHeight);
                ctx.strokeRect(x, labelY, labelWidth, labelHeight);

                ctx.fillStyle = '#f5f3ff';
                ctx.fillText(detected.label, x + labelPadX, labelY + labelPadY + (8 / scale));
                ctx.fillStyle = 'rgba(168, 85, 247, 0.16)';
            });

            ctx.restore();
        }
    }

    ctx.restore();

    // Selection Box (Screen Space)
    if (selectionStart.current && (tool === 'generate' || tool === 'crop')) {
        const mx = lastPos.current.x; // Current mouse pos stored in lastPos during drag
        const my = lastPos.current.y;
        const sx = selectionStart.current.x;
        const sy = selectionStart.current.y;

        ctx.strokeStyle = tool === 'crop' ? '#3b82f6' : '#9333ea';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 5]);
        ctx.strokeRect(sx, sy, mx - sx, my - sy);
        ctx.setLineDash([]);
    }
}

/** What the clean capture pass reads. */
export interface InfiniteCanvasCleanScene {
    canvasRef: RefObject<HTMLCanvasElement | null>;
    scaleRef: MutableRefObject<number>;
    offsetRef: MutableRefObject<{ x: number; y: number }>;
    imageCache: MutableRefObject<Map<string, HTMLImageElement>>;
    canvasImages: StoreState['canvasImages'];
}

/** Paint the grid and images only (no handles or overlays), for capturing the canvas. */
export function drawInfiniteCanvasClean(scene: InfiniteCanvasCleanScene): void {
    const {
        canvasRef,
        scaleRef,
        offsetRef,
        imageCache,
        canvasImages,
    } = scene;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scale = scaleRef.current;
    const offset = offsetRef.current;

    // Clear
    ctx.fillStyle = '#151515';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(offset.x, offset.y);
    ctx.scale(scale, scale);

    // Grid (background only)
    drawGrid(ctx, canvas.width, canvas.height, scale, offset);

    // Images — NO selection borders, NO tool overlays
    canvasImages.forEach(img => {
        const image = imageCache.current.get(img.id);
        if (image && image.complete && image.naturalWidth > 0) {
            const w = img.width ?? 0;
            const h = img.height ?? 0;
            ctx.drawImage(image, img.x, img.y, w, h);
        }
    });

    ctx.restore();
    // NO selection box drawn — this is a clean capture pass
}
