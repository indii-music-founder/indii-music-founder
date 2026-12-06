/**
 * The Creative canvas Magic Fill pipeline: masked edits (Pro semantic-map or
 * Flash inpaint, chained for several regions) and the unmasked remix fallback.
 * useCreativeCanvas passes its state in as a MagicFillContext.
 */
import type { HistoryItem, StoreState } from '@/core/store';
import type { useToast } from '@/core/context/ToastContext';
import { STUDIO_COLORS, type CreativeColor } from '@/modules/creative/constants';
import { canvasOps } from '@/modules/creative/services/CanvasOperationsService';
import { Editing } from '@/services/image/EditingService';
import { maskedTextCandidates } from '@/services/image/maskedTextEdit';
import { buildReferenceRolePrompt, compileCreativeEditManifest, normalizeCreativeImageSize, type CreativeEditManifest, type CreativeVaultScope } from '@/modules/creative/services/creativeManifest';
import { INTELLIGENCE_CONFIG, INTELLIGENCE_MODELS } from '@/core/config/intelligence-models';
import { CreativeStorageService } from '@/services/creative/CreativeStorageService';
import { auth } from '@/services/firebase';
import { CloudStorageService } from '@/services/CloudStorageService';
import type { Candidate } from '@/modules/creative/components/CandidateReview';

type ReferenceImage = { mimeType: string; data: string };
type ToastApi = ReturnType<typeof useToast>;

/** What the Magic Fill pipeline reads from the canvas hook. */
export interface MagicFillContext {
    item: HistoryItem;
    definitions: Record<string, string>;
    magicFillPrompt: string;
    activeColor: CreativeColor;
    referenceImages: Record<string, ReferenceImage | null>;
    referenceRoles: Record<string, CreativeVaultScope>;
    isHighFidelity: boolean;
    sessionId: string;
    currentProjectId: string;
    generatedCandidates: Candidate[];
    studioControls: StoreState['studioControls'];
    editManifest: CreativeEditManifest;
    toast: ToastApi;
    setIsProcessing: (processing: boolean) => void;
    setProcessingStatus: (status: string) => void;
    setGeneratedCandidates: (candidates: Candidate[]) => void;
    uploadSessionMedia: (mediaByColor: Record<string, ReferenceImage | null>, rolesByColor: Record<string, CreativeVaultScope>, scopeFallback: CreativeVaultScope) => Promise<Record<string, string | null>>;
    persistSession: (manifest?: CreativeEditManifest, extras?: Record<string, unknown>) => Promise<boolean>;
    updateSession: (updates: Record<string, unknown>) => Promise<void>;
    reserveImageBudget: (modelId: typeof INTELLIGENCE_MODELS.IMAGE.GENERATION | typeof INTELLIGENCE_MODELS.IMAGE.FAST) => Promise<void>;
    persistDraftCandidates: (candidates: Candidate[], sourcePrompt: string) => Promise<Candidate[]>;
    candidatePersistenceUri: (candidate?: Candidate | null) => string | null;
}

