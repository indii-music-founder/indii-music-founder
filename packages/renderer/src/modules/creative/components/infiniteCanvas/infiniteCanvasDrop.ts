/** Dropping onto the infinite canvas: OS image files, Creative assets dragged from the gallery, and image URLs. */
import type { DragEvent, MutableRefObject, RefObject } from 'react';
import { useStore, type HistoryItem, type StoreState } from '@/core/store';
import type { useToast } from '@/core/context/ToastContext';
import { readCreativeAssetDrag } from '@/services/creative/CreativeAssetDragService';
import { fetchAsBase64 } from '@/services/storage/safeStorageFetch';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { logger } from '@/utils/logger';

/** What a drop reads from the canvas. */
export interface CanvasDropContext {
    canvasRef: RefObject<HTMLCanvasElement | null>;
    scaleRef: MutableRefObject<number>;
    offsetRef: MutableRefObject<{ x: number; y: number }>;
    canvasImages: StoreState['canvasImages'];
    currentProjectId: StoreState['currentProjectId'];
    addCanvasImage: StoreState['addCanvasImage'];
    addLocalImageFile: (file: File, placement?: { x: number; y: number; attachToParent?: boolean }) => void;
    toast: ReturnType<typeof useToast>;
}

/** Place a dropped file, Creative asset or image URL on the canvas at the drop point. */
export async function dropOntoInfiniteCanvas(e: DragEvent, ctx: CanvasDropContext): Promise<void> {
    const {
        canvasRef,
        scaleRef,
        offsetRef,
        canvasImages,
        currentProjectId,
        addCanvasImage,
        addLocalImageFile,
        toast,
    } = ctx;
    e.preventDefault();
    const state = useStore.getState();

    // Handle file drop from OS
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        const file = e.dataTransfer.files[0];
        if (!file) return;
        const rect = canvasRef.current?.getBoundingClientRect();
        if (!rect) return;
        addLocalImageFile(file, {
            x: e.clientX - rect.left,
            y: e.clientY - rect.top,
            attachToParent: true,
        });
        return;
    }

    const creativePayload = readCreativeAssetDrag(e.dataTransfer);
    const rawData = e.dataTransfer.getData('text/plain');
    let id = creativePayload?.asset.id || rawData;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let droppedPayload: any = creativePayload?.asset || null;

    if (!creativePayload) {
        try {
            const parsed = JSON.parse(rawData);
            if (parsed && typeof parsed === 'object' && parsed.id) {
                id = parsed.id;
                droppedPayload = parsed;
            }
        } catch (_) {
            // Keep original string if not valid JSON
        }
    }
    
    // Find in history, uploads, or file nodes
    let historyItem = state.generatedHistory.find(h => h.id === id) || state.uploadedImages.find(u => u.id === id);
    
    if (!historyItem) {
        const fileNode = state.fileNodes.find(f => f.id === id);
        if (fileNode) {
            const mime = fileNode.data?.mimeType || '';
            historyItem = {
                id: fileNode.id,
                type: mime.startsWith('image') ? 'image' : mime.startsWith('video') ? 'video' : 'text',
                url: fileNode.data?.url || '',
                thumbnailUrl: fileNode.data?.url || '',
                prompt: fileNode.name,
                timestamp: fileNode.updatedAt || 0,
                projectId: fileNode.projectId || '',
                origin: 'uploaded'
            } as HistoryItem;
        }
    }

    // If still not found and we have dropped JSON payload, reconstruct it
    if (!historyItem && droppedPayload && droppedPayload.url) {
        historyItem = {
            id: droppedPayload.id,
            url: droppedPayload.url,
            type: droppedPayload.type || 'image',
            prompt: droppedPayload.prompt || 'Clipboard Asset',
            timestamp: Date.now(),
            projectId: currentProjectId,
            origin: 'generated'
        } as HistoryItem;
    }

    if (historyItem && (historyItem.type === 'image' || historyItem.type === 'video')) { // Allow videos as static frames for now
        const rect = canvasRef.current!.getBoundingClientRect();
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;

        const scale = scaleRef.current;
        const offset = offsetRef.current;

        const wx = (mx - offset.x) / scale;
        const wy = (my - offset.y) / scale;

        // ISSUE-1395 (audit): a video drop used to feed the mp4 URL into
        // an HTMLImageElement — always onerror. Use the thumbnail when
        // present; otherwise fail with an honest message.
        const dropSource = historyItem.type === 'video'
            ? (historyItem.thumbnailUrl || '')
            : historyItem.url;
        if (!dropSource) {
            toast.error('This video has no thumbnail — extract a frame first, then drop that image.');
            return;
        }

        try {
            let dataUrl = dropSource;
            
            // If it's a remote URL, fetch and convert to Data URL to prevent canvas tainting
            if (dataUrl.startsWith('http')) {
                const { base64, mimeType } = await fetchAsBase64(dataUrl);
                dataUrl = `data:${mimeType};base64,${base64}`;
            }
            if (dataUrl.startsWith('gs://')) {
                const resolved = await resolveStorageUrl(dataUrl);
                if (!resolved.startsWith('gs://')) {
                    const { base64, mimeType } = await fetchAsBase64(resolved);
                    dataUrl = `data:${mimeType};base64,${base64}`;
                }
            }

            const img = new window.Image(); // Explicit window.Image to avoid conflict if imported
            if (dataUrl.startsWith('data:')) {
                img.removeAttribute('crossOrigin');
            } else {
                img.crossOrigin = 'anonymous';
            }
            img.onload = () => {
                const aspect = img.width / img.height;
                const newId = crypto.randomUUID();
                
                // If dropped on another image, set it as parent
                let parentId: string | undefined = undefined;
                let parentOffsetX: number | undefined = undefined;
                let parentOffsetY: number | undefined = undefined;
                
                for (let i = canvasImages.length - 1; i >= 0; i--) {
                    const cImg = canvasImages[i]!;
                    const w = cImg.width ?? 0;
                    const h = cImg.height ?? 0;
                    if (wx >= cImg.x && wx <= cImg.x + w && wy >= cImg.y && wy <= cImg.y + h) {
                        parentId = cImg.id;
                        parentOffsetX = (wx - 150) - cImg.x;
                        parentOffsetY = (wy - (150 / aspect)) - cImg.y;
                        break;
                    }
                }
                
                addCanvasImage({
                    id: newId,
                    base64: dataUrl,
                    x: wx - 150, y: wy - (150 / aspect),
                    width: 300, height: 300 / aspect,
                    aspect,
                    projectId: currentProjectId,
                    parentId,
                    originalX: wx - 150,
                    originalY: wy - (150 / aspect),
                    originalWidth: 300,
                    originalHeight: 300 / aspect,
                    parentOffsetX,
                    parentOffsetY
                });
            };
            img.onerror = () => {
                toast.error("Failed to load dropped image. The format may be unsupported.");
                logger.error("Failed to load dropped image from URL:", dataUrl.substring(0, 50) + "...");
            };
            img.src = dataUrl;
        } catch (err) {
            toast.error("Failed to fetch image. It may not support cross-origin requests.");
            logger.error("Drop image error:", err);
        }
    }
}
