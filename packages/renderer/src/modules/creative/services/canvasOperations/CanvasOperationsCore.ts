import { artworkArtboardBounds, canvasStateDimensions, canvasViewportSize } from '@/modules/creative/services/canvasStateDimensions';
import * as fabric from 'fabric';

declare module 'fabric' {
    interface FabricObjectProps {
        data?: Record<string, unknown>;
        id?: string;
    }

    interface Canvas {
        toJSON(propertyFilter?: string[]): unknown;
    }
}
import { scaleImageToCanvas } from '@/lib/canvasUtils';
import { STUDIO_COLORS } from '@/modules/creative/constants';
import { logger } from '@/utils/logger';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';

export interface MaskData {
    mimeType: string;
    data: string;
    prompt: string;
    colorId: string;
    referenceImage?: { mimeType: string; data: string };
}

export interface PreparedMasks {
    baseImage: { mimeType: string; data: string };
    masks: MaskData[];
}

export interface CanvasTextProperties {
    text: string;
    fontFamily: string;
    fontSize: number;
    fill: string;
}

export interface LayerInfo {
    id: string;
    name: string;
    type: string;
    visible: boolean;
    locked: boolean;
    isBaseImage: boolean;
    isAnnotation: boolean;
}

/** Properties that carry edit identity and annotation semantics through an export restore. */
export const CANVAS_SERIALIZATION_PROPERTIES = ['data', 'id'] as const;

/**
 * Canvas operations core: the fabric canvas and its state, initialization and viewport,
 * history (undo/redo), content checks, disposal, serialization and the batch export.
 * CanvasEditingOperations and CanvasOperationsService build on it.
 */
export abstract class CanvasOperationsCore {
    /** Close the polygon being drawn (CanvasEditingOperations). */
    protected abstract finishPolygon(color: string): void;
    protected canvas: fabric.Canvas | null = null;
    protected _pathCreatedHandler: ((e: { path: fabric.FabricObject }) => void) | null = null;
    protected _activeColorId: string = '';
    /** Track blob URLs so we can revoke them on dispose to prevent memory leaks */
    protected _activeBlobUrls: string[] = [];
    protected _persistentImageSources = new Map<string, string>();
    protected _historyStack: string[] = [];
    protected _redoStack: string[] = [];
    protected _isUndoingRedoing: boolean = false;
    protected _initializingCanvases = new WeakSet<fabric.Canvas>();
    protected _maxHistory: number = 50;
    protected _viewportContainer: HTMLElement | null = null;
    protected _viewportObserver: ResizeObserver | null = null;
    protected _exportingDimensions = false;

    protected fitCanvasToViewport(): void {
        const canvas = this.canvas;
        const container = this._viewportContainer;
        if (!canvas || !container || this._exportingDimensions || this._initializingCanvases.has(canvas)) return;
        const size = canvasViewportSize(
            { width: canvas.getWidth(), height: canvas.getHeight() },
            { width: Math.max(0, container.clientWidth - 24), height: Math.max(0, container.clientHeight - 24) },
        );
        if (size) canvas.setDimensions(size, { cssOnly: true });
    }

    // Advanced Tools State
    protected _activeTool: 'select' | 'line' | 'polygon' | 'text' | 'brush' = 'select';
    protected _isDrawing: boolean = false;
    protected _currentShape: fabric.FabricObject | null = null;
    protected _startX: number = 0;
    protected _startY: number = 0;
    protected _points: { x: number; y: number }[] = [];

