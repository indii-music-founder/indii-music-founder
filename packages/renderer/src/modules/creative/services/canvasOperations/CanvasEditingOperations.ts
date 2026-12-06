import * as fabric from 'fabric';
import { exportMultiplierFor, hexToRgba, nativeExportRegion, scaleImageToCanvas } from '@/lib/canvasUtils';
import { CreativeColor } from '@/modules/creative/constants';
import { logger } from '@/utils/logger';
import { imageDataUrlToBlob } from '@/lib/imageDataUrl';
import { CanvasOperationsCore, type CanvasTextProperties } from '@/modules/creative/services/canvasOperations/CanvasOperationsCore';

/** Canvas editing operations: detections and segmentation masks, shapes and text, sketch layers, flatten and export, and the drawing tools. */
export abstract class CanvasEditingOperations extends CanvasOperationsCore {
    /** Whether a layer is locked against edits (CanvasOperationsService). */
    protected abstract isLayerLocked(obj: fabric.FabricObject): boolean;
    /**
     * Draw bounding boxes on the canvas.
     */
    addBoundingBoxes(objects: Array<{ label: string, box: { ymin: number, xmin: number, ymax: number, xmax: number } }>, onSelect?: (label: string) => void): void {
        if (!this.canvas) return;
        const width = this.canvas.getWidth();
        const height = this.canvas.getHeight();

        // Clear existing bounding boxes
        const existingBoxes = this.canvas.getObjects().filter(obj => (obj as fabric.Object & { data?: { isBoundingBox?: boolean } }).data?.isBoundingBox);
        existingBoxes.forEach(obj => this.canvas?.remove(obj));

        // Smaller objects must remain clickable inside larger detected frames.
        const area = (object: typeof objects[number]) =>
            (object.box.xmax - object.box.xmin) * (object.box.ymax - object.box.ymin);
        [...objects].sort((a, b) => area(b) - area(a)).forEach(obj => {
            const left = (obj.box.xmin / 1000) * width;
            const top = (obj.box.ymin / 1000) * height;
            const boxWidth = ((obj.box.xmax - obj.box.xmin) / 1000) * width;
            const boxHeight = ((obj.box.ymax - obj.box.ymin) / 1000) * height;

            const rect = new fabric.Rect({
                left,
                top,
                originX: 'left',
                originY: 'top',
                width: boxWidth,
                height: boxHeight,
                fill: 'rgba(0, 255, 0, 0.1)',
                stroke: '#00ff00',
                strokeWidth: 2,
                strokeDashArray: [5, 5],
                selectable: true,
                hasControls: false,
                data: { isBoundingBox: true, label: obj.label }
            });
            
            // When user clicks the box
            if (onSelect) {
                rect.on('mousedown', () => {
                    onSelect(obj.label);
                });
            }

            this.canvas?.add(rect);
            
            // Add label text
            const text = new fabric.Text(obj.label, {
                left,
                top: top - 20,
                originX: 'left',
                originY: 'top',
                fontSize: 16,
                fill: '#00ff00',
                backgroundColor: 'rgba(0,0,0,0.7)',
                selectable: false,
                evented: true,
                data: { isBoundingBox: true }
            });
            if (onSelect) text.on('mousedown', () => onSelect(obj.label));
            this.canvas?.add(text);
        });
        
        this.canvas.renderAll();
    }

    /**
     * Clear all detected bounding boxes and segmentation masks.
     */
    clearDetections(): void {
        if (!this.canvas) return;
        const objects = this.canvas.getObjects();
        const detections = objects.filter(obj => {
            const data = (obj as fabric.Object & { data?: Record<string, unknown> }).data;
            return data?.isBoundingBox || data?.isSegmentationMask;
        });
        
        detections.forEach(obj => this.canvas?.remove(obj));
        this.canvas.renderAll();
    }

