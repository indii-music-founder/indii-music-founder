import React, { useRef, useEffect, useLayoutEffect, useCallback, useState } from 'react';
import { useStore } from '@/core/store';
import type { CanvasImage } from '@/core/store/slices/creative/creativeHistorySlice';
import { useShallow } from 'zustand/react/shallow';
import { imageAnalysisService, type DetectedObject } from '@/services/image/ImageAnalysisService';
import { Loader2, Sparkles, Send, Crop } from 'lucide-react';
import { InfiniteCanvasHUD } from '@/modules/creative/components/InfiniteCanvasHUD';
import { useToast } from '@/core/context/ToastContext';
import { logger } from '@/utils/logger';
import { fetchAsBase64 } from '@/services/storage/safeStorageFetch';
import { dropOntoInfiniteCanvas } from '@/modules/creative/components/infiniteCanvas/infiniteCanvasDrop';
import { fillCanvasRegion, flattenInfiniteCanvas } from '@/modules/creative/components/infiniteCanvas/infiniteCanvasEdits';
import { generateCanvasVariations, retryFailedCanvasVariations } from '@/modules/creative/components/infiniteCanvas/infiniteCanvasVariations';
import { drawInfiniteCanvasClean, drawInfiniteCanvasScene } from '@/modules/creative/components/infiniteCanvas/infiniteCanvasDrawing';