    /**
     * Load a Fabric.js Image from URL without tainting the export canvas.
     *
     * Strategy:
     *  1. Prefer a blob URL for known remote storage assets so the browser never
     *     has to guess about canvas safety.
     *  2. Fall back to direct anonymous loading for sources that are already same-origin
     *     or are clearly CORS-safe.
     */
    protected async loadImageSafe(url: string): Promise<fabric.Image> {
        const playableUrl = await resolveStorageUrl(url);

        // High-performance async decoding (off main thread) helper
        const loadOffThread = (sourceUrl: string, crossOrigin?: string): Promise<fabric.Image> => {
            return new Promise((resolve, reject) => {
                const htmlImg = new Image();
                if (crossOrigin) htmlImg.crossOrigin = crossOrigin;
                
                htmlImg.onload = async () => {
                    try {
                        // This moves image decoding off the main thread to prevent UI stuttering
                        await htmlImg.decode();
                        const img = new fabric.Image(htmlImg);
                        if (img.width && img.width > 0 && img.height && img.height > 0) {
                            resolve(img);
                        } else {
                            reject(new Error('Image has zero dimensions after decode'));
                        }
                    } catch (e) {
                        // Fallback if decode() fails
                        const img = new fabric.Image(htmlImg);
                        if (img.width && img.width > 0) {
                            resolve(img);
                        } else {
                            reject(e);
                        }
                    }
                };
                htmlImg.onerror = reject;
                htmlImg.src = sourceUrl;
            });
        };

        // Fast path for data URIs — no CORS issues possible
        if (playableUrl.startsWith('data:')) {
            try {
                return await loadOffThread(playableUrl);
            } catch (e) {
                logger.warn('[CanvasOps] Off-thread data URI load failed, falling back to fromURL:', e);
                return fabric.Image.fromURL(playableUrl, { crossOrigin: 'anonymous' });
            }
        }

        // Prefer the blob path for ANY cross-origin http(s) URL — not just the two
        // legacy hosts. The bucket's own *.firebasestorage.app domain, signed URLs,
        // and CDNs all taint the canvas if loaded directly without CORS (ISSUE-478).
        const isRemoteHttp = /^https?:\/\//i.test(playableUrl);
        const isSameOrigin = typeof window !== 'undefined' && playableUrl.startsWith(window.location.origin);
        const shouldPreferBlob = isRemoteHttp && !isSameOrigin;

        // Attempt 1: Use a blob URL for remote storage sources to avoid canvas taint.
        if (shouldPreferBlob) {
            try {
                const { safeStorageFetch } = await import('@/services/storage/safeStorageFetch');
                const { blob } = await safeStorageFetch(playableUrl);
                const blobUrl = URL.createObjectURL(blob);
                this._activeBlobUrls.push(blobUrl);
                this._persistentImageSources.set(blobUrl, playableUrl);

                const img = await loadOffThread(blobUrl);
                logger.info('[CanvasOps] Image loaded via blob URL (preferred for storage assets)');
                return img;
            } catch (blobErr: unknown) {
                logger.warn('[CanvasOps] Preferred blob load failed for storage asset, falling back to direct CORS-safe load:', blobErr);
            }
        }

        // Attempt 2: Direct load with crossOrigin for sources that are already safe.
        try {
                return await loadOffThread(playableUrl, 'anonymous');
        } catch (directErr: unknown) {
            logger.warn('[CanvasOps] Direct image load failed (likely CORS), attempting blob fallback:', directErr);
        }

        // Attempt 3: Fetch via safeStorageFetch → blob URL (bypasses CORS)
        try {
            const { safeStorageFetch } = await import('@/services/storage/safeStorageFetch');
            const { blob } = await safeStorageFetch(playableUrl);
            const blobUrl = URL.createObjectURL(blob);
            this._activeBlobUrls.push(blobUrl);
            this._persistentImageSources.set(blobUrl, playableUrl);

            const img = await loadOffThread(blobUrl);
            logger.info('[CanvasOps] Image loaded via blob URL fallback');
            return img;
        } catch (blobErr: unknown) {
            logger.warn('[CanvasOps] Blob fallback failed:', blobErr);
        }

        throw new Error(`All CORS-safe image load strategies failed for URL: ${url}`);
    }

    /**
     * Place a loaded Fabric image onto the canvas, sizing it to fit.
     */
    protected placeImageOnCanvas(
        img: fabric.Image,
        maxWidth: number,
        maxHeight: number
    ): void {
        if (!this.canvas) return;

        const imgW = img.width ?? 800;
        const imgH = img.height ?? 600;
        const fitScale = Math.min(maxWidth / imgW, maxHeight / imgH, 1);
        const canvasW = Math.round(imgW * fitScale);
        const canvasH = Math.round(imgH * fitScale);
        this.canvas.setDimensions({ width: canvasW, height: canvasH });

        img.set('data', { isBaseImage: true });
        scaleImageToCanvas(img, this.canvas);
        this.canvas.add(img);
        this.canvas.renderAll();
    }