    /**
     * Requirement X: Render Segmentation Mask
     * Loads a base64 PNG mask, tints it to the active color, and applies it as a non-interactive canvas object overlay
     */
    async addSegmentationMask(base64Png: string, colorDef: CreativeColor): Promise<void> {
        const selectionCanvas = this.canvas;
        if (!selectionCanvas) return;

        try {
            const dataUrl = `data:image/png;base64,${base64Png}`;
            const img = await fabric.Image.fromURL(dataUrl, { crossOrigin: 'anonymous' });

            if (this.canvas !== selectionCanvas) return;
            if (!img) {
                throw new Error('Failed to load segmentation mask image');
            }

            const canvasW = this.canvas!.getWidth();
            const canvasH = this.canvas!.getHeight();

            const scaleX = canvasW / (img.width || canvasW);
            const scaleY = canvasH / (img.height || canvasH);
            const scale = Math.min(scaleX, scaleY);
            
            img.set({
                left: canvasW / 2,
                top: canvasH / 2,
                originX: 'center',
                originY: 'center',
                scaleX: scale,
                scaleY: scale,
                opacity: 0.6,
                selectable: false,
                evented: false,
                data: {
                    colorId: colorDef.id,
                    isSegmentationMask: true,
                }
            });

            // We use BlendColor filter
            const filter = new fabric.filters.BlendColor({
                color: colorDef.hex,
                mode: 'multiply',
                alpha: 1.0
            });

            img.filters = [new fabric.filters.RemoveColor({ color: '#000000', distance: 0.02 }), filter];
            img.applyFilters();
            
            this.canvas?.add(img);

            this.canvas?.renderAll();
        } catch (err) {
            logger.error('Failed to add segmentation mask', err);
            throw err;
        }
    }

    /**
     * Add a rectangle shape to canvas
     */
    addRectangle(color: string = 'rgba(255,0,0,0.5)'): void {
        if (!this.canvas) return;
        const rect = new fabric.Rect({
            left: 100,
            top: 100,
            fill: color.includes('rgba') ? color : hexToRgba(color, 0.5),
            width: 100,
            height: 100,
            data: { isAnnotation: true }
        });
        this.canvas.add(rect);
        this.canvas.renderAll();
        this.saveHistoryState();
    }

    /**
     * Add a circle shape to canvas
     */
    addCircle(color: string = 'rgba(0,255,0,0.5)'): void {
        if (!this.canvas) return;
        const circle = new fabric.Circle({
            left: 200,
            top: 200,
            fill: color.includes('rgba') ? color : hexToRgba(color, 0.5),
            radius: 50,
            data: { isAnnotation: true }
        });
        this.canvas.add(circle);
        this.canvas.renderAll();
        this.saveHistoryState();
    }

    /**
     * Add editable text to canvas
     */
    addText(content: string = 'Edit Me', fill: string = '#ffffff'): void {
        if (!this.canvas) return;
        const text = new fabric.IText(content, {
            left: 300,
            top: 300,
            fill: fill,
            fontSize: 24,
            fontFamily: 'Arial',
        });
        this.canvas.add(text);
        this.canvas.setActiveObject(text);
        this.canvas.renderAll();
    }

    /** Apply typography only to the currently selected editable text layer. */
    updateSelectedText(properties: Partial<CanvasTextProperties>): void {
        const selected = this.canvas?.getActiveObject();
        if (!this.canvas || !(selected instanceof fabric.IText)) return;
        selected.set(properties);
        selected.setCoords();
        this.canvas.renderAll();
        this.canvas.fire('object:modified', { target: selected });
    }

    /**
     * Add an explicit blank sketch layer placeholder.
     *
     * The free-draw brush still creates the actual stroke objects, but this
     * gives users a visible layer entry they can name, select, reorder, and
     * delete before they start sketching.
     */
    addBlankSketchLayer(name: string = 'Sketch Layer'): string | null {
        if (!this.canvas) return null;

        const sketchLayer = new fabric.Path('M 0 0', {
            id: crypto.randomUUID(),
            left: 48,
            top: 48,
            stroke: '#ffffff',
            strokeWidth: 1,
            fill: 'transparent',
            opacity: 0.01,
            selectable: true,
            evented: true,
            data: {
                isAnnotation: true,
                isSketchLayer: true,
                label: name,
            },
        });

        this.canvas.add(sketchLayer);
        this.canvas.setActiveObject(sketchLayer);
        this.canvas.renderAll();
        this.saveHistoryState();

        return (sketchLayer as unknown as { id?: string }).id ?? null;
    }

