import * as fabric from 'fabric';
import { hexToRgba } from '@/lib/canvasUtils';
import { STUDIO_COLORS, CreativeColor } from '@/modules/creative/constants';
import { annotationColor } from '@/modules/creative/services/annotationColor';
import { CanvasEditingOperations } from '@/modules/creative/services/canvasOperations/CanvasEditingOperations';
import type { LayerInfo, MaskData, PreparedMasks } from '@/modules/creative/services/canvasOperations/CanvasOperationsCore';
export { CANVAS_SERIALIZATION_PROPERTIES, type CanvasTextProperties, type LayerInfo, type MaskData, type PreparedMasks } from '@/modules/creative/services/canvasOperations/CanvasOperationsCore';

/** Canvas operations for the Creative editor: the core and editing layers plus edit masks and the layers panel. */
export class CanvasOperationsService extends CanvasEditingOperations {
    /**
     * Workflow B: Strict Masking
     * Extracts isolated binary masks (White on Black) for each annotated color.
     * Used for region-scoped Gemini image editing.
     */
    prepareMasksForEdit(
        definitions: Record<string, string>,
        referenceImages: Record<string, { mimeType: string; data: string } | null>
    ): PreparedMasks | null {
        if (!this.canvas) return null;

        const activeDefinitions = Object.entries(definitions).filter(
            ([, val]) => val.trim().length > 0
        );
        if (activeDefinitions.length === 0) return null;

        const originalObjects = this.canvas.getObjects();
        const maskObjects = originalObjects.filter(obj => this.isAnnotation(obj));
        const contentObjects = originalObjects.filter(obj => !this.isAnnotation(obj));

        // Restore every property even when exporting one of the masks fails.
        const originalBg = this.canvas.backgroundColor;
        const originalState = new Map(originalObjects.map(obj => [obj, {
            visible: obj.visible,
            stroke: obj.stroke,
            fill: obj.fill,
            opacity: obj.opacity,
            filters: obj.type === 'image' ? [...((obj as fabric.Image).filters || [])] : undefined,
        }]));
        const restoreObject = (obj: fabric.Object) => {
            const state = originalState.get(obj)!;
            obj.set({ visible: state.visible, stroke: state.stroke, fill: state.fill, opacity: state.opacity });
            if (obj.type === 'image' && state.filters) {
                (obj as fabric.Image).filters = state.filters;
                (obj as fabric.Image).applyFilters();
            }
        };

        try {
            // Step 1: Generate Base Image (Content only, hide all annotations)
            maskObjects.forEach(obj => (obj.visible = false));
            contentObjects.forEach(obj => (obj.visible = originalState.get(obj)!.visible));

            this.canvas.backgroundColor = '#000000'; // Black background for clean content extraction if transparent

            this.canvas.renderAll();

            const baseDataUrl = this.canvas.toDataURL({ format: 'png', multiplier: 1 });
            const baseImage = {
                mimeType: 'image/png',
                data: baseDataUrl.split(',')[1] ?? ''
            };

            const masks: MaskData[] = [];

            // Step 2: Extract Binary Masks for each defined color
            for (const [colorId, prompt] of activeDefinitions) {
                const colorDef = STUDIO_COLORS.find(c => c.id === colorId);
                if (!colorDef) continue;

                const colorPaths = maskObjects.filter(obj => annotationColor(obj)?.id === colorId);

                if (colorPaths.length > 0) {
                    // Hide ALL objects initially
                    originalObjects.forEach(obj => (obj.visible = false));

                    // Show only matching paths and transform them to pure WHITE
                    colorPaths.forEach(obj => {
                        obj.visible = true;
                        obj.set({ opacity: 1.0 });
                        if (obj.type === 'image' && (obj as fabric.Object & { data?: { isSegmentationMask?: boolean } }).data?.isSegmentationMask) {
                            const imgObj = obj as fabric.Image;
                            imgObj.filters = [new fabric.filters.BlendColor({ color: '#ffffff', mode: 'multiply', alpha: 1 })];
                            imgObj.applyFilters();
                        } else {
                            obj.set({
                                stroke: '#ffffff',
                                fill: obj.type === 'path' && !obj.fill ? '' : '#ffffff',
                            });
                        }
                    });

                    // Clear background to pure BLACK for strict binary mask
                    this.canvas.backgroundColor = '#000000';
                    this.canvas.renderAll();
                    const maskDataUrl = this.canvas.toDataURL({ format: 'png', multiplier: 1 });

                    masks.push({
                        mimeType: 'image/png',
                        data: maskDataUrl.split(',')[1] ?? '',
                        prompt,
                        colorId,
                        referenceImage: referenceImages[colorId] || undefined
                    });

                    colorPaths.forEach(restoreObject);
                }
            }

            if (masks.length === 0) return null;

            return { baseImage, masks };
        } finally {
            // Restore visual state for the user
            originalObjects.forEach(restoreObject);
            this.canvas.backgroundColor = originalBg;
            this.canvas.renderAll();
        }
    }