    /**
     * Initialize a Fabric.js canvas with optional image.
     * Includes CORS-resilient image loading with automatic fallback.
     */
    initialize(
        canvasElement: HTMLCanvasElement,
        imageUrl?: string,
        onReady?: () => void | Promise<void>,
        onChange?: (reason?: 'restore') => void,
        onTextSelection?: (properties: CanvasTextProperties | null) => void
    ): fabric.Canvas {
        // ISSUE-1391: re-initializing while a canvas is already live wraps the
        // element a second time (fabric replaceChild's a new container over the
        // old one), leaving orphaned DOM that a later dispose() calls
        // removeChild on → "The node to be removed is not a child of this
        // node". Dispose any existing instance first so the element is always
        // wrapped exactly once.
        if (this.canvas) {
            this.dispose();
        }

        // Dynamic sizing: read container dimensions instead of hardcoded 800x600
        const container = canvasElement.parentElement;
        this._viewportContainer = container;
        const maxWidth = container ? Math.max(container.clientWidth - 24, 400) : 800;
        const maxHeight = container ? Math.max(container.clientHeight - 24, 300) : 600;

        this.canvas = new fabric.Canvas(canvasElement, {
            width: maxWidth,
            height: maxHeight,
            backgroundColor: '#1a1a1a',
        });

        if (container && typeof ResizeObserver !== 'undefined') {
            this._viewportObserver = new ResizeObserver(() => this.fitCanvasToViewport());
            this._viewportObserver.observe(container);
        }

        const initializedCanvas = this.canvas;
        this._initializingCanvases.add(initializedCanvas);
        const establishBaseline = () => {
            this._initializingCanvases.delete(initializedCanvas);
            if (this.canvas !== initializedCanvas) return;
            this._historyStack = [];
            this._redoStack = [];
            this.saveHistoryState();
            this.fitCanvasToViewport();
            onChange?.('restore');
        };
        const notifyReady = () => {
            if (!onReady) {
                establishBaseline();
                return;
            }
            void Promise.resolve(onReady()).then(establishBaseline).catch((err: unknown) => {
                establishBaseline();
                logger.error('[CanvasOps] Canvas ready callback failed:', err);
            });
        };
        if (imageUrl) {
            this.loadImageSafe(imageUrl)
                .then((img: fabric.Image) => {
                    if (this.canvas !== initializedCanvas) return;
                    this.placeImageOnCanvas(img, maxWidth, maxHeight);
                    notifyReady();
                })
                .catch((err: unknown) => {
                    if (this.canvas !== initializedCanvas) return;
                    logger.error('[CanvasOps] All image load strategies failed:', err);
                    // Still call onReady so UI doesn't hang, but canvas will be empty
                    notifyReady();
                });
        } else {
            notifyReady();
        }

        if (onTextSelection) {
            const syncTextSelection = () => {
                const selected = this.canvas?.getActiveObject();
                onTextSelection(selected instanceof fabric.IText ? {
                    text: selected.text,
                    fontFamily: selected.fontFamily,
                    fontSize: selected.fontSize,
                    fill: typeof selected.fill === 'string' ? selected.fill : '#000000',
                } : null);
            };
            this.canvas.on('selection:created', syncTextSelection);
            this.canvas.on('selection:updated', syncTextSelection);
            this.canvas.on('selection:cleared', syncTextSelection);
            this.canvas.on('object:modified', syncTextSelection);
            this.canvas.on('text:changed', syncTextSelection);
        }

        if (onChange) {
            const wrappedChange = () => {
                if (this._initializingCanvases.has(initializedCanvas)) return;
                if (!this._isUndoingRedoing) {
                    this.saveHistoryState();
                }
                onChange();
            };
            this.canvas.on('object:modified', wrappedChange);
            this.canvas.on('text:changed', wrappedChange);
            this.canvas.on('object:added', wrappedChange);
            this.canvas.on('object:removed', wrappedChange);
            this.canvas.on('path:created', wrappedChange);
            this.canvas.on('mouse:dblclick', () => {
                if (this._activeTool === 'polygon' && this._points.length > 2) {
                    const color = this._activeColorId ? STUDIO_COLORS.find(c => c.id === this._activeColorId)?.hex || '#ff0000' : '#ff0000';
                    this.finishPolygon(color);
                }
            });

            this.canvas.on('mouse:down', (o) => {
                if (!this.canvas) return;
                const pointer = this.canvas.getScenePoint(o.e);

                if (this._activeTool === 'line') {
                    this._isDrawing = true;
                    this._startX = pointer.x;
                    this._startY = pointer.y;
                    const color = this._activeColorId ? STUDIO_COLORS.find(c => c.id === this._activeColorId)?.hex || '#ff0000' : '#ff0000';
                    this._currentShape = new fabric.Line([pointer.x, pointer.y, pointer.x, pointer.y], {
                        stroke: color,
                        strokeWidth: 2,
                        selectable: false,
                        data: { isAnnotation: true }
                    });
                    this.canvas.add(this._currentShape);
                } else if (this._activeTool === 'polygon') {
                    this._points.push({ x: pointer.x, y: pointer.y });
                    const color = this._activeColorId ? STUDIO_COLORS.find(c => c.id === this._activeColorId)?.hex || '#ff0000' : '#ff0000';
                    if (this._points.length === 1) {
                        this._currentShape = new fabric.Polyline(this._points, {
                            stroke: color,
                            strokeWidth: 2,
                            fill: 'transparent',
                            selectable: false,
                            data: { isAnnotation: true }
                        });
                        this.canvas.add(this._currentShape);
                    } else {
                        (this._currentShape as fabric.Polyline).set({ points: [...this._points] });
                    }
                } else if (this._activeTool === 'text') {
                    const text = new fabric.IText('Edit Me', {
                        left: pointer.x,
                        top: pointer.y,
                        fill: this._activeColorId ? STUDIO_COLORS.find(c => c.id === this._activeColorId)?.hex || '#ffffff' : '#ffffff',
                        fontSize: 24,
                        data: { isAnnotation: true }
                    });
                    this.canvas.add(text);
                    this.canvas.setActiveObject(text);
                    text.enterEditing();
                    this.canvas.renderAll();
                    this.saveHistoryState();
                }
                this.canvas.renderAll();
            });

            this.canvas.on('mouse:move', (o) => {
                if (!this.canvas || !this._isDrawing || !this._currentShape) return;
                const pointer = this.canvas.getScenePoint(o.e);

                if (this._activeTool === 'line') {
                    let endX = pointer.x;
                    let endY = pointer.y;

                    if (o.e.shiftKey) {
                        const angle = Math.atan2(pointer.y - this._startY, pointer.x - this._startX);
                        const dist = Math.sqrt(Math.pow(pointer.x - this._startX, 2) + Math.pow(pointer.y - this._startY, 2));
                        const snapAngle = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
                        endX = this._startX + dist * Math.cos(snapAngle);
                        endY = this._startY + dist * Math.sin(snapAngle);
                    }

                    (this._currentShape as fabric.Line).set({ x2: endX, y2: endY });
                    this.canvas.renderAll();
                }
            });

            this.canvas.on('mouse:up', () => {
                if ((this._activeTool === 'line' || this._activeTool === 'brush') && this._isDrawing) {
                    this._isDrawing = false;
                    this._currentShape = null;
                    this.saveHistoryState();
                }
            });
        }

        // Initial state save
        this.saveHistoryState();

        return this.canvas;
    }