    /**
     * Returns a high-res data URL of the canvas with all annotation overlays
     * (drawing paths, bounding boxes, segmentation masks) temporarily hidden.
     * This ensures saved/exported images contain only the actual artwork.
     */
    getFlattenedDataURL(options?: { format?: string; quality?: number; multiplier?: number; excludeAnnotations?: boolean; left?: number; top?: number; width?: number; height?: number }): string {
        if (!this.canvas) return '';

        const allObjects = this.canvas.getObjects();
        const excludeAnnotations = options?.excludeAnnotations !== false;

        // Identify every annotation object on the canvas
        const annotationObjects = excludeAnnotations ? allObjects.filter(obj => this.isAnnotation(obj)) : [];

        // Snapshot current visibility so we can restore after export
        const visibilitySnapshot = annotationObjects.map(obj => obj.visible);

        try {
            // Hide all annotations
            annotationObjects.forEach(obj => (obj.visible = false));
            
            // Also hide selection handles/borders for a clean export
            const activeObject = this.canvas.getActiveObject();
            if (activeObject) {
                this.canvas.discardActiveObject();
            }
            
            this.canvas.renderAll();

            const dataUrl = this.canvas.toDataURL({
                format: (options?.format as 'png' | 'jpeg') ?? 'png',
                quality: options?.quality ?? 1,
                multiplier: options?.multiplier ?? 2,
                ...(options?.width !== undefined && options?.height !== undefined
                    ? { left: options.left ?? 0, top: options.top ?? 0, width: options.width, height: options.height }
                    : {}),
            });

            return dataUrl;
        } catch (e: unknown) {
            // A tainted canvas (cross-origin image without CORS) makes toDataURL throw
            // a SecurityError. Degrade gracefully so callers (save/flatten/export) show
            // an honest failure instead of an uncaught crash (ISSUE-478/482).
            logger.error('[CanvasOps] Export failed — canvas may be tainted (cross-origin image without CORS):', e);
            return '';
        } finally {
            // Restore original visibility
            annotationObjects.forEach((obj, i) => (obj.visible = visibilitySnapshot[i] ?? true));
            this.canvas.renderAll();
        }
    }

    /**
     * Flatten the canvas: Consolidates all visible layers (excluding annotations) 
     * into a single new base image and clears the current layer stack.
     * This effectively "bakes" all current edits into the base.
     */
    async flattenCanvas(): Promise<boolean> {
        const flatteningCanvas = this.canvas;
        if (!flatteningCanvas) return false;

        logger.info('[CanvasOps] Flattening canvas layers...');
        
        // 1. Get high-fidelity flattened image (hides annotations automatically)
        const flattenedDataUrl = this.getFlattenedDataURL({ 
            format: 'png', 
            quality: 1, 
            multiplier: 2 // Export at 2x for better quality
        });
        
        if (!flattenedDataUrl) return false;

        try {
            // 2. Load the new flattened image
            const newBaseImg = await this.loadImageSafe(flattenedDataUrl);
            if (this.canvas !== flatteningCanvas) return false;
            
            // 3. Clear canvas and add new flattened image
            const width = this.canvas.getWidth();
            const height = this.canvas.getHeight();
            
            this.canvas.clear();
            this.canvas.backgroundColor = '#1a1a1a';
            this.canvas.setDimensions({ width, height });
            
            newBaseImg.set('data', { isBaseImage: true });
            scaleImageToCanvas(newBaseImg, this.canvas);
            this.canvas.add(newBaseImg);
            
            this.canvas.renderAll();
            
            this.fitCanvasToViewport();
            logger.info('[CanvasOps] Canvas flattened successfully');
            return true;
        } catch (err) {
            logger.error('[CanvasOps] Failed to flatten canvas:', err);
            return false;
        }
    }

    /**
     * Get canvas as PNG data URL (annotations excluded from output)
     */
    saveCanvas(): string {
        if (!this.canvas) return '';
        return this.getFlattenedDataURL({ format: 'png', quality: 1, ...this.nativeExportRegion() });
    }