    /**
     * Apply a candidate image as new canvas base (Daisy Chain)
     */
    async applyCandidateImage(
        candidateUrl: string,
        magicFillEnabled: boolean,
        activeColor: CreativeColor
    ): Promise<void> {
        const candidateCanvas = this.canvas;
        if (!candidateCanvas) return;

        const img = await this.loadImageSafe(candidateUrl);
        if (this.canvas !== candidateCanvas) return;

        // Ensure standard dimensions
        img.scaleToWidth(this.canvas.width!);
        img.set({
            left: this.canvas.width! / 2,
            top: this.canvas.height! / 2,
            originX: 'center',
            originY: 'center'
        });

        // Clear and update
        this.canvas.clear();
        this.canvas.backgroundColor = '#1a1a1a';
        img.set('data', { isBaseImage: true });
        this.canvas.add(img);

        if (magicFillEnabled) {
            this.canvas.isDrawingMode = true;
            this.canvas.freeDrawingBrush = new fabric.PencilBrush(this.canvas);
            this.canvas.freeDrawingBrush.width = 30;
            this.canvas.freeDrawingBrush.color = hexToRgba(activeColor.hex, 0.5);
        }

        this.canvas.renderAll();
    }

    /**
     * Extracts a binary "Ghost Mask" for Gemini 3 Dual-View.
     * White pixels = Edit Area.
     * Black pixels = Keep Context.
     */
    extractGeminiMask(): string | null {
        if (!this.canvas) return null;

        // 1. Save State
        const originalBg = this.canvas.backgroundColor;
        const originalObjects = this.canvas.getObjects();
        const originalState = originalObjects.map(obj => ({
            visible: obj.visible,
            stroke: obj.stroke,
            fill: obj.fill,
            opacity: obj.opacity,
            filters: obj.type === 'image' ? [...((obj as fabric.Image).filters || [])] : undefined
        }));

        // 2. Transform to Binary Mask Mode
        this.canvas.backgroundColor = "#000000"; // Black Context
        // this.canvas.backgroundImage = null; // CanvasOperationsService uses an image object, not backgroundImage property usually

        originalObjects.forEach(obj => {
            const data = (obj as fabric.Object & { data?: { isBoundingBox?: boolean, isSegmentationMask?: boolean } }).data;
            
            if (this.isAnnotation(obj)) {
                if (obj.type === 'path') {
                    obj.set({
                        stroke: "#FFFFFF",
                        fill: (obj.fill && obj.fill !== 'transparent') ? "#FFFFFF" : undefined,
                        opacity: 1,
                        visible: true
                    });
                } else if (data?.isBoundingBox) {
                    obj.set({
                        stroke: "#FFFFFF",
                        fill: "#FFFFFF",
                        opacity: 1,
                        visible: true
                    });
                } else if (data?.isSegmentationMask) {
                    const imgObj = obj as fabric.Image;
                    const whiteFilter = new fabric.filters.BlendColor({
                        color: '#FFFFFF',
                        mode: 'add',
                        alpha: 1.0
                    });
                    imgObj.filters = [whiteFilter];
                    imgObj.applyFilters();
                    imgObj.set({
                        opacity: 1.0,
                        visible: true
                    });
                }
            } else {
                obj.visible = false;
            }
        });

        this.canvas.renderAll();

        // 3. Export
        const dataUrl = this.canvas.toDataURL({
            format: 'png',
            multiplier: 1
        });

        // 4. Restore State
        this.canvas.backgroundColor = originalBg;

        originalObjects.forEach((obj, index) => {
            const state = originalState[index];
            if (!state) return;
            obj.set({
                visible: state.visible,
                stroke: state.stroke,
                fill: state.fill,
                opacity: state.opacity
            });
            if (obj.type === 'image' && state.filters) {
                const imgObj = obj as fabric.Image;
                imgObj.filters = state.filters;
                imgObj.applyFilters();
            }
        });

        this.canvas.renderAll();

        return dataUrl.split(',')[1] ?? null;
    }