    protected saveHistoryState(): void {
        if (!this.canvas) return;
        const json = JSON.stringify(this.serializeCanvasState());
        
        // Only push if it's different from the top of the stack
        if (this._historyStack.length === 0 || this._historyStack[this._historyStack.length - 1] !== json) {
            this._historyStack.push(json);
            if (this._historyStack.length > this._maxHistory) {
                this._historyStack.shift();
            }
            // Clear redo stack on new action
            this._redoStack = [];
        }
    }

    /** Explicit, undoable recovery for legacy artboards with excessive margins.
     * Includes hidden artwork so making a layer visible later cannot clip it.
     * No pixel resampling, raster replacement, or automatic legacy inference.
     */
    fitArtboardToArtwork(): boolean {
        if (!this.canvas) return false;
        const objects = this.canvas.getObjects();
        const artwork = objects.filter(obj => !this.isAnnotation(obj));
        const bounds = artworkArtboardBounds(artwork.map(obj => obj.getBoundingRect()));
        if (!bounds) return false;
        if (bounds.left === 0 && bounds.top === 0 &&
            bounds.width === this.canvas.getWidth() && bounds.height === this.canvas.getHeight()) return false;
        this.saveHistoryState();
        this.canvas.discardActiveObject();
        objects.forEach(obj => {
            obj.set({ left: (obj.left ?? 0) - bounds.left, top: (obj.top ?? 0) - bounds.top });
            obj.setCoords();
        });
        this.canvas.setDimensions({ width: bounds.width, height: bounds.height });
        this.canvas.renderAll();
        this.saveHistoryState();
        // Fabric setters do not emit a mutation. Notify the regular dirty /
        // autosave path only once the complete translated artboard is ready.
        this.fitCanvasToViewport();
        this.canvas.fire('object:modified', { target: artwork[0] });
        return true;
    }