/** Run Magic Fill on the canvas with the current color definitions and prompt. */
export async function runMagicFill(ctx: MagicFillContext): Promise<void> {
    const {
        item,
        definitions,
        magicFillPrompt,
        activeColor,
        referenceImages,
        referenceRoles,
        isHighFidelity,
        sessionId,
        currentProjectId,
        generatedCandidates,
        studioControls,
        editManifest,
        toast,
        setIsProcessing,
        setProcessingStatus,
        setGeneratedCandidates,
        uploadSessionMedia,
        persistSession,
        updateSession,
        reserveImageBudget,
        persistDraftCandidates,
        candidatePersistenceUri,
    } = ctx;
    const activeDefinitions = Object.fromEntries(
        Object.entries(definitions).filter(([, val]) => val.trim().length > 0)
    );

    if (Object.keys(activeDefinitions).length === 0 && !magicFillPrompt) {
        toast.error("Please describe the edit you want to make.");
        return;
    }

    const finalDefinitions = { ...activeDefinitions };
    if (magicFillPrompt && !finalDefinitions[activeColor.id]) {
        finalDefinitions[activeColor.id] = magicFillPrompt;
    }
    const activeKeys = Object.keys(finalDefinitions);
    const roleInstructions = buildReferenceRolePrompt(finalDefinitions, referenceRoles, activeKeys);
    const activeReferenceEntries = activeKeys
        .map(colorId => {
            const reference = referenceImages[colorId];
            if (!reference) return null;
            const colorName = STUDIO_COLORS.find(c => c.id === colorId)?.name.toUpperCase() ?? colorId.toUpperCase();
            return { colorId, colorName, reference };
        })
        .filter((entry): entry is { colorId: string; colorName: string; reference: { mimeType: string; data: string } } => !!entry);

    setIsProcessing(true);
    setProcessingStatus(isHighFidelity ? "Capturing Visual Context..." : "Architecting Masks...");
    toast.info(isHighFidelity ? 'Starting High-Fidelity Pro Edit...' : 'Starting High-Speed Flash Edit...');

    try {
        setProcessingStatus(isHighFidelity ? "Reasoning (Pro)..." : "Inpainting (Flash)...");
        const prepared = canvasOps.prepareMasksForEdit(finalDefinitions, referenceImages);

        if (prepared && prepared.masks.length > 0) {
            const combinedPrompt = Object.values(finalDefinitions).join(". ") || magicFillPrompt;
            const roleAwarePrompt = [
                combinedPrompt,
                roleInstructions.length > 0 ? `Reference role guidance:\n${roleInstructions.join('\n')}` : '',
            ].filter(Boolean).join('\n\n');
            const referenceAssetUris = await uploadSessionMedia(referenceImages, referenceRoles, 'objects');
            const rawMaskAssetUris = await Promise.all(prepared.masks.map(async (mask) => {
                const userId = auth.currentUser?.uid;
                if (!userId) return null;
                return CreativeStorageService.uploadReferenceMedia(
                    userId,
                    `data:${mask.mimeType};base64,${mask.data}`,
                    'image',
                    { scope: 'masks', sessionId }
                );
            }));
            const maskAssetUris = rawMaskAssetUris.filter((uri): uri is string => !!uri);
            const sessionSnapshot = compileCreativeEditManifest({
                sessionId,
                projectId: currentProjectId,
                item,
                prompt: combinedPrompt,
                definitions: finalDefinitions,
                referenceImages,
                referenceRoles,
                referenceAssetUris,
                maskUris: maskAssetUris,
                generatedCandidates,
                settings: {
                    modelTier: isHighFidelity || studioControls.model === 'pro' ? 'pro' : 'fast',
                    resolution: studioControls.resolution,
                    imageSize: normalizeCreativeImageSize(studioControls.imageSize),
                    grounding: studioControls.useGrounding,
                    aspectRatio: studioControls.aspectRatio,
                    highFidelity: isHighFidelity,
                }
            });

            await persistSession(sessionSnapshot, {
                lastAction: 'magic_fill',
                status: 'active',
            });

            // A dense seven-color semantic guide was reproduced in the
            // generated artwork. Keep small joint edits, but isolate larger
            // sets with one binary mask per step so guide colors never enter
            // the model input as possible artwork colors.
            // Literal lettering is rendered with real fonts per region;
            // the image model still handles other visual instructions.
            const hasLiteralText = prepared.masks.some(mask => !mask.referenceImage && maskedTextCandidates(mask.prompt).length > 0);
            if (isHighFidelity && prepared.masks.length <= 2 && !hasLiteralText) {
                await reserveImageBudget(INTELLIGENCE_MODELS.IMAGE.GENERATION);
                const maskKeys = prepared.masks.map(mask => mask.colorId);
                const isMultiMask = prepared.masks.length > 1;

                let maskData: string | null = null;
                let promptPayload = roleAwarePrompt;
                let useSemanticMap = false;
                let referenceImagesForEdit: { mimeType: string; data: string }[] = [];

                if (isMultiMask) {
                    maskData = canvasOps.extractSemanticMask(maskKeys);
                    useSemanticMap = true;
                    const maxReferenceImages = INTELLIGENCE_CONFIG.IMAGE.DEFAULT.maxReferenceImages;
                    const regionReferences = activeReferenceEntries.filter(entry => maskKeys.includes(entry.colorId));
                    const visibleReferences = regionReferences.slice(0, maxReferenceImages);
                    const droppedReferences = regionReferences.slice(maxReferenceImages);

                    if (droppedReferences.length > 0) {
                        toast.warning(`Dropped ${droppedReferences.map(ref => ref.colorName).join(', ')} because Nano Banana Pro only accepts up to ${maxReferenceImages} reference images.`);
                    }

                    const referenceIndexByColor = new Map(visibleReferences.map((entry, index) => [entry.colorId, index + 1] as const));
                    const legend = maskKeys.map(colorId => {
                        const colorDef = STUDIO_COLORS.find(c => c.id === colorId);
                        const label = colorDef ? colorDef.name.toUpperCase() : 'MARKED';
                        const referenceIndex = referenceIndexByColor.get(colorId);
                        const referenceText = referenceIndex
                            ? `uses reference image ${referenceIndex}`
                            : 'has no reference image';
                        return `- ${label} REGION ${referenceText}: ${finalDefinitions[colorId]}`;
                    }).join('\n');
                    const regionRoles = buildReferenceRolePrompt(finalDefinitions, referenceRoles, maskKeys);
                    promptPayload = `Applying multiple edits defined by color mask:\n${legend}\n\n${regionRoles.length > 0 ? `Reference role guidance:\n${regionRoles.join('\n')}` : ''}`.trim();

                    referenceImagesForEdit = visibleReferences.map(entry => entry.reference);
                } else {
                    const mask = prepared.masks[0]!;
                    maskData = mask.data;
                    promptPayload = [mask.prompt, ...buildReferenceRolePrompt(finalDefinitions, referenceRoles, [mask.colorId])].join('\n\n');
                    referenceImagesForEdit = mask.referenceImage ? [mask.referenceImage] : [];
                }

                if (maskData) {
                    const result = await Editing.editImage({
                        image: prepared.baseImage,
                        mask: { mimeType: 'image/png', data: maskData },
                        referenceImages: referenceImagesForEdit,
                        prompt: promptPayload,
                        forceHighFidelity: true,
                        model: INTELLIGENCE_MODELS.IMAGE.GENERATION,
                        imageSize: normalizeCreativeImageSize(studioControls.imageSize),
                        aspectRatio: studioControls.aspectRatio,
                        useSemanticMap,
                        sessionId,
                        routeId: editManifest.route.id,
                        routeLabel: editManifest.route.label,
                        routeReason: editManifest.route.reason,
                    });

                    if (result) {
                        const candidates = [{
                            id: crypto.randomUUID(),
                            url: result.url,
                            prompt: promptPayload,
                            thoughtSignature: result.thoughtSignature
                        }];
                        const persistedCandidates = await persistDraftCandidates(candidates, promptPayload);
                        setGeneratedCandidates(persistedCandidates);
                        await updateSession({
                            lastAction: 'high_fidelity_edit',
                            generatedCandidates: persistedCandidates.map(candidate => candidate.storageUri || candidate.url),
                            selectedCandidateUri: persistedCandidates[0]?.storageUri || result.url,
                            outputUri: persistedCandidates[0]?.storageUri || result.url,
                        });
                        toast.success(`High-Fidelity Edit Complete!`);
                    }
                }
            } else if (prepared.masks.length === 1 && !isHighFidelity) {
                await reserveImageBudget(INTELLIGENCE_MODELS.IMAGE.FAST);
                const result = await Editing.editImage({
                    image: prepared.baseImage,
                    mask: prepared.masks[0],
                    referenceImage: prepared.masks[0]?.referenceImage,
                    prompt: [prepared.masks[0]!.prompt, ...buildReferenceRolePrompt(finalDefinitions, referenceRoles, [prepared.masks[0]!.colorId])].join('\n\n'),
                    forceHighFidelity: false,
                    model: INTELLIGENCE_MODELS.IMAGE.FAST,
                    imageSize: normalizeCreativeImageSize(studioControls.imageSize),
                    aspectRatio: studioControls.aspectRatio,
                    sessionId,
                routeId: editManifest.route.id,
                routeLabel: editManifest.route.label,
                routeReason: editManifest.route.reason,
                });

                if (result) {
                    const candidates = [{
                        id: crypto.randomUUID(),
                        url: result.url,
                        prompt: combinedPrompt
                    }];
                    const persistedCandidates = await persistDraftCandidates(candidates, combinedPrompt);
                    setGeneratedCandidates(persistedCandidates);
                    await updateSession({
                        lastAction: 'speed_edit',
                        generatedCandidates: persistedCandidates.map(candidate => candidate.storageUri || candidate.url),
                        selectedCandidateUri: persistedCandidates[0]?.storageUri || result.url,
                        outputUri: persistedCandidates[0]?.storageUri || result.url,
                    });
                    toast.success(`Speedy Edit Complete!`);
                }
            } else {
                setProcessingStatus(isHighFidelity ? "Chaining Edits (Pro)..." : "Chaining Edits (Flash)...");
                await reserveImageBudget(isHighFidelity ? INTELLIGENCE_MODELS.IMAGE.GENERATION : INTELLIGENCE_MODELS.IMAGE.FAST);
                const results = await Editing.multiMaskEdit({
                    image: prepared.baseImage,
                    masks: prepared.masks.map(mask => ({ ...mask, prompt: [mask.prompt, ...buildReferenceRolePrompt(finalDefinitions, referenceRoles, [mask.colorId])].join('\n\n') })),
                    variationCount: 1,
                    model: isHighFidelity ? INTELLIGENCE_MODELS.IMAGE.GENERATION : INTELLIGENCE_MODELS.IMAGE.FAST,
                    imageSize: normalizeCreativeImageSize(studioControls.imageSize),
                    aspectRatio: studioControls.aspectRatio,
                    sessionId,
                    routeId: editManifest.route.id,
                    routeLabel: editManifest.route.label,
                    routeReason: editManifest.route.reason,
                });

                if (results.length > 0) {
                    const candidates = results.map(r => ({
                        id: r.id,
                        url: r.url,
                        prompt: r.prompt
                    }));
                    const persistedCandidates = await persistDraftCandidates(candidates, combinedPrompt);
                    setGeneratedCandidates(persistedCandidates);
                    const firstCandidateUri = candidatePersistenceUri(persistedCandidates[0]) ?? candidatePersistenceUri(candidates[0]);
                    await updateSession({
                        lastAction: 'multi_region_edit',
                        generatedCandidates: persistedCandidates.map(candidate => candidate.storageUri || candidate.url),
                        selectedCandidateUri: firstCandidateUri,
                        outputUri: firstCandidateUri,
                    });
                    toast.success("Multi-Region Chain Complete!");
                }
            }
            } else {
                setProcessingStatus("Remixing Visuals...");
                const { ImageGeneration } = await import('@/services/image/ImageGenerationService');
                const sourceUrl = canvasOps.getFlattenedDataURL({ format: 'png', multiplier: 1 }) || item.url;
                const blob = sourceUrl.startsWith('data:')
                    ? await CloudStorageService.dataURItoBlob(sourceUrl)
                    : await (await fetch(sourceUrl)).blob();
            const mimeType = blob.type || 'image/png';
            const base64data = await new Promise<string>((resolve) => {
                const reader = new FileReader();
                reader.onloadend = () => resolve((reader.result as string).split(',')[1] ?? '');
                reader.readAsDataURL(blob);
            });

            const result = await ImageGeneration.remixImage({
                contentImage: { mimeType, data: base64data },
                styleImage: { mimeType, data: base64data },
                prompt: magicFillPrompt
            });

            if (result) {
                const candidates = [{
                    id: crypto.randomUUID(),
                    url: result.url,
                    prompt: magicFillPrompt
                }];
                const persistedCandidates = await persistDraftCandidates(candidates, magicFillPrompt);
                setGeneratedCandidates(persistedCandidates);
                await updateSession({
                    lastAction: 'remix_edit',
                    generatedCandidates: persistedCandidates.map(candidate => candidate.storageUri || candidate.url),
                    selectedCandidateUri: persistedCandidates[0]?.storageUri || result.url,
                    outputUri: persistedCandidates[0]?.storageUri || result.url,
                });
                toast.success("Remix Generated! Hint: Draw on the image for targeted edits.");
            }
        }
    } catch (error: unknown) {
        toast.error(error instanceof Error ? error.message : 'Failed to process edit');
    } finally {
        setIsProcessing(false);
        setProcessingStatus('');
    }
}
