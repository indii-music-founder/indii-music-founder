// Part 1 of 3 of CreativeGallery.tsx, split by scripts/codemods/split-module.mjs.
// Import it through CreativeGallery, not directly.
import type React from 'react';
import { useStore } from '@/core/store';
import type { useToast } from '@/core/context/ToastContext';
import type { SendToTarget, SendToPayload, CreativeStage, StageHandoffPayload } from '@/types/handoff';
import type { HistoryItem } from '@/core/store';

export async function sourceDataUrl(url: string): Promise<string> {
    const { safeStorageFetch } = await import('@/services/storage/safeStorageFetch');
    const { blob } = await safeStorageFetch(url);
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result));
        reader.onerror = () => reject(new Error('Could not read the source image.'));
        reader.readAsDataURL(blob);
    });
}

export async function imageSize(url: string): Promise<{ width: number; height: number }> {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
        image.onerror = () => reject(new Error('Could not inspect the image dimensions.'));
        image.src = url;
    });
}

/**
 * Run the local upscale engine on an artwork and add the result as a new
 * history asset (ISSUE-323). Never mutates the source asset.
 */
export const runLocalUpscale = async (
    item: HistoryItem,
    scale: 2 | 4,
    toast: ReturnType<typeof useToast>,
    onProgress?: (fraction: number) => void,
): Promise<void> => {
    try {
        const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
        const resolved = await resolveStorageUrl(item.url);
        const dataUrl = await sourceDataUrl(resolved);
        const dims = await imageSize(dataUrl);
        let outputUrl: string;
        let model: string;
        let durationMs = 0;
        if (window.electronAPI?.upscale) {
            const { upscalerService } = await import('@/services/upscale/UpscalerService');
            const outcome = await upscalerService.upscale({ dataUrl, scale, prompt: item.prompt, onProgress });
            outputUrl = outcome.outputDataUrl;
            model = outcome.model;
            durationMs = outcome.durationMs;
        } else {
            const { browserUpscale } = await import('@/services/upscale/BrowserUpscale');
            const outcome = await browserUpscale({ dataUrl, required: { width: dims.width * scale, height: dims.height * scale }, onProgress });
            outputUrl = outcome.url;
            model = 'ESRGAN Slim on-device';
            onProgress?.(1);
        }

        const projId = useStore.getState().currentProjectId || 'default';
        const asset: HistoryItem = {
            id: `upscale_${Date.now()}`,
            projectId: projId,
            type: 'image',
            url: outputUrl,
            prompt: `${item.prompt || 'Artwork'} (Upscale ${scale}× · ${model})`,
            timestamp: Date.now(),
            meta: 'upscale',
        };
        const { StorageService } = await import('@/services/StorageService');
        const saved = await StorageService.saveItem(asset);
        useStore.getState().addToHistory?.({ ...asset, ...saved });
        toast.success(window.electronAPI?.upscale
            ? `Upscaled ${scale}× in ${(durationMs / 1000).toFixed(1)}s — saved to history.`
            : 'Enhanced image saved at full resolution. Review the print proof before ordering.');
    } catch (err) {
        const { UpscaleUnavailableError } = await import('@/services/upscale/UpscalerService');
        if (err instanceof UpscaleUnavailableError) {
            if (err.reason === 'gpu-not-ready') {
                toast.error('This machine cannot run the local engine (no usable GPU/Vulkan).');
            } else if (err.reason === 'no-electron') {
                toast.info('Local upscaling runs in the indii desktop app.');
            } else {
                toast.error(`Engine setup failed: ${err.message}`);
            }
            return;
        }
        toast.error(err instanceof Error ? `Upscale failed: ${err.message}` : 'Upscale failed.');
    }
};

/**
 * Batch print pack (ISSUE-327): plan the pack against the master, upscale
 * once (only if the PrintSpec verdict requires it), then export every pack
 * preset as a DPI-tagged print file. One engine run, N print-ready files.
 */
const PACK_PRESET_IDS = ['cover_art_distributor', 'vinyl_sleeve', 'poster_11x17', 'dtf_12x16'] as const;