    async undo(): Promise<void> {
        if (!this.canvas || this._historyStack.length <= 1) return;

        this._isUndoingRedoing = true;
        const currentState = this._historyStack.pop();
        if (currentState) {
            this._redoStack.push(currentState);
        }

        const previousState = this._historyStack[this._historyStack.length - 1];
        if (previousState) {
            // Route through the CORS-safe loadFromJSON (ISSUE-478) instead of calling
            // fabric's loadFromJSON directly — the raw call reloads the base image
            // straight from its remote http src with no crossOrigin handling, so a
            // flaky/missing CORS header on the storage bucket silently drops the
            // image while every vector annotation (text, bounding boxes) still loads.
            await this.loadFromJSON(previousState);
        }
        this._isUndoingRedoing = false;
    }

    async redo(): Promise<void> {
        if (!this.canvas || this._redoStack.length === 0) return;

        this._isUndoingRedoing = true;
        const nextState = this._redoStack.pop();
        if (nextState) {
            this._historyStack.push(nextState);
            await this.loadFromJSON(nextState);
        }
        this._isUndoingRedoing = false;
    }

    canUndo(): boolean {
        return this._historyStack.length > 1;
    }

    canRedo(): boolean {
        return this._redoStack.length > 0;
    }

    /**
     * Check if canvas has meaningful content (not just an empty dark background).
     * Used to prevent saving blank canvases.
     */
    hasContent(): boolean {
        if (!this.canvas) return false;
        // A canvas has content if it has at least one visible object
        const objects = this.canvas.getObjects();
        return objects.some(obj => obj.visible !== false);
    }

    /**
     * True when the editable canvas has a real artwork layer, not just masks or
     * annotation objects. Used to recover from stale/blank saved Fabric states.
     */
    hasBaseImage(): boolean {
        if (!this.canvas) return false;

        const canvasWidth = this.canvas.getWidth();
        const canvasHeight = this.canvas.getHeight();

        return this.canvas.getObjects().some(obj => {
            if (obj.visible === false || obj.type !== 'image') return false;
            if ((obj.opacity ?? 1) <= 0) return false;

            const data = (obj as fabric.Object & { data?: Record<string, unknown> }).data;
            if (data?.isSegmentationMask || data?.isAnnotation || data?.isBoundingBox) {
                return false;
            }

            const objectWithSize = obj as fabric.Object & {
                getScaledWidth?: () => number;
                getScaledHeight?: () => number;
            };
            const width = objectWithSize.getScaledWidth?.() ?? ((obj.width ?? 0) * (obj.scaleX ?? 1));
            const height = objectWithSize.getScaledHeight?.() ?? ((obj.height ?? 0) * (obj.scaleY ?? 1));
            if (width <= 1 || height <= 1) return false;

            const left = obj.left ?? 0;
            const top = obj.top ?? 0;
            const intersectsViewport =
                left + width > 0 &&
                top + height > 0 &&
                left < canvasWidth &&
                top < canvasHeight;
            if (!intersectsViewport) return false;

            return data?.isBaseImage === true || !this.isAnnotation(obj);
        });
    }

    /**
     * Load the selected asset as the base artwork if restored JSON did not
     * contain one. This keeps the editor usable even when an old autosave only
     * captured an empty canvas or annotations.
     */
    async ensureBaseImage(imageUrl?: string): Promise<boolean> {
        if (!this.canvas || !imageUrl || this.hasBaseImage()) return false;

        const recoveringCanvas = this.canvas;
        const img = await this.loadImageSafe(imageUrl);
        if (this.canvas !== recoveringCanvas) return false;
        img.set('data', { isBaseImage: true });
        scaleImageToCanvas(img, this.canvas);
        this.canvas.add(img);
        this.canvas.sendObjectToBack(img);
        this.canvas.renderAll();
        this.saveHistoryState();

        return true;
    }