    /**
     * Extracts a Multi-Color "Semantic Mask" for Pro Editing.
     * Preserves stroke colors (at 100% opacity) to distinguish regions.
     * Black pixels = Context.
     */
    extractSemanticMask(colorIds?: string[]): string | null {
        if (!this.canvas) return null;

        const originalBg = this.canvas.backgroundColor;
        const originalObjects = this.canvas.getObjects();
        const originalState = originalObjects.map(obj => ({
            visible: obj.visible,
            stroke: obj.stroke,
            fill: obj.fill,
            opacity: obj.opacity,
            filters: obj.type === 'image' ? [...((obj as fabric.Image).filters || [])] : undefined,
        }));

        try {
            this.canvas.backgroundColor = '#000000';
            originalObjects.forEach(obj => {
                const data = (obj as fabric.Object & { data?: { colorId?: string; isSegmentationMask?: boolean } }).data;
                const color = annotationColor(obj);
                if (!this.isAnnotation(obj) || !color || (colorIds && !colorIds.includes(color.id))) {
                    obj.visible = false;
                    return;
                }
                obj.set({ opacity: 1, visible: true });
                if (obj.type === 'image' && data?.isSegmentationMask) {
                    const imgObj = obj as fabric.Image;
                    imgObj.filters = [new fabric.filters.BlendColor({ color: color.hex, mode: 'multiply', alpha: 1 })];
                    imgObj.applyFilters();
                } else {
                    // Brush colors contain alpha in the stroke itself, not just object opacity.
                    obj.set({ stroke: color.hex, fill: obj.type === 'path' && !obj.fill ? '' : color.hex });
                }
            });
            this.canvas.renderAll();
            return this.canvas.toDataURL({ format: 'png', multiplier: 1 }).split(',')[1] ?? null;
        } finally {
            this.canvas.backgroundColor = originalBg;
            originalObjects.forEach((obj, index) => {
                const state = originalState[index]!;
                obj.set({ visible: state.visible, stroke: state.stroke, fill: state.fill, opacity: state.opacity });
                if (obj.type === 'image' && state.filters) {
                    (obj as fabric.Image).filters = state.filters;
                    (obj as fabric.Image).applyFilters();
                }
            });
            this.canvas.renderAll();
        }
    }

    /**
     * Find a canvas object by its stable layer id, assigning one if missing.
     */
    private getOrAssignLayerId(obj: fabric.Object): string {
        const fabricObj = obj as unknown as { id?: string };
        if (!fabricObj.id) {
            fabricObj.id = `layer_${crypto.randomUUID().substring(0, 8)}`;
        }
        return fabricObj.id;
    }

    private findLayerObject(id: string): fabric.Object | undefined {
        if (!this.canvas) return undefined;
        return this.canvas.getObjects().find(obj => (obj as unknown as { id?: string }).id === id);
    }

    private describeLayerName(obj: fabric.Object, data: Record<string, unknown>): string {
        if (data.isBaseImage) return 'Background';
        if (typeof data.label === 'string' && data.label) return data.label as string;
        switch (obj.type) {
            case 'image': return 'Image';
            case 'i-text':
            case 'text': return (obj as fabric.IText).text?.slice(0, 24) || 'Text';
            case 'rect': return 'Rectangle';
            case 'circle': return 'Circle';
            case 'path': return 'Drawing';
            case 'group': return 'Group';
            default: return obj.type ? obj.type[0]!.toUpperCase() + obj.type.slice(1) : 'Layer';
        }
    }