    /**
     * ISSUE-1708: Export the flattened native-resolution canvas directly via
     * HTMLCanvasElement.toBlob() to avoid synchronous 3000x3000 base64 encode
     * and decode stalls on the main thread. Falls back to getBlob(saveCanvas())
     * when toCanvasElement/toBlob is unavailable (e.g. JSDOM/mock environments).
     */
    async saveCanvasBlob(): Promise<Blob | null> {
        if (!this.canvas) return null;
        const region = this.nativeExportRegion();
        const canvasWithElementExport = this.canvas as fabric.Canvas & {
            toCanvasElement?: (multiplier?: number, cropping?: { left?: number; top?: number; width?: number; height?: number }) => HTMLCanvasElement;
        };
        if (typeof canvasWithElementExport.toCanvasElement !== 'function') {
            return this.getBlob(this.saveCanvas());
        }

        const annotationObjects = this.canvas.getObjects().filter(obj => {
            const objData = (obj as fabric.Object & { data?: { isAnnotation?: boolean } }).data;
            return objData?.isAnnotation;
        });
        const visibilitySnapshot = annotationObjects.map(obj => obj.visible);

        try {
            annotationObjects.forEach(obj => (obj.visible = false));
            this.canvas.renderAll();

            const cropping = region.width && region.height
                ? { left: region.left, top: region.top, width: region.width, height: region.height }
                : undefined;
            const exportedEl = canvasWithElementExport.toCanvasElement(region.multiplier, cropping);
            if (!exportedEl || typeof exportedEl.toBlob !== 'function') {
                return this.getBlob(this.saveCanvas());
            }
            const blob = await new Promise<Blob | null>((resolve) => {
                try {
                    exportedEl.toBlob((value) => resolve(value), 'image/png', 1);
                } catch {
                    resolve(null);
                }
            });
            return blob ?? this.getBlob(this.saveCanvas());
        } catch (e: unknown) {
            logger.error('[CanvasOps] Direct blob export failed — falling back to data URL:', e);
            return this.getBlob(this.saveCanvas());
        } finally {
            annotationObjects.forEach((obj, i) => (obj.visible = visibilitySnapshot[i] ?? true));
            this.canvas.renderAll();
        }
    }

    /**
     * ISSUE-1708: export the base image's area at its native resolution, not
     * 2x the on-screen artboard (which also carried the fitting padding).
     */
    protected nativeExportRegion(): { multiplier: number; left?: number; top?: number; width?: number; height?: number } {
        if (!this.canvas) return { multiplier: 2 };
        const canvasWidth = this.canvas.getWidth();
        const canvasHeight = this.canvas.getHeight();
        const base = this.canvas.getObjects().find(obj =>
            obj.type?.toLowerCase() === 'image' &&
            (obj as fabric.Object & { data?: { isBaseImage?: boolean } }).data?.isBaseImage);
        if (!base) return { multiplier: exportMultiplierFor(0, canvasWidth, canvasHeight) };
        // aCoords are in the scene plane; toDataURL crops in screen pixels.
        const vpt = this.canvas.viewportTransform;
        const corners = base.getCoords().map(point => fabric.util.transformPoint(point, vpt));
        const xs = corners.map(point => point.x);
        const ys = corners.map(point => point.y);
        const bounds = { left: Math.min(...xs), top: Math.min(...ys), width: Math.max(...xs) - Math.min(...xs), height: Math.max(...ys) - Math.min(...ys) };
        const screenScale = Math.abs(base.scaleX ?? 0) * Math.abs(vpt[0] || 1);
        return nativeExportRegion(bounds, screenScale, canvasWidth, canvasHeight);
    }

    /**
     * Get canvas as Blob for uploading (annotations excluded from output)
     */
    async getBlob(exportedDataUrl?: string): Promise<Blob | null> {
        if (!this.canvas) return null;

        try {
            const dataUrl = exportedDataUrl ?? this.getFlattenedDataURL({ format: 'png', quality: 1, ...this.nativeExportRegion() });
            return imageDataUrlToBlob(dataUrl);
        } catch (e: unknown) {
            const message = e instanceof Error ? e.message : 'Unknown error';
            logger.error(`Failed to create blob from canvas: ${message}`);
            return null;
        }
    }

    /**
     * Enable or disable magic fill (free drawing) mode
     */
    setMagicFillMode(enabled: boolean, color: CreativeColor): void {
        if (!this.canvas) return;

        if (enabled) {
            this.canvas.isDrawingMode = true;
            this.canvas.freeDrawingBrush = new fabric.PencilBrush(this.canvas);
            this.canvas.freeDrawingBrush.width = 30;
            this.canvas.freeDrawingBrush.color = hexToRgba(color.hex, 0.5);
            this._activeColorId = color.id;

            // Remove previous handler if any
            if (this._pathCreatedHandler) {
                this.canvas.off('path:created', this._pathCreatedHandler);
            }

            // Stamp colorId on every new path so mask extraction can reliably identify them
            this._pathCreatedHandler = (e: { path: fabric.FabricObject }) => {
                if (e.path) {
                    e.path.set('data', { colorId: this._activeColorId });
                }
            };
            this.canvas.on('path:created', this._pathCreatedHandler);
        } else {
            this.canvas.isDrawingMode = false;
            if (this._pathCreatedHandler) {
                this.canvas.off('path:created', this._pathCreatedHandler);
                this._pathCreatedHandler = null;
            }
        }
    }