    /**
     * Dispose of the canvas and cleanup
     *
     * ISSUE-1391: fabric's dispose() walks the DOM (cleanupDOM removeChild /
     * replaceChild) and can throw "The node to be removed is not a child of
     * this node" when React has already torn down part of the subtree (e.g.
     * unmounting the editor while a fabric wrapper is still registered). This
     * method must never throw: an exception here propagates into React's
     * unmount and surfaces as a raw DOM error to the user.
     */
    dispose(): void {
        this._viewportObserver?.disconnect();
        this._viewportObserver = null;
        this._viewportContainer = null;
        const canvas = this.canvas;
        this.canvas = null;
        if (canvas) {
            try {
                // Clean up path:created handler to prevent memory leaks
                if (this._pathCreatedHandler) {
                    canvas.off('path:created', this._pathCreatedHandler);
                }
                canvas.dispose();
            } catch (error) {
                logger.warn('[CanvasOps] fabric dispose raced the DOM teardown; forcing wrapper cleanup', error);
                // fabric may have partially removed the wrapper — detach any
                // remaining fabric-owned container so React's own removeChild
                // on the original <canvas> cannot hit an orphaned parent.
                try {
                    const el = canvas.getElement?.();
                    const wrapper = el?.parentElement;
                    if (wrapper && wrapper !== el && wrapper.parentNode) {
                        wrapper.parentNode.replaceChild(el, wrapper);
                    }
                } catch { /* best-effort; original node removal is React's job */ }
            }
        }
        this._pathCreatedHandler = null;
        // Revoke blob URLs created during CORS fallback to free memory
        this._activeBlobUrls.forEach(url => {
            try { URL.revokeObjectURL(url); } catch { /* ignore */ }
        });
        this._activeBlobUrls = [];
        this._persistentImageSources.clear();
        this._activeColorId = '';
    }

    /**
     * Get the current canvas instance
     */
    getCanvas(): fabric.Canvas | null {
        return this.canvas;
    }

    isAnnotation(obj: fabric.Object): boolean {
        if (!obj) return false;
        const type = obj.type?.toLowerCase();
        const data = (obj as unknown as { data?: Record<string, unknown> }).data;
        
        // Explicitly marked as base image? Not an annotation.
        if (data?.isBaseImage) return false;
        
        // Fabric.js paths are always annotations in this context
        if (type === 'path') return true;
        
        // Groups containing annotations (or being used for mask drawing)
        if (type === 'group') return true;
        
        // Explicitly marked as annotation metadata
        if (data?.isBoundingBox || data?.isSegmentationMask || data?.colorId || data?.isAnnotation) return true;
        
        return false;
    }

    /**
     * Retrieves the base image as a data URI (excluding annotations like paths).
     */
    getBaseImageBase64(): string | null {
        if (!this.canvas) return null;
        
        const originalObjects = this.canvas.getObjects();
        const maskObjects = originalObjects.filter(obj => this.isAnnotation(obj));
        
        const originalBg = this.canvas.backgroundColor;
        
        try {
            // Hide masks
            maskObjects.forEach(obj => (obj.visible = false));
            this.canvas.backgroundColor = '#000000';
            
            this.canvas.renderAll();
            
            const baseDataUrl = this.canvas.toDataURL({ format: 'png', multiplier: 1 });
            return baseDataUrl;
        } finally {
            // Restore
            maskObjects.forEach(obj => (obj.visible = true));
            this.canvas.backgroundColor = originalBg;
            this.canvas.renderAll();
        }
    }