    /**
     * Get all user-facing layers (objects) on the canvas, top of stack first.
     * Excludes ephemeral AI annotation overlays (ID Objects bounding boxes,
     * segmentation masks) — those are working data for the AI/agent to reason
     * about the scene, not artwork the user composes with, so they don't
     * belong in the layer list. Use clearDetections() to remove them.
     */
    protected isLayerLocked(obj: fabric.FabricObject): boolean {
        const objData = (obj as unknown as { data?: Record<string, unknown> }).data;
        return objData?.isLocked === true || Boolean(obj.lockMovementX && obj.lockMovementY);
    }

    getLayers(): LayerInfo[] {
        if (!this.canvas) return [];
        return this.canvas.getObjects()
            .map(obj => {
                const fabricObj = obj as unknown as { data?: Record<string, unknown> };
                const data = fabricObj.data || {};
                return { obj, data };
            })
            .filter(({ data }) => !data.isBoundingBox && !data.isSegmentationMask)
            .map(({ obj, data }) => ({
                id: this.getOrAssignLayerId(obj),
                name: this.describeLayerName(obj, data),
                type: obj.type ?? 'object',
                visible: obj.visible !== false,
                locked: this.isLayerLocked(obj),
                isBaseImage: !!data.isBaseImage,
                isAnnotation: this.isAnnotation(obj),
            }))
            .reverse();
    }

    /**
     * Select a layer on the canvas (drives selection highlight + properties).
     */
    selectLayer(id: string): void {
        if (!this.canvas) return;
        const obj = this.findLayerObject(id);
        if (!obj || this.isLayerLocked(obj)) return;
        this.canvas.setActiveObject(obj);
        this.canvas.renderAll();
    }

    /**
     * Toggle visibility of a specific layer/object by id.
     */
    toggleLayerVisibility(id: string): void {
        if (!this.canvas) return;
        const obj = this.findLayerObject(id);
        if (!obj) return;
        obj.set('visible', !(obj.visible !== false));
        this.canvas.renderAll();
        this.saveHistoryState();
    }

    /**
     * Toggle lock (selectable/editable) state of a specific layer/object by id.
     */
    toggleLayerLock(id: string): void {
        if (!this.canvas) return;
        const obj = this.findLayerObject(id);
        if (!obj) return;
        const nextLocked = !this.isLayerLocked(obj);
        const objData = (obj as unknown as { data?: Record<string, unknown> }).data || {};
        obj.set({
            data: { ...objData, isLocked: nextLocked },
            selectable: !nextLocked && this._activeTool === 'select',
            evented: !nextLocked && this._activeTool === 'select',
            lockMovementX: nextLocked,
            lockMovementY: nextLocked,
        } as Partial<fabric.FabricObjectProps>);
        if (nextLocked && this.canvas.getActiveObject() === obj) {
            this.canvas.discardActiveObject();
        }
        this.canvas.renderAll();
        this.saveHistoryState();
    }

    /**
     * Delete a layer/object by id. The base image cannot be deleted this way —
     * use a fresh asset selection instead, since an empty canvas with no base
     * image is the exact state the Undo bug (ISSUE-478) used to produce.
     */
    deleteLayer(id: string): void {
        if (!this.canvas) return;
        const obj = this.findLayerObject(id);
        const fabricObj = obj as unknown as { data?: Record<string, unknown> } | undefined;
        if (!obj || fabricObj?.data?.isBaseImage) return;
        this.canvas.remove(obj);
        this.canvas.renderAll();
        // object:removed already triggers saveHistoryState via the canvas event handler.
    }

    /**
     * Move a layer one step up/down in the stacking order by id.
     */
    reorderLayer(id: string, direction: 'up' | 'down'): void {
        if (!this.canvas) return;
        const obj = this.findLayerObject(id);
        if (!obj) return;
        if (direction === 'up') {
            this.canvas.bringObjectForward(obj);
        } else {
            this.canvas.sendObjectBackwards(obj);
        }
        this.canvas.renderAll();
        this.saveHistoryState();
    }
}

export const canvasOps = new CanvasOperationsService();
