import type { HistoryItem } from '@/core/store';
import { wrapTool, toolSuccess, toolError } from '@/services/agent/utils/ToolUtils';
import type { AnyToolFunction } from '@/services/agent/types';
import { importWithRetry } from '@/utils/dynamicImport';
import { logger } from '@/utils/logger';
import { PrintCropCancelledError, printGalleryReference } from '@/services/upscale/PrintPreparationControl';
import { handleGenerationError } from '@/services/agent/tools/generationToolErrors';

/** The Creative Director's print tools: prepare a print-ready file and check a print job. Part of DirectorTools. */
export const DirectorPrintTools: Record<string, AnyToolFunction> = {
    prepare_print_file: wrapTool('prepare_print_file', async (args: {
        imageUri: string;
        presetId: string;
        bleedMode?: 'fill' | 'extend';
        focusX?: number;
        focusY?: number;
        generateGuide?: boolean;
    }, context) => {
        try {
            const { getPrintPreset } = await import('@indii/shared');
            const preset = getPrintPreset(args.presetId);
            if (!preset) {
                return toolError(`Unknown print preset "${args.presetId}".`, 'INVALID_PRESET');
            }

            // Resolve asset identifier, reference tag, or upload index if provided instead of a direct URL
            const suppliedSource = context?.assetReferences?.find(asset => asset.id === args.imageUri || asset.alias === args.imageUri || asset.url === args.imageUri);
            const requiredSource = context?.assetReferences?.find(asset => asset.id === context.boardroomExecution?.sourceId);
            if (requiredSource && suppliedSource && suppliedSource.id !== requiredSource.id) {
                return toolError(`This request selected image ${requiredSource.id}. Use that image ID; do not substitute another asset. No print file was produced.`, 'SOURCE_SELECTION_MISMATCH');
            }
            const source = suppliedSource || requiredSource;
            let resolvedUri = source?.url || args.imageUri;
            const permittedSourceUris = [resolvedUri];
            const gallerySource = printGalleryReference(source?.id, context?.assetReferences);
            if (gallerySource) {
                // Cached workspace URLs can be thumbnails. Read the saved master
                // for this exact gallery ID through the authenticated product path.
                const { StorageService } = await import('@/services/StorageService');
                const original = await StorageService.get(gallerySource.id);
                if (!original || original.isTrashed) return toolError('The saved original is unavailable. Select the original artwork again.', 'SOURCE_NOT_FOUND');
                resolvedUri = original.storageUri || original.url;
                permittedSourceUris.push(resolvedUri, original.url);
            }
            if (requiredSource && !suppliedSource && !permittedSourceUris.includes(args.imageUri)) {
                return toolError(`This request selected image ${requiredSource.id}. Use that image ID; do not substitute another asset. No print file was produced.`, 'SOURCE_SELECTION_MISMATCH');
            }
            if (
                !resolvedUri.startsWith('data:image/') &&
                !resolvedUri.startsWith('blob:') &&
                !resolvedUri.startsWith('http://') &&
                !resolvedUri.startsWith('https://') &&
                !resolvedUri.startsWith('gs://')
            ) {
                const { useStore } = await importWithRetry(() => import('@/core/store'));
                const state = useStore.getState();

                const uploadMatch = resolvedUri.match(/^upload-(\d+)$/i);
                if (uploadMatch) {
                    const idx = parseInt(uploadMatch[1], 10);
                    if (state.uploadedImages && state.uploadedImages[idx]?.url) {
                        resolvedUri = state.uploadedImages[idx].url;
                    }
                }

                const brandMatch = resolvedUri.match(/^brand-asset-(\d+)$/i);
                if (brandMatch && resolvedUri === args.imageUri) {
                    const idx = parseInt(brandMatch[1], 10);
                    const ba = state.userProfile?.brandKit?.brandAssets?.[idx];
                    if (ba?.url) {
                        resolvedUri = ba.url;
                    }
                }

                const refMatch = resolvedUri.match(/^ref-image-(\d+)$/i);
                if (refMatch && resolvedUri === args.imageUri) {
                    const idx = parseInt(refMatch[1], 10);
                    const ref = state.userProfile?.brandKit?.referenceImages?.[idx];
                    if (ref?.url) {
                        resolvedUri = ref.url;
                    }
                }

                if (resolvedUri === args.imageUri) {
                    const found =
                        state.uploadedImages?.find((u) => u.id === args.imageUri) ||
                        state.generatedHistory?.find((h) => h.id === args.imageUri) ||
                        state.userProfile?.brandKit?.brandAssets?.find((b) => b.id === args.imageUri) ||
                        state.userProfile?.brandKit?.referenceImages?.find((r) => r.id === args.imageUri);
                    if (found?.url) {
                        resolvedUri = found.url;
                    }
                }

                if (resolvedUri === args.imageUri) {
                    try {
                        const { StorageService } = await import('@/services/StorageService');
                        const history = await StorageService.loadHistory(50);
                        const histItem = history.find((h) => h.id === args.imageUri);
                        if (histItem?.url) {
                            resolvedUri = histItem.url;
                        }
                    } catch {
                        // Ignore storage lookup error and proceed to cloud fallback
                    }
                }
            }

            // Storage originals use the same pixel enhancement and crop review
            // as uploads. Preserve the bucket instead of resolving an adjacent path.
            if (resolvedUri.startsWith('gs://')) {
                const { storage } = await import('@/services/firebase');
                const { ref, getDownloadURL } = await import('firebase/storage');
                resolvedUri = await getDownloadURL(ref(storage, resolvedUri));
            }

            // If the image is a data URL or accessible locally/client-side, execute local-native upscale directly
            if (
                resolvedUri.startsWith('data:image/') ||
                resolvedUri.startsWith('blob:') ||
                resolvedUri.startsWith('http://') ||
                resolvedUri.startsWith('https://')
            ) {
                const { printReadyUpscaleService } = await import('@/services/upscale/PrintReadyUpscaleService');
                const bleedPx = Math.round((preset.bleedIn ?? 0) * preset.dpi);
                const safePx = Math.round((preset.safeIn ?? 0) * preset.dpi);
                const targetW = Math.round(preset.widthIn * preset.dpi);
                const targetH = Math.round(preset.heightIn * preset.dpi);

                const outcome = await printReadyUpscaleService.upscaleToPrintReady({
                    dataUrl: resolvedUri,
                    targetWidth: targetW,
                    targetHeight: targetH,
                    dpi: preset.dpi,
                    format: 'image/png',
                    bleedPx,
                    safePx,
                    bleedMode: args.bleedMode ?? 'extend',
                    focusX: args.focusX ?? 0.5,
                    focusY: args.focusY ?? 0.5,
                    generateGuide: args.generateGuide ?? false,
                    cropConfirmationPresetId: args.presetId,
                    signal: context?.signal,
                });

                const { useStore } = await importWithRetry(() => import('@/core/store'));
                const { addToHistory, currentProjectId } = useStore.getState();
                const printAssetId = `print-${Date.now()}`;
                const printItem: HistoryItem = {
                    id: printAssetId,
                    url: outcome.dataUrl,
                    prompt: `Print-ready ${preset.label} (${outcome.width}x${outcome.height} @ ${outcome.dpi} DPI)`,
                    type: 'image',
                    timestamp: Date.now(),
                    projectId: context?.projectId || currentProjectId || 'default',
                    origin: 'editor',
                    preserveResolution: true,
                    meta: `print_${args.presetId}`,
                };
                context?.signal?.throwIfAborted();
                let gallerySaved = false;
                let versionRecorded = false;
                let savedUrl: string | undefined;
                const warnings: string[] = [];
                try {
                    const { StorageService } = await import('@/services/StorageService');
                    const saved = await StorageService.saveItem(printItem);
                    if (!saved?.url) throw new Error('Gallery storage returned no saved asset URL.');
                    savedUrl = saved.url;
                    printItem.url = saved.url;
                    printItem.storageUri = saved.storageUri;
                    gallerySaved = true;
                } catch (error) {
                    logger.warn('[prepare_print_file] Print file created; gallery persistence failed:', error);
                    warnings.push('The print file was created, but saving it to your gallery failed. Download the local copy before leaving this session.');
                }
                if (typeof addToHistory === 'function') addToHistory(printItem);
                if (gallerySaved && savedUrl) {
                    try {
                        const { AssetVersionService } = await import('@/services/assets/AssetVersionService');
                        await AssetVersionService.recordVersion({
                            assetId: printAssetId, parentVersionId: null, url: savedUrl, source: 'canvas-export',
                            provenance: { note: `Print preparation from ${args.imageUri.startsWith('data:') ? 'uploaded artwork' : args.imageUri}`, provider: outcome.method },
                            tags: ['print', args.presetId],
                        });
                        versionRecorded = true;
                    } catch (error) {
                        logger.warn('[prepare_print_file] Gallery saved; version recording failed:', error);
                        warnings.push('The print file is saved to your gallery, but its version record could not be saved.');
                    }
                }

                return toolSuccess(
                    {
                        assetId: printAssetId,
                        presetId: args.presetId,
                        width: outcome.width,
                        height: outcome.height,
                        dpi: outcome.dpi,
                        method: outcome.method,
                        durationMs: outcome.durationMs,
                        url: savedUrl,
                        fileCreated: true,
                        gallerySaved,
                        versionRecorded,
                        warnings,
                    },
                    `Print file created on-device (${outcome.method}) at ${outcome.width}x${outcome.height}px with ${outcome.dpi} DPI metadata. Asset ID: ${printAssetId}. ${warnings.length ? warnings.join(' ') : 'Saved to your gallery with its version record.'}`
                );
            }

            return toolError('The source image could not be found. Select an existing image or attach the original artwork before preparing a print file.', 'SOURCE_NOT_FOUND');
        } catch (err: unknown) {
            if (err instanceof PrintCropCancelledError) return {
                ...toolError(err.message, 'PRINT_CROP_CANCELLED'), status: 'CANCELLED',
            };
            return handleGenerationError(err, 'prepare_print_file');
        }
    }),

    get_print_job_status: wrapTool('get_print_job_status', async (args: { jobId: string }) => {
        try {
            const { db } = await import('@/services/firebase');
            const { doc, getDoc } = await import('firebase/firestore');
            const jobSnap = await getDoc(doc(db, 'print_jobs', args.jobId));
            if (!jobSnap.exists()) {
                return toolError(`Print job "${args.jobId}" not found.`, 'NOT_FOUND');
            }
            const data = jobSnap.data();
            return toolSuccess(data, `Print job ${args.jobId} is currently ${data.status} (Progress: ${data.progress || 0}%).`);
        } catch (err: unknown) {
            return toolError(`Failed to fetch print job status: ${err instanceof Error ? err.message : String(err)}`, 'FETCH_ERROR');
        }
    }),
};