    /**
     * Requirement 107: Fabric.js Canvas Batching
     * Generates a batch of creative assets across multiple dimensions from a single canvas.
     */
    async exportBatchDimensions(): Promise<{
        tiktok: string;   // 9:16
        instagram: string; // 1:1
        youtube: string;   // 16:9
    } | null> {
        const exportCanvas = this.canvas;
        if (!exportCanvas) return null;

        const originalWidth = this.canvas.getWidth();
        const originalHeight = this.canvas.getHeight();
        const jsonState = JSON.stringify(this.serializeCanvasState());
        this._exportingDimensions = true;

        const exportForDimensions = async (targetWidth: number, targetHeight: number): Promise<string> => {
            this.canvas!.setDimensions({ width: targetWidth, height: targetHeight });

            // Using fabric.Canvas.getObjects directly since group scale could be problematic with clip paths
            const objects = this.canvas!.getObjects();
            
            // Filter out annotations for the export
            const annotationObjects = objects.filter(obj => this.isAnnotation(obj));
            const visibilitySnapshot = annotationObjects.map(obj => obj.visible);
            
            let dataUrl = '';
            
            try {
                // Hide annotations
                annotationObjects.forEach(obj => (obj.visible = false));
                
                // Hide active selection controls if any
                const activeObject = this.canvas!.getActiveObject();
                if (activeObject) {
                    this.canvas!.discardActiveObject();
                }

                // Get visible objects (content only)
                const visibleObjects = this.canvas!.getObjects().filter(obj => obj.visible !== false);

                if (visibleObjects.length > 0) {
                    const group = new fabric.Group(visibleObjects);

                    const scaleX = targetWidth / originalWidth;
                    const scaleY = targetHeight / originalHeight;
                    const scale = Math.min(scaleX, scaleY) * 0.95; // 95% fit

                    group.scale(scale);
                    this.canvas!.centerObject(group);
                    group.setCoords();

                    // Fabric 6 uses remove() or destroys implicitly by returning objects
                    group.removeAll();
                    this.canvas!.renderAll();
                }

                dataUrl = this.canvas!.toDataURL({
                    format: 'png',
                    quality: 1,
                    multiplier: 1
                });
            } finally {
                // Restore annotation visibility BEFORE restoring JSON, just in case
                annotationObjects.forEach((obj, i) => (obj.visible = visibilitySnapshot[i] ?? true));
            }

            // Route through the CORS-safe loadFromJSON (ISSUE-478) instead of calling
            // fabric's loadFromJSON directly — same base-image-drop risk as the
            // undo()/redo() bug this export restore step shared the pattern with.
            this._isUndoingRedoing = true;
            try {
                await this.loadFromJSON(jsonState);
            } finally {
                this._isUndoingRedoing = false;
            }
            return dataUrl;
        };

        try {
            // TikTok / Reels (9:16)
            const tiktok = await exportForDimensions(1080, 1920);

            // Instagram Feed / Carousel (4:5)
            if (this.canvas !== exportCanvas) return null;
            const instagram = await exportForDimensions(1080, 1350);

            // YouTube Wide (16:9)
            if (this.canvas !== exportCanvas) return null;
            const youtube = await exportForDimensions(1920, 1080);

            if (this.canvas !== exportCanvas) return null;
            // Restore canvas
            this.canvas.setDimensions({ width: originalWidth, height: originalHeight });
            this.canvas.renderAll();

            return { tiktok, instagram, youtube };
        } catch (error: unknown) {
            logger.error('[CanvasBatching] Failed to export batch dimensions:', error);
            if (this.canvas !== exportCanvas) return null;
            this._isUndoingRedoing = true;
            try {
                await this.loadFromJSON(jsonState);
                if (this.canvas !== exportCanvas) return null;
                this.canvas.setDimensions({ width: originalWidth, height: originalHeight });
                this.canvas.renderAll();
            } finally {
                this._isUndoingRedoing = false;
            }
            return null;
        } finally {
            this._exportingDimensions = false;
            this.fitCanvasToViewport();
        }
    }

    /** Snapshot the stage with its objects for undo and reopening. */
    protected serializeCanvasState(): Record<string, unknown> {
        if (!this.canvas) return {};
        return {
            ...this.canvas.toObject([...CANVAS_SERIALIZATION_PROPERTIES]),
            width: this.canvas.getWidth(),
            height: this.canvas.getHeight(),
        };
    }

    /**
     * Export canvas to JSON string.
     *
     * Strips ephemeral AI-detection overlays (ID Objects bounding boxes and
     * their label text) before serializing. Those are transient analysis
     * artifacts for reasoning about the scene — persisting them meant every
     * reload resurrected the green detection boxes with no way to tell they
     * weren't part of the artwork. Segmentation masks are kept because they
     * carry the user's magic-fill edit intent for the session.
     */
    async toJSON(): Promise<unknown> {
        if (!this.canvas) return null;
        const json = this.serializeCanvasState() as { objects?: Array<{ data?: Record<string, unknown> }> };
        if (json && Array.isArray(json.objects)) {
            json.objects = json.objects.filter(obj => !obj?.data?.isBoundingBox);
            this.restorePersistentImageSources(json);
        }
        return json;
    }