export default function InfiniteCanvas() {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const imageUploadRef = useRef<HTMLInputElement>(null);
    const {
        canvasImages,
        addCanvasImage,
        updateCanvasImage,
        removeCanvasImage,
        selectedCanvasImageId,
        selectCanvasImage,
        currentProjectId,
        addToHistory,
        saveDesignVersion,
        failedVariationBatch,
        setFailedVariationBatch,
        setRightPanelTab
    } = useStore(useShallow(state => ({
        canvasImages: state.canvasImages,
        addCanvasImage: state.addCanvasImage,
        updateCanvasImage: state.updateCanvasImage,
        removeCanvasImage: state.removeCanvasImage,
        selectedCanvasImageId: state.selectedCanvasImageId,
        selectCanvasImage: state.selectCanvasImage,
        currentProjectId: state.currentProjectId,
        addToHistory: state.addToHistory,
        saveDesignVersion: state.saveDesignVersion,
        failedVariationBatch: state.failedVariationBatch,
        setFailedVariationBatch: state.setFailedVariationBatch,
        setRightPanelTab: state.setRightPanelTab
    })));
    const toast = useToast();

    // Camera State (Refs for performance)
    const scaleRef = useRef(1);
    const offsetRef = useRef({ x: 0, y: 0 });

    const [tool, setTool] = useState<'pan' | 'select' | 'generate' | 'crop'>('pan');
    const [isGenerating, setIsGenerating] = useState(false);
    const [isDetectingObjects, setIsDetectingObjects] = useState(false);
    const [promptOverlay, setPromptOverlay] = useState<{ sx: number, sy: number, w: number, h: number } | null>(null);
    const [cropOverlay, setCropOverlay] = useState<{ sx: number, sy: number, w: number, h: number } | null>(null);
    const [promptText, setPromptText] = useState("");
    // ISSUE-1362: the Adaptive Fill action had no prompt input — it always ran
    // a hardcoded extension prompt, so the user could not say what to change.
    // Default preserves the original behavior; the user can now override it.
    const [adaptiveFillPrompt, setAdaptiveFillPrompt] = useState("Naturally extend the image to fill any empty space, matching the existing style, lighting, and composition.");
    const [detectedObjects, setDetectedObjects] = useState<{ sourceImageId: string; objects: DetectedObject[] } | null>(null);
    const [flattenRevision, setFlattenRevision] = useState<{ flattenedId: string; sources: CanvasImage[] } | null>(null);

    // Interaction State
    const isDragging = useRef(false);
    const lastPos = useRef({ x: 0, y: 0 });
    const dragImageId = useRef<string | null>(null);
    const isResizing = useRef<string | null>(null); // 'tl', 'tr', 'bl', 'br'
    const dragAccumulator = useRef({ x: 0, y: 0 });
    const resizeAccumulator = useRef({ x: 0, y: 0, w: 0, h: 0 });
    const selectionStart = useRef<{ x: number, y: number } | null>(null);
    const imageCache = useRef<Map<string, HTMLImageElement>>(new Map());
    const rafId = useRef<number | null>(null);
    const drawRef = useRef<() => void>(() => {});

    // Native wheel/resize listeners and image-load callbacks outlive the render
    // that created them. Resolve the scene when the frame runs so those paths
    // cannot clear the canvas using an obsolete image list.
    const requestDraw = useCallback(() => {
        if (rafId.current !== null) cancelAnimationFrame(rafId.current);
        rafId.current = requestAnimationFrame(() => {
            rafId.current = null;
            drawRef.current();
        });
    }, []);

    useEffect(() => () => {
        if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    }, []);

    // Keep the drawing surface aligned to the actual Studio workspace. Window
    // dimensions are larger than this panel whenever navigation or context rails
    // are visible, which otherwise leaves clipped, incorrectly targeted canvas space.
    useEffect(() => {
        const canvas = canvasRef.current;
        const container = canvas?.parentElement;
        if (!canvas || !container) return;

        const resize = () => {
            const rect = container.getBoundingClientRect();
            const width = Math.max(1, Math.floor(rect.width || window.innerWidth));
            const height = Math.max(1, Math.floor(rect.height || window.innerHeight));
            if (canvas.width !== width || canvas.height !== height) {
                canvas.width = width;
                canvas.height = height;
                requestDraw();
            }
        };

        const observer = typeof ResizeObserver !== 'undefined'
            ? new ResizeObserver(resize)
            : null;

        window.addEventListener('resize', resize);
        resize();
        observer?.observe(container);

        return () => {
            window.removeEventListener('resize', resize);
            observer?.disconnect();
        };
    }, [requestDraw]);

    // Draw Loop - only for Store/Tool changes
    useEffect(() => {
        requestDraw();
    }, [canvasImages, detectedObjects, selectedCanvasImageId, tool, requestDraw]);

    const draw = () => {
        drawInfiniteCanvasScene({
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
        });
    };

    useLayoutEffect(() => {
        drawRef.current = draw;
    });

    // Event Handlers
    const handleMouseDown = (e: React.MouseEvent) => {
        const rect = canvasRef.current!.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const scale = scaleRef.current;
        const offset = offsetRef.current;

        lastPos.current = { x: cx, y: cy };
        isDragging.current = true;
        dragAccumulator.current = { x: 0, y: 0 }; // Reset accumulator

        if (tool === 'generate' || tool === 'crop') {
            selectionStart.current = { x: cx, y: cy };
            return;
        }

        // Hit Test
        const wx = (cx - offset.x) / scale;
        const wy = (cy - offset.y) / scale;

        // Check resize handles of selected image first
        if (selectedCanvasImageId && tool === 'select') {
            const img = canvasImages.find(i => i.id === selectedCanvasImageId);
            if (img) {
                const w = img.width ?? 0;
                const h = img.height ?? 0;
                const hsHit = 15 / scale; // slightly larger hit area
                
                const corners = [
                    { id: 'tl', x: img.x, y: img.y },
                    { id: 'tr', x: img.x + w, y: img.y },
                    { id: 'bl', x: img.x, y: img.y + h },
                    { id: 'br', x: img.x + w, y: img.y + h }
                ];
                
                for (const corner of corners) {
                    if (wx >= corner.x - hsHit && wx <= corner.x + hsHit &&
                        wy >= corner.y - hsHit && wy <= corner.y + hsHit) {
                        isResizing.current = corner.id;
                        dragImageId.current = img.id;
                        resizeAccumulator.current = { x: 0, y: 0, w: 0, h: 0 };
                        return;
                    }
                }
            }
        }

        // Check top-most image first
        for (let i = canvasImages.length - 1; i >= 0; i--) {
            const img = canvasImages[i]!;
            // Ensure width/height are numbers (fallback to 0)
            const w = img.width ?? 0;
            const h = img.height ?? 0;
            if (wx >= img.x && wx <= img.x + w && wy >= img.y && wy <= img.y + h) {
                if (tool === 'select') {
                    selectCanvasImage(img.id);
                    dragImageId.current = img.id;
                    return;
                }
            }
        }

        // If no hit or pan tool
        selectCanvasImage(null);
    };

    const handleMouseMove = (e: React.MouseEvent) => {
        if (!isDragging.current) return;

        const rect = canvasRef.current!.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const dx = cx - lastPos.current.x;
        const dy = cy - lastPos.current.y;
        const scale = scaleRef.current;

        lastPos.current = { x: cx, y: cy };

        if (tool === 'generate' || tool === 'crop') {
            requestDraw(); // Redraw selection box
            return;
        }

        if (dragImageId.current && isResizing.current && tool === 'select') {
            const img = canvasImages.find(i => i.id === dragImageId.current);
            if (!img) return;
            
            const dw = dx / scale;
            const aspect = img.aspect || (img.width! / img.height!);
            
            let deltaW = 0;
            if (isResizing.current === 'br' || isResizing.current === 'tr') {
                deltaW = dw;
            } else {
                deltaW = -dw;
            }
            
            const proposedW = img.width! + resizeAccumulator.current.w + deltaW;
            if (proposedW > 20) {
                const newW = proposedW;
                const newH = newW / aspect;
                
                resizeAccumulator.current.w = newW - img.width!;
                resizeAccumulator.current.h = newH - img.height!;
                
                if (isResizing.current === 'bl' || isResizing.current === 'tl') {
                    resizeAccumulator.current.x = img.width! - newW;
                }
                if (isResizing.current === 'tl' || isResizing.current === 'tr') {
                    resizeAccumulator.current.y = img.height! - newH;
                }
            }
            requestDraw();
            return;
        }

        if (dragImageId.current && tool === 'select') {
            dragAccumulator.current.x += dx / scale;
            dragAccumulator.current.y += dy / scale;
            requestDraw();
        } else {
            // Pan logic: direct ref update + draw call (no react render)
            offsetRef.current = {
                x: offsetRef.current.x + dx,
                y: offsetRef.current.y + dy
            };
            requestDraw();
        }
    };

    const handleMouseUp = async () => {
        isDragging.current = false;

        if (dragImageId.current && tool === 'select') {
            const img = canvasImages.find(i => i.id === dragImageId.current);
            if (img) {
                if (isResizing.current) {
                    if (resizeAccumulator.current.w !== 0 || resizeAccumulator.current.h !== 0) {
                        updateCanvasImage(dragImageId.current, {
                            x: img.x + resizeAccumulator.current.x,
                            y: img.y + resizeAccumulator.current.y,
                            width: img.width! + resizeAccumulator.current.w,
                            height: img.height! + resizeAccumulator.current.h
                        });
                    }
                } else if (dragAccumulator.current.x !== 0 || dragAccumulator.current.y !== 0) {
                    const dx = dragAccumulator.current.x;
                    const dy = dragAccumulator.current.y;
                    
                    updateCanvasImage(dragImageId.current, {
                        x: img.x + dx,
                        y: img.y + dy
                    });

                    // Move children along with the parent
                    canvasImages.forEach(cImg => {
                        if (cImg.parentId === img.id) {
                            updateCanvasImage(cImg.id, {
                                x: cImg.x + dx,
                                y: cImg.y + dy
                            });
                        }
                    });
                }
            }
        }

        isResizing.current = null;
        dragImageId.current = null;

        if ((tool === 'generate' || tool === 'crop') && selectionStart.current) {
            const sx = selectionStart.current.x;
            const sy = selectionStart.current.y;
            const ex = lastPos.current.x;
            const ey = lastPos.current.y;

            const w = Math.abs(ex - sx);
            const h = Math.abs(ey - sy);

            if (w > 20 && h > 20) {
                if (tool === 'generate') {
                    setPromptOverlay({ sx: Math.min(sx, ex), sy: Math.min(sy, ey), w, h });
                    setPromptText("");
                } else if (tool === 'crop') {
                    setCropOverlay({ sx: Math.min(sx, ex), sy: Math.min(sy, ey), w, h });
                }
            }
            selectionStart.current = null;
            requestDraw();
        }
    };

    useEffect(() => {
        const canvas = canvasRef.current;
        if (!canvas) return;

        const onWheel = (e: WheelEvent) => {
            e.preventDefault();
            const scale = scaleRef.current;
            const offset = offsetRef.current;

            const z = Math.exp(e.deltaY * -0.001);
            const newScale = Math.min(Math.max(scale * z, 0.1), 5);

            const rect = canvas.getBoundingClientRect();
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;

            // Update refs directly
            offsetRef.current = {
                x: mx - (mx - offset.x) * (newScale / scale),
                y: my - (my - offset.y) * (newScale / scale)
            };
            scaleRef.current = newScale;

            requestDraw();
        };

        canvas.addEventListener('wheel', onWheel, { passive: false });
        return () => {
            canvas.removeEventListener('wheel', onWheel);
        };
    }, [requestDraw]);

    /**
     * Draws the canvas content cleanly (no selection box, no selection borders, no tool overlays).
     * Used for capturing clean image data before sending to Autonomous editing.
     */
    const drawClean = () => {
        drawInfiniteCanvasClean({
            canvasRef,
            scaleRef,
            offsetRef,
            imageCache,
            canvasImages,
        });
    };

    const handleGeneration = async (sx: number, sy: number, w: number, h: number, prompt: string) => {
        await fillCanvasRegion(sx, sy, w, h, prompt, {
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
        });
    };

    const handleGenerateVariations = async () => {
        await generateCanvasVariations({
            selectedCanvasImageId,
            canvasImages,
            currentProjectId,
            addCanvasImage,
            addToHistory,
            setFailedVariationBatch,
            setIsGenerating,
            toast,
        });
    };

    const handleRetryFailedVariations = async () => {
        await retryFailedCanvasVariations({
            failedVariationBatch,
            canvasImages,
            currentProjectId,
            addCanvasImage,
            addToHistory,
            setFailedVariationBatch,
            setIsGenerating,
            toast,
        });
    };


    const handleCrop = async (sx: number, sy: number, w: number, h: number, adaptiveFill: boolean) => {
        setCropOverlay(null);
        if (adaptiveFill) {
            // ISSUE-1362: use the user's prompt (defaulted to the standard
            // extension instruction) instead of a hardcoded string.
            const fillPrompt = adaptiveFillPrompt.trim() || "Naturally extend the image to fill any empty space, matching the existing style, lighting, and composition.";
            await handleGeneration(sx, sy, w, h, fillPrompt);
        } else {
            const scale = scaleRef.current;
            const offset = offsetRef.current;
            const wx = (sx - offset.x) / scale;
            const wy = (sy - offset.y) / scale;
            const ww = w / scale;
            const wh = h / scale;

            const canvas = canvasRef.current;
            if (!canvas) return;
            drawClean();

            const tempCanvas = document.createElement('canvas');
            tempCanvas.width = w;
            tempCanvas.height = h;
            const tCtx = tempCanvas.getContext('2d');
            if (!tCtx) return;

            tCtx.drawImage(canvas, sx, sy, w, h, 0, 0, w, h);

            const dataUrl = tempCanvas.toDataURL('image/png');

            // ISSUE-1395 (audit): cropping used to delete EVERY board layer —
            // an empty or off-target crop rect wiped the whole board (and,
            // with the project-scoping leak, other projects' images). Only
            // layers intersecting the crop rect are replaced by the crop.
            const cropRect = { left: wx, top: wy, right: wx + ww, bottom: wy + wh };
            let removedAny = false;
            canvasImages.forEach(img => {
                const intersects = img.x < cropRect.right
                    && img.x + (img.width || 0) > cropRect.left
                    && img.y < cropRect.bottom
                    && img.y + (img.height || 0) > cropRect.top;
                if (intersects) {
                    removeCanvasImage(img.id);
                    removedAny = true;
                }
            });
            if (!removedAny) {
                toast.error('Nothing to crop — the crop area contains no images.');
                return;
            }

            const newId = crypto.randomUUID();
            addCanvasImage({
                id: newId,
                base64: dataUrl,
                x: wx,
                y: wy,
                width: ww,
                height: wh,
                aspect: ww / wh,
                projectId: currentProjectId,
                prompt: "Cropped Canvas"
            });
            
            addToHistory({
                id: newId,
                url: dataUrl,
                type: 'image',
                prompt: "Cropped Canvas",
                timestamp: Date.now(),
                projectId: currentProjectId,
                origin: 'generated'
            });

            selectCanvasImage(newId);
            setTool('select');
            toast.success("Canvas cropped successfully!");
            requestDraw();
        }
    };

    const handleFlatten = async () => {
        await flattenInfiniteCanvas({
            canvasImages,
            imageCache,
            currentProjectId,
            addCanvasImage,
            removeCanvasImage,
            selectCanvasImage,
            saveDesignVersion,
            setFlattenRevision,
            toast,
        });
    };

    const handleUndoFlatten = () => {
        if (!flattenRevision) return;
        const flattenedStillExists = canvasImages.some(image => image.id === flattenRevision.flattenedId);
        if (!flattenedStillExists) {
            setFlattenRevision(null);
            toast.error('Cannot undo flatten because its replacement layer was removed.');
            return;
        }
        removeCanvasImage(flattenRevision.flattenedId);
        // ISSUE-1395 (audit): appending restored sources at the array end put
        // them ABOVE layers added after the flatten (array order is z-order
        // on this board). Prepend the sources in their original order so
        // post-flatten layers stay on top, matching the original hierarchy.
        useStore.setState((state: { canvasImages?: CanvasImage[] }) => ({
            canvasImages: [...flattenRevision!.sources, ...(state.canvasImages || [])].slice(-20),
        }));
        selectCanvasImage(flattenRevision.sources[flattenRevision.sources.length - 1]?.id ?? null);
        setFlattenRevision(null);
        toast.success('Flatten undone. Original layers were restored.');
    };

    const handleZoomIn = () => {
        scaleRef.current = Math.min(scaleRef.current * 1.2, 5);
        requestDraw();
    };

    const handleZoomOut = () => {
        scaleRef.current = Math.max(scaleRef.current / 1.2, 0.1);
        requestDraw();
    };

    const handleDetectObjects = async () => {
        if (!canvasRef.current || isDetectingObjects) return;

        const targetImage = (selectedCanvasImageId
            ? canvasImages.find(image => image.id === selectedCanvasImageId)
            : null) ?? canvasImages[canvasImages.length - 1];

        if (!targetImage) {
            toast.info("Add an image before running object detection.");
            return;
        }

        setIsDetectingObjects(true);
        try {
            const sourceUrl = targetImage.base64;
            const dataUrl = sourceUrl.startsWith('http')
                ? await fetchAsBase64(sourceUrl).then(({ base64, mimeType }) => `data:${mimeType};base64,${base64}`)
                : sourceUrl;
            const objects = await imageAnalysisService.detectObjects(dataUrl);
            setDetectedObjects({ sourceImageId: targetImage.id, objects });

            if (objects.length > 0) {
                toast.success(`Detected ${objects.length} object${objects.length === 1 ? '' : 's'}.`);
            } else {
                toast.info('No prominent objects detected.');
            }
        } catch (error) {
            logger.error('[InfiniteCanvas] Object detection failed', error);
            setDetectedObjects(null);
            toast.error('Object detection failed.');
        } finally {
            setIsDetectingObjects(false);
            requestDraw();
        }
    };

    const addLocalImageFile = (
        file: File,
        placement?: { x: number; y: number; attachToParent?: boolean },
    ) => {
        if (!file.type.startsWith('image/')) {
            toast.error("Only image files are supported in Image Studio.");
            return;
        }

        const reader = new FileReader();
        reader.onerror = () => toast.error(`Could not read ${file.name}.`);
        reader.onload = (event) => {
            const dataUrl = event.target?.result;
            const canvas = canvasRef.current;
            if (typeof dataUrl !== 'string' || !canvas) return;

            const image = new window.Image();
            image.onload = () => {
                const naturalWidth = image.naturalWidth || image.width;
                const naturalHeight = image.naturalHeight || image.height;
                if (!naturalWidth || !naturalHeight) {
                    toast.error(`Could not determine the dimensions of ${file.name}.`);
                    return;
                }

                const rect = canvas.getBoundingClientRect();
                const scale = scaleRef.current;
                const offset = offsetRef.current;
                const screenX = placement?.x ?? rect.width / 2;
                const screenY = placement?.y ?? rect.height / 2;
                const worldCenterX = (screenX - offset.x) / scale;
                const worldCenterY = (screenY - offset.y) / scale;
                const aspect = naturalWidth / naturalHeight;
                const maxDisplayDimension = Math.max(
                    160,
                    Math.min(512, (Math.min(rect.width, rect.height) * 0.65) / scale),
                );
                const fitScale = Math.min(1, maxDisplayDimension / Math.max(naturalWidth, naturalHeight));
                const width = Math.max(1, naturalWidth * fitScale);
                const height = Math.max(1, naturalHeight * fitScale);
                const x = worldCenterX - width / 2;
                const y = worldCenterY - height / 2;
                const newId = crypto.randomUUID();

                let parentId: string | undefined;
                let parentOffsetX: number | undefined;
                let parentOffsetY: number | undefined;
                if (placement?.attachToParent) {
                    for (let i = canvasImages.length - 1; i >= 0; i--) {
                        const candidate = canvasImages[i]!;
                        if (
                            worldCenterX >= candidate.x
                            && worldCenterX <= candidate.x + candidate.width
                            && worldCenterY >= candidate.y
                            && worldCenterY <= candidate.y + candidate.height
                        ) {
                            parentId = candidate.id;
                            parentOffsetX = x - candidate.x;
                            parentOffsetY = y - candidate.y;
                            break;
                        }
                    }
                }

                addCanvasImage({
                    id: newId,
                    base64: dataUrl,
                    x,
                    y,
                    width,
                    height,
                    aspect,
                    projectId: currentProjectId,
                    parentId,
                    originalX: x,
                    originalY: y,
                    originalWidth: width,
                    originalHeight: height,
                    parentOffsetX,
                    parentOffsetY,
                    prompt: file.name,
                });
                selectCanvasImage(newId);
                setTool('select');
                toast.success(`${file.name} added to Image Studio.`);
            };
            image.onerror = () => toast.error(`Could not decode ${file.name}.`);
            image.src = dataUrl;
        };
        reader.readAsDataURL(file);
    };

    const handleImageUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (file) addLocalImageFile(file);
        event.target.value = '';
    };

    const handleDrop = async (e: React.DragEvent) => {
        await dropOntoInfiniteCanvas(e, {
            canvasRef,
            scaleRef,
            offsetRef,
            canvasImages,
            currentProjectId,
            addCanvasImage,
            addLocalImageFile,
            toast,
        });
    };

    const handleDoubleClick = (e: React.MouseEvent) => {
        const rect = canvasRef.current!.getBoundingClientRect();
        const cx = e.clientX - rect.left;
        const cy = e.clientY - rect.top;
        const scale = scaleRef.current;
        const offset = offsetRef.current;

        const wx = (cx - offset.x) / scale;
        const wy = (cy - offset.y) / scale;

        // Find the top-most clicked image
        for (let i = canvasImages.length - 1; i >= 0; i--) {
            const img = canvasImages[i]!;
            const w = img.width ?? 0;
            const h = img.height ?? 0;
            if (wx >= img.x && wx <= img.x + w && wy >= img.y && wy <= img.y + h) {
                // Check if we can realign it to parent
                if (img.parentId && img.parentOffsetX !== undefined && img.parentOffsetY !== undefined) {
                    const parent = canvasImages.find(p => p.id === img.parentId);
                    if (parent) {
                        updateCanvasImage(img.id, {
                            x: parent.x + img.parentOffsetX,
                            y: parent.y + img.parentOffsetY,
                            width: img.originalWidth ?? img.width,
                            height: img.originalHeight ?? img.height
                        });
                        toast.success("Realigned to parent");
                        return;
                    }
                }
                
                // Fallback: Check if we can realign to original coords
                if (img.originalX !== undefined && img.originalY !== undefined) {
                    updateCanvasImage(img.id, {
                        x: img.originalX,
                        y: img.originalY,
                        width: img.originalWidth ?? img.width,
                        height: img.originalHeight ?? img.height
                    });
                    toast.success("Restored original position");
                }
                return;
            }
        }
    };

    const applyCropPreset = (targetW: number, targetH: number) => {
        if (!cropOverlay) return;
        const scale = scaleRef.current;
        // The preset sizes are in world coordinates for output, but cropOverlay expects screen coordinates
        const screenW = targetW * scale;
        const screenH = targetH * scale;
        const cx = cropOverlay.sx + cropOverlay.w / 2;
        const cy = cropOverlay.sy + cropOverlay.h / 2;
        setCropOverlay({
            sx: cx - screenW / 2,
            sy: cy - screenH / 2,
            w: screenW,
            h: screenH
        });
        requestDraw();
    };

    return (
        <div className="relative w-full h-full overflow-hidden bg-[#151515]">
            <input
                ref={imageUploadRef}
                type="file"
                accept="image/*"
                className="hidden"
                tabIndex={-1}
                data-testid="canvas-image-upload-input"
                onChange={handleImageUpload}
            />
            <canvas
                ref={canvasRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                onMouseLeave={handleMouseUp}
                onDoubleClick={handleDoubleClick}
                onDragOver={(e) => e.preventDefault()}
                onDrop={handleDrop}
                className="block w-full h-full cursor-crosshair touch-none"
                data-testid="infinite-canvas-surface"
            />

            {/* HUD */}
            <InfiniteCanvasHUD
                tool={tool}
                setTool={setTool}
                selectedCanvasImageId={selectedCanvasImageId}
                removeCanvasImage={removeCanvasImage}
                onFlatten={handleFlatten}
                onUndoFlatten={handleUndoFlatten}
                canUndoFlatten={!!flattenRevision}
                onGenerateVariations={handleGenerateVariations}
                onRetryFailedVariations={handleRetryFailedVariations}
                failedVariationCount={failedVariationBatch?.slots.length}
                onZoomIn={handleZoomIn}
                onZoomOut={handleZoomOut}
                onDetectObjects={handleDetectObjects}
                onUploadImage={() => imageUploadRef.current?.click()}
                onBrowseAssets={() => setRightPanelTab('assets')}
                canFlatten={canvasImages.length > 1}
                canDetectObjects={canvasImages.length > 0}
            />

            {promptOverlay && (
                <div
                    className="absolute z-50 flex flex-col gap-2 p-3 bg-[#111] border border-white/10 rounded-lg shadow-2xl backdrop-blur-md"
                    style={{
                        left: Math.max(160, Math.min(promptOverlay.sx + promptOverlay.w / 2, window.innerWidth - 160)),
                        top: Math.min(promptOverlay.sy + promptOverlay.h + 10, window.innerHeight - 150),
                        transform: 'translateX(-50%)',
                        width: '300px'
                    }}
                >
                    <div className="flex items-center gap-2 mb-1">
                        <Sparkles className="w-4 h-4 text-green-400" />
                        <span className="text-xs text-white/70 font-medium">Generate & Outpaint</span>
                    </div>
                    <textarea
                        autoFocus
                        value={promptText}
                        onChange={e => setPromptText(e.target.value)}
                        placeholder="Describe what you want to see..."
                        data-testid="infinite-canvas-outpaint-prompt"
                        className="w-full bg-black/40 border border-white/10 rounded p-2 text-sm text-white resize-none focus:outline-none focus:border-green-500/50"
                        rows={3}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !e.shiftKey) {
                                e.preventDefault();
                                if (promptText.trim()) {
                                    const { sx, sy, w, h } = promptOverlay;
                                    setPromptOverlay(null);
                                    handleGeneration(sx, sy, w, h, promptText.trim());
                                }
                            } else if (e.key === 'Escape') {
                                setPromptOverlay(null);
                                setTool('select');
                            }
                        }}
                    />
                    <div className="flex justify-end gap-2 mt-1">
                        <button 
                            onClick={() => { setPromptOverlay(null); setTool('select'); }}
                            className="px-3 py-1 text-xs text-white/50 hover:text-white transition-colors"
                        >
                            Cancel
                        </button>
                        <button 
                            onClick={() => {
                                if (promptText.trim()) {
                                    const { sx, sy, w, h } = promptOverlay;
                                    setPromptOverlay(null);
                                    handleGeneration(sx, sy, w, h, promptText.trim());
                                }
                            }}
                            disabled={!promptText.trim()}
                            className="px-3 py-1 text-xs bg-white hover:bg-gray-200 text-black rounded transition-colors disabled:opacity-50 disabled:cursor-not-allowed flex items-center gap-1"
                        >
                            Generate <Send className="w-3 h-3" />
                        </button>
                    </div>
                </div>
            )}

            {cropOverlay && (
                <div
                    data-testid="infinite-canvas-crop-dialog"
                    className="absolute z-50 flex flex-col gap-2 p-3 bg-[#111] border border-white/10 rounded-lg shadow-2xl backdrop-blur-md"
                    style={{
                        left: Math.max(160, Math.min(cropOverlay.sx + cropOverlay.w / 2, window.innerWidth - 160)),
                        top: Math.min(cropOverlay.sy + cropOverlay.h + 10, window.innerHeight - 150),
                        transform: 'translateX(-50%)',
                        width: '300px'
                    }}
                >
                    <div className="flex items-center gap-2 mb-1">
                        <Crop className="w-4 h-4 text-blue-400" />
                        <span className="text-xs text-white/70 font-medium">Crop & Fill</span>
                    </div>
                    <div className="flex flex-col gap-2">
                        <div className="flex flex-wrap gap-1 mb-1">
                            <button onClick={() => applyCropPreset(1024, 1024)} className="px-2 py-1 text-xs text-white/80 bg-white/5 hover:bg-white/10 rounded transition-colors flex-1 text-center whitespace-nowrap">1:1</button>
                            <button onClick={() => applyCropPreset(1200, 630)} className="px-2 py-1 text-xs text-white/80 bg-white/5 hover:bg-white/10 rounded transition-colors flex-1 text-center whitespace-nowrap">Facebook</button>
                            <button onClick={() => applyCropPreset(1080, 1350)} className="px-2 py-1 text-xs text-white/80 bg-white/5 hover:bg-white/10 rounded transition-colors flex-1 text-center whitespace-nowrap">IG Port.</button>
                            <button onClick={() => applyCropPreset(1080, 1080)} className="px-2 py-1 text-xs text-white/80 bg-white/5 hover:bg-white/10 rounded transition-colors flex-1 text-center whitespace-nowrap">IG Sq.</button>
                            <button onClick={() => applyCropPreset(1500, 500)} className="px-2 py-1 text-xs text-white/80 bg-white/5 hover:bg-white/10 rounded transition-colors flex-1 text-center whitespace-nowrap">Twitter</button>
                        </div>
                        <button 
                            onClick={() => handleCrop(cropOverlay.sx, cropOverlay.sy, cropOverlay.w, cropOverlay.h, false)}
                            className="w-full px-3 py-2 text-sm text-white bg-white/10 hover:bg-white/20 rounded transition-colors"
                        >
                            Standard Crop
                        </button>
                        {/* ISSUE-1362: Adaptive Fill prompt input — the user must be
                            able to say what to change, not only accept the default
                            extension instruction. */}
                        <textarea
                            value={adaptiveFillPrompt}
                            onChange={(e) => setAdaptiveFillPrompt(e.target.value)}
                            rows={2}
                            placeholder="Describe what to generate in the selected area (e.g. 'extend the background', 'remove the cup', 'fill with studio backdrop')..."
                            className="w-full px-3 py-2 text-sm bg-black/40 border border-white/10 rounded text-white placeholder-white/30 focus:ring-1 focus:ring-green-500/50 focus:border-green-500/30 outline-none resize-none"
                            data-testid="adaptive-fill-prompt"
                            aria-label="Adaptive fill prompt"
                        />
                        <button 
                            onClick={() => handleCrop(cropOverlay.sx, cropOverlay.sy, cropOverlay.w, cropOverlay.h, true)}
                            className="w-full px-3 py-2 text-sm text-black bg-white hover:bg-gray-200 rounded transition-colors flex items-center justify-center gap-2"
                        >
                            <Sparkles className="w-4 h-4" />
                            Adaptive Fill (Autonomous)
                        </button>
                    </div>
                    <div className="flex justify-end gap-2 mt-1">
                        <button 
                            onClick={() => { setCropOverlay(null); setTool('select'); }}
                            className="px-3 py-1 text-xs text-white/50 hover:text-white transition-colors"
                        >
                            Cancel
                        </button>
                    </div>
                </div>
            )}

            {isGenerating && (
                <div className="absolute inset-0 flex items-center justify-center bg-black/50 backdrop-blur-sm z-50">
                    <div className="flex flex-col items-center gap-4">
                        <Loader2 size={28} className="animate-spin text-green-500" />
                        <p className="text-white font-bold animate-pulse">Dreaming...</p>
                    </div>
                </div>
            )}
        </div>
    );
}