    /**
     * Update brush color for magic fill mode
     */
    updateBrushColor(color: CreativeColor): void {
        if (!this.canvas) return;
        this._activeColorId = color.id;

        if (this.canvas.isDrawingMode) {
            // Ensure brush exists — handles edge case where color changes before brush is created
            if (!this.canvas.freeDrawingBrush) {
                this.canvas.freeDrawingBrush = new fabric.PencilBrush(this.canvas);
                this.canvas.freeDrawingBrush.width = 30;
            }
            this.canvas.freeDrawingBrush.color = hexToRgba(color.hex, 0.5);
        }
    }

    /**
     * Set the active drawing tool
     */
    setTool(tool: 'select' | 'line' | 'polygon' | 'text' | 'brush', color?: CreativeColor): void {
        if (!this.canvas) return;
        
        this._activeTool = tool;
        this._activeColorId = color?.id || '';
        this._points = [];
        this._currentShape = null;
        this._isDrawing = false;

        // Reset canvas state for different tools
        this.canvas.isDrawingMode = tool === 'brush';
        this.canvas.selection = tool === 'select';
        this.canvas.defaultCursor = tool === 'select' ? 'default' : 'crosshair';

        if (tool === 'brush' && color) {
            this.canvas.freeDrawingBrush = new fabric.PencilBrush(this.canvas);
            this.canvas.freeDrawingBrush.color = hexToRgba(color.hex, 0.5);
            this.canvas.freeDrawingBrush.width = 30;
            
            // Stamp colorId on every new path
            if (this._pathCreatedHandler) {
                this.canvas.off('path:created', this._pathCreatedHandler);
            }
            this._pathCreatedHandler = (e: { path: fabric.FabricObject }) => {
                if (e.path) {
                    e.path.set('data', { colorId: this._activeColorId, isAnnotation: true });
                }
            };
            this.canvas.on('path:created', this._pathCreatedHandler);
        }

        if (tool === 'select') {
            this.canvas.getObjects().forEach(obj => {
                obj.selectable = !this.isLayerLocked(obj);
                obj.evented = !this.isLayerLocked(obj);
            });
        } else {
            this.canvas.getObjects().forEach(obj => {
                obj.selectable = false;
                obj.evented = false;
            });
        }

        if (tool === 'text') {
            this.setTool('select', color);
            this.addText('New Text', color?.hex || '#ffffff');
        }

        this.canvas.renderAll();
    }

    protected stopDrawingTool(): void {
        if (!this.canvas) return;
        this.canvas.isDrawingMode = false;
        this.canvas.selection = true;
        this.canvas.off('mouse:down');
        this.canvas.off('mouse:move');
        this.canvas.off('mouse:up');
        this.canvas.off('mouse:dblclick');
        this._isDrawing = false;
        this._currentShape = null;
        this._points = [];
    }

    protected finishPolygon(color: string): void {
        if (!this.canvas || this._points.length < 3) return;
        
        this.canvas.remove(this._currentShape!);
        const polygon = new fabric.Polygon(this._points, {
            fill: hexToRgba(color, 0.2),
            stroke: color,
            strokeWidth: 2,
            selectable: true,
            data: { isAnnotation: true }
        });
        
        this.canvas.add(polygon);
        this._points = [];
        this._currentShape = null;
        this.canvas.renderAll();
        this.saveHistoryState();
    }

    /**
     * Workflow A: Visual Prompting
     * Returns a flattened image containing both the original content and the user's colorful highlights.
     * Best for gemini-3-pro-image.
     */
    async prepareVisualPrompt(): Promise<{ mimeType: string, data: string } | null> {
        if (!this.canvas) return null;

        // Ensure all layers are visible for flattened export
        const objects = this.canvas.getObjects();
        objects.forEach(obj => (obj.visible = true));

        this.canvas.renderAll();

        // Export flattened canvas at 1x multiplier for prompt precision
        const dataUrl = this.canvas.toDataURL({
            format: 'png',
            multiplier: 1
        });

        return {
            mimeType: 'image/png',
            data: dataUrl.split(',')[1] ?? ''
        };
    }
}