export const runPrintPack = async (
    item: HistoryItem,
    toast: ReturnType<typeof useToast>,
): Promise<void> => {
    try {
        const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
        const resolved = await resolveStorageUrl(item.url);
        const dataUrl = await sourceDataUrl(resolved);
        const dims = await imageSize(dataUrl);
        const { planPrintOutput } = await import('@/services/print/PrintSpec');
        const plans = PACK_PRESET_IDS.map((id) => planPrintOutput({ srcWidth: dims.width, srcHeight: dims.height, presetId: id }));
        const unavailable = plans.filter(p => p.verdict === 'insufficient');
        if (unavailable.length) throw new Error(`This master cannot reach: ${unavailable.map(p => p.presetId).join(', ')}. Enlarge and save a master first, or use Print Size Check for individual targets.`);
        const maxFactor = Math.max(...plans.map(p => p.requiredUpscaleFactor));
        let masterUrl = resolved;
        if (maxFactor > 1) {
            const scale = maxFactor <= 2 ? 2 : 4;
            toast.info(`Enlarging the master ${scale}× for the print pack…`);
            if (window.electronAPI?.upscale) {
                const { upscalerService } = await import('@/services/upscale/UpscalerService');
                masterUrl = (await upscalerService.upscale({ dataUrl, scale })).outputDataUrl;
            } else {
                const { browserUpscale } = await import('@/services/upscale/BrowserUpscale');
                masterUrl = (await browserUpscale({ dataUrl, required: { width: dims.width * scale, height: dims.height * scale } })).url;
            }
        }

        const { exportMasterAsset, downloadAsZip } = await import('@/services/export/AssetExporter');
        const bundle = await exportMasterAsset({
            masterUrl,
            presets: PACK_PRESET_IDS.map((id) => ({ dimensionId: 'print', printPresetId: id })),
        });
        const { preparePressHandoff } = await import('@/services/print/preparePressHandoff');
        const press = await preparePressHandoff(bundle);
        if (press) {
            const a = document.createElement('a'); a.href = press.href; a.download = press.filename;
            document.body.appendChild(a); a.click(); a.remove();
        } else await downloadAsZip(bundle, `print-pack-${Date.now()}`);
        toast.success(`Print pack ready: ${bundle.length} DPI-tagged files downloaded.`);
    } catch (err) {
        const { UpscaleUnavailableError } = await import('@/services/upscale/UpscalerService');
        if (err instanceof UpscaleUnavailableError) {
            if (err.reason === 'gpu-not-ready') toast.error('Local engine cannot run on this machine (no usable GPU/Vulkan).');
            else if (err.reason === 'no-electron') toast.info('Local upscaling runs in the indii desktop app.');
            else toast.error(`Engine setup failed: ${err.message}`);
            return;
        }
        toast.error(err instanceof Error ? err.message : 'Print pack failed.');
    }
};

export interface CreativeGalleryProps {
    compact?: boolean;
    onSelect?: (item: HistoryItem) => void;
    className?: string;
    searchQuery?: string;
    onClearSearch?: () => void;
}

export interface GalleryItemProps {
    item: HistoryItem;
    onSelect: (item: HistoryItem) => void;
    setVideoInput: (key: 'firstFrame' | 'lastFrame', value: HistoryItem) => void;
    addCharacterReference: (ref: { image: HistoryItem; referenceType: "subject" | "style" | "reference" }) => void;
    setSelectedItem: (item: HistoryItem | null) => void;
    toast: ReturnType<typeof useToast>;
    generationMode: string;
    onDelete: (id: string, type: 'image' | 'video' | 'music' | 'text', origin: 'generated' | 'uploaded') => void;
    setPrompt: (prompt: string) => void;
    setViewMode: (mode: 'gallery' | 'canvas' | 'video_production' | 'showroom' | 'direct' | 'lab' | 'editor' | 'release') => void;
    playTrack: (track: HistoryItem) => void;
    pauseTrack: () => void;
    resumeTrack: () => void;
    currentTrack: HistoryItem | null;
    isPlaying: boolean;
    pinToClipboard: (item: HistoryItem) => void;
    sendToModule: (target: SendToTarget, payload: SendToPayload) => void;
    sendToStage: (target: CreativeStage, payload: StageHandoffPayload) => void;
    openInLayerEditor: (item: HistoryItem) => void;
    onDismissPanel?: () => void;
    key?: React.Key;
}