    protected restorePersistentImageSources(node: unknown): void {
        if (!node || typeof node !== 'object') return;
        const object = node as { src?: string; objects?: unknown[] };
        if (object.src && this._persistentImageSources.has(object.src)) {
            object.src = this._persistentImageSources.get(object.src)!;
        }
        object.objects?.forEach(child => this.restorePersistentImageSources(child));
    }

    /**
     * Load canvas from JSON string
     */
    async loadFromJSON(json: string): Promise<void> {
        const restoringCanvas = this.canvas;
        if (!restoringCanvas) return;
        try {
            const parsed = JSON.parse(json);
            // Old autosaves can contain blob URLs revoked when the previous
            // editor closed. Drop those unrecoverable images so ensureBaseImage
            // can restore the selected gallery artwork instead of staying blank.
            const removeExpiredSources = (node: { objects?: Array<{ src?: string; objects?: unknown[] }> }) => {
                if (!Array.isArray(node.objects)) return;
                node.objects = node.objects.filter(object => !object.src?.startsWith('blob:') || this._persistentImageSources.has(object.src));
                node.objects.forEach(object => removeExpiredSources(object as typeof node));
            };
            removeExpiredSources(parsed);
            // CRITICAL (ISSUE-478): Fabric's loadFromJSON reloads images straight from
            // their stored http `src` with no crossOrigin, which TAINTS the canvas when
            // the bucket lacks CORS — every later toDataURL() then throws. Swap remote
            // image sources to same-origin blob URLs BEFORE handing the JSON to Fabric.
            await this._sanitizeRemoteImageSources(parsed);
            if (this.canvas !== restoringCanvas) return;
            await restoringCanvas.loadFromJSON(parsed);
            if (this.canvas !== restoringCanvas) return;
            const base = restoringCanvas.getObjects().find(obj =>
                obj.type?.toLowerCase() === 'image' &&
                (obj as fabric.Object & { data?: { isBaseImage?: boolean } }).data?.isBaseImage);
            const dimensions = canvasStateDimensions(parsed, base?.getBoundingRect(), restoringCanvas.getObjects()
                .filter(obj => !(obj as fabric.Object & { data?: { isBoundingBox?: boolean } }).data?.isBoundingBox)
                .map(obj => obj.getBoundingRect()));
            if (dimensions) restoringCanvas.setDimensions(dimensions);
            this.fitCanvasToViewport();
            restoringCanvas.renderAll();
        } catch (e: unknown) {
            const message = e instanceof Error ? e.message : 'Unknown error';
            logger.error(`Failed to load canvas from JSON: ${message}`);
        }
    }

    /**
     * Walk a parsed Fabric JSON tree and replace any remote http(s) image `src`
     * with a same-origin blob URL (fetched via safeStorageFetch), so reviving the
     * canvas can never taint it regardless of bucket CORS state (ISSUE-478).
     */
    protected async _sanitizeRemoteImageSources(node: unknown): Promise<void> {
        if (!node || typeof node !== 'object') return;
        const obj = node as { src?: unknown; crossOrigin?: unknown; objects?: unknown };

        if (typeof obj.src === 'string' && /^https?:\/\//i.test(obj.src)) {
            try {
                const { safeStorageFetch } = await import('@/services/storage/safeStorageFetch');
                const { blob } = await safeStorageFetch(obj.src);
                const blobUrl = URL.createObjectURL(blob);
                this._activeBlobUrls.push(blobUrl);
                this._persistentImageSources.set(blobUrl, obj.src);
                obj.src = blobUrl;
                obj.crossOrigin = 'anonymous';
            } catch (e: unknown) {
                logger.warn('[CanvasOps] Could not blob-swap restored image src; may taint canvas:', e);
                obj.crossOrigin = 'anonymous';
            }
        }

        if (Array.isArray(obj.objects)) {
            for (const child of obj.objects) {
                await this._sanitizeRemoteImageSources(child);
            }
        }
    }

    /**
     * Check if canvas is initialized
     */
    isInitialized(): boolean {
        return this.canvas !== null;
    }
}
