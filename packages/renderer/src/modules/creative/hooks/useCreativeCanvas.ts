/* eslint-disable @typescript-eslint/no-explicit-any -- Module component with dynamic data */
import { useState, useRef, useEffect, useLayoutEffect, useMemo, useCallback } from 'react';
import { useStore, HistoryItem } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { useToast } from '@/core/context/ToastContext';
import { STUDIO_COLORS, CreativeColor } from '@/modules/creative/constants';
import { canvasOps, type CanvasTextProperties } from '@/modules/creative/services/CanvasOperationsService';
import { VideoDirector } from '@/modules/creative/services/VideoDirector';
import { saveAssetToStorage, saveCanvasStateToStorage, getCanvasStateFromStorage } from '@/services/storage/repository';
import { imageAnalysisService } from '@/services/image/ImageAnalysisService';
import { logger } from '@/utils/logger';
import { compileCreativeEditManifest, getCreativeSessionId, normalizeCreativeImageSize, summarizeCreativeEditManifest, type CreativeVaultScope } from '@/modules/creative/services/creativeManifest';
import { INTELLIGENCE_MODELS } from '@/core/config/intelligence-models';
import { creativeSessionService } from '@/services/creative/CreativeSessionService';
import { CreativeStorageService } from '@/services/creative/CreativeStorageService';
import { auth } from '@/services/firebase';
import { CostControlService } from '@/services/billing/CostControlService';
import { estimateCostUsd } from '@/services/intelligence/billing/ModelPricing';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { buildAssetStorageUri, resolveStorageUri } from '@/services/storage/storageUri';
import { CloudStorageService } from '@/services/CloudStorageService';
import { normalizeVideoAspectRatio } from '@/services/video/videoAspectRatio';
import type { Candidate } from '@/modules/creative/components/CandidateReview';

import { dataUrlToBlob, debounce, resolveEditableImageUrl, restoredStateHasContent, serializeCanvasObjects } from '@/modules/creative/hooks/creativeCanvasHelpers';
import { runMagicFill } from '@/modules/creative/hooks/creativeMagicFill';
import { saveCreativeCanvas } from '@/modules/creative/hooks/creativeCanvasSave';
import { exportCanvasBatchFormats, sendCanvasToBoard } from '@/modules/creative/hooks/creativeCanvasExport';

interface UseCreativeCanvasProps {
    item: HistoryItem | null;
    onClose: () => void;
    onRefine?: () => void;
}

export function useCreativeCanvas({ item, onClose, onRefine }: UseCreativeCanvasProps) {
    const { generatedHistory, currentProjectId, studioControls } = useStore(useShallow(state => ({
        generatedHistory: state.generatedHistory,
        currentProjectId: state.currentProjectId,
        studioControls: state.studioControls
    })));
    const toast = useToast();

    // UI State
    const [isProcessing, setIsProcessing] = useState(false);
    const [processingStatus, setProcessingStatus] = useState<string>('');
    const [isSelectingEndFrame, setIsSelectingEndFrame] = useState(false);
    const [isDefinitionsOpen, setIsDefinitionsOpen] = useState(false);
    const [isLayersPanelOpen, setIsLayersPanelOpen] = useState(false);
    const [selectedLayerId, setSelectedLayerId] = useState<string | null>(null);
    const [hasDetections, setHasDetections] = useState(false);
    const [activeTool, setActiveTool] = useState<'select' | 'line' | 'polygon' | 'text' | 'brush'>('brush');
    const isMagicFillMode = activeTool === 'brush';
    const [selectedText, setSelectedText] = useState<CanvasTextProperties | null>(null);
     
    const [historyTrigger, setHistoryTrigger] = useState(0); // Used to force UI update for canUndo/canRedo
    const [isSavingCanvas, setIsSavingCanvas] = useState(false);

    // Data State
    const [prompt, setPrompt] = useState('');
    const [activeColor, setActiveColor] = useState<CreativeColor>(STUDIO_COLORS[0]!);
    const toolRef = useRef(activeTool);
    const colorRef = useRef(activeColor);
    useLayoutEffect(() => {
        toolRef.current = activeTool;
        colorRef.current = activeColor;
    }, [activeTool, activeColor]);

    const [definitions, setDefinitions] = useState<Record<string, string>>({});
    const [referenceImages, setReferenceImages] = useState<Record<string, { mimeType: string, data: string } | null>>({});
    const [referenceRoles, setReferenceRoles] = useState<Record<string, CreativeVaultScope>>({});
    const [generatedCandidates, setGeneratedCandidates] = useState<Candidate[]>([]);
    const [endFrameItem, setEndFrameItem] = useState<{ id: string; url: string; prompt: string; type: 'image' | 'video' } | null>(null);
    const [magicFillPrompt, setMagicFillPrompt] = useState('');
    // ISSUE-1456: Synchronize isHighFidelity directly with studioControls.model
    const [isHighFidelity, setIsHighFidelityState] = useState(studioControls?.model === 'pro');

    useEffect(() => {
        setIsHighFidelityState(studioControls?.model === 'pro');
    }, [studioControls?.model]);

    const setIsHighFidelity = useCallback((nextVal: boolean | ((prev: boolean) => boolean)) => {
        setIsHighFidelityState(prev => {
            const next = typeof nextVal === 'function' ? nextVal(prev) : nextVal;
            const currentModel = useStore.getState?.()?.studioControls?.model;
            const desiredModel = next ? 'pro' : 'fast';
            if (currentModel !== desiredModel && typeof useStore.getState?.()?.setStudioControls === 'function') {
                useStore.getState().setStudioControls({ model: desiredModel });
            }
            return next;
        });
    }, []);

    // Canvas ref
    const canvasEl = useRef<HTMLCanvasElement>(null);
    // ISSUE-1395: tracks whether the user actually modified the fabric canvas
    // this session (change events only fire on real mutations — object
    // add/modify/remove/path — never on selection). The "Canvas" send flow
    // must not export/duplicate an untouched asset into the gallery; it only
    // persists (and stages) the edited output when this flag is set.
    const dirtyRef = useRef(false);
    // ISSUE-1395 follow-up: the serialized object list captured when the
    // editor finished initializing (after any restored state was loaded).
    // Undoing every change returns the canvas to this exact state, so a
    // "dirty but identical" canvas is treated as untouched — no duplicate
    // gallery export for edits that were fully undone.
    const baselineJsonRef = useRef<string | null>(null);
    // ISSUE-1395 follow-up: true when the editor restored a saved canvas
    // state that contains real content beyond the plain base image (drawn
    // annotations, shapes). Such content must travel to the board on the
    // first send even if the user does not touch the canvas.
    const restoredContentRef = useRef(false);
    // ISSUE-1395 follow-up: the last export this editor session staged, so
    // repeat sends of an unchanged canvas keep staging the same artifact
    // instead of falling back to the original asset.
    const lastExportRef = useRef<{ url: string; storageUri?: string } | null>(null);
    const sessionId = useMemo(() => getCreativeSessionId(item?.id ?? null, currentProjectId), [currentProjectId, item?.id]);
    const editManifest = useMemo(() => compileCreativeEditManifest({
        sessionId,
        projectId: currentProjectId,
        item,
        prompt: magicFillPrompt || prompt || item?.prompt || '',
        definitions,
        referenceImages,
        referenceRoles,
        generatedCandidates,
        settings: {
            modelTier: isHighFidelity || studioControls.model === 'pro' ? 'pro' : 'fast',
            resolution: studioControls.resolution,
            imageSize: normalizeCreativeImageSize(studioControls.imageSize),
            grounding: studioControls.useGrounding,
            aspectRatio: studioControls.aspectRatio,
            highFidelity: isHighFidelity,
        }
    }), [
        currentProjectId,
        definitions,
        generatedCandidates,
        isHighFidelity,
        item,
        magicFillPrompt,
        prompt,
        referenceImages,
        referenceRoles,
        sessionId,
        studioControls.aspectRatio,
        studioControls.imageSize,
        studioControls.model,
        studioControls.resolution,
        studioControls.useGrounding
    ]);
    const manifestRef = useRef(editManifest);
    useLayoutEffect(() => { manifestRef.current = editManifest; }, [editManifest]);
    const editSummary = useMemo(() => summarizeCreativeEditManifest(editManifest), [editManifest]);
    const uploadSessionMedia = async (
        mediaByColor: Record<string, { mimeType: string; data: string } | null>,
        rolesByColor: Record<string, CreativeVaultScope>,
        scopeFallback: CreativeVaultScope
    ): Promise<Record<string, string | null>> => {
        const userId = auth.currentUser?.uid;
        if (!userId) return {};

        const entries = await Promise.all(Object.entries(mediaByColor).map(async ([colorId, media]) => {
            if (!media) return [colorId, null] as const;
            const scope = rolesByColor[colorId] || scopeFallback;
            const uri = await CreativeStorageService.uploadReferenceMedia(
                userId,
                `data:${media.mimeType};base64,${media.data}`,
                'image',
                { scope, sessionId, projectId: currentProjectId ?? undefined }
            );
            return [colorId, uri] as const;
        }));

        return Object.fromEntries(entries);
    };
    const currentUserStorageUri = (assetId: string) => {
        const userId = auth.currentUser?.uid;
        return userId ? buildAssetStorageUri(assetId, userId) : undefined;
    };
    const candidatePersistenceUri = (candidate?: Candidate | null) => candidate?.storageUri || candidate?.url || null;
    const reserveImageBudget = async (modelId: typeof INTELLIGENCE_MODELS.IMAGE.GENERATION | typeof INTELLIGENCE_MODELS.IMAGE.FAST) => {
        const userId = auth.currentUser?.uid;
        if (!userId) {
            throw new Error('Auth required for creative image generation.');
        }

        const estimatedCost = estimateCostUsd(modelId, { images: 1 });
        const result = await CostControlService.checkAndReserve({
            operationType: 'image',
            estimatedCost,
            userId,
            metadata: {
                sessionId,
                routeId: editManifest.route.id,
                routeLabel: editManifest.route.label,
                modelId,
                resolution: editManifest.settings.imageSize || editManifest.settings.resolution,
            },
        });

        if (!result.allowed) {
            throw new Error(result.reason || 'Creative edit blocked by cost controls.');
        }
    };
    const persistSession = async (manifest = editManifest, extras: Record<string, unknown> = {}) => {
        try {
            await creativeSessionService.upsertFromManifest(manifest, extras as Parameters<typeof creativeSessionService.upsertFromManifest>[1]);
            return true;
        } catch (error) {
            logger.warn('[CreativeStudio] Creative session persistence skipped', error);
            return false;
        }
    };
    const updateSession = async (updates: Record<string, unknown>) => {
        try {
            await creativeSessionService.updateSession(sessionId, updates as Parameters<typeof creativeSessionService.updateSession>[1]);
        } catch (error) {
            logger.warn('[CreativeStudio] Creative session update skipped', error);
        }
    };

    // Sync prompt from item
    useEffect(() => {
        if (item) setPrompt(item.prompt);
    }, [item]);

    // Initialization
    // ISSUE-1391: this must be useLayoutEffect, not useEffect. Fabric.js
    // re-parents the React-owned <canvas> into its own wrapper container
    // (wrapElement: parentNode.replaceChild(container, canvas)). On editor
    // close React unmounts the subtree — passive (useEffect) cleanups run
    // AFTER the DOM nodes are removed, so canvasOps.dispose() fired too late
    // and fabric's cleanupDOM removeChild() threw "The node to be removed is
    // not a child of this node". A layout-effect cleanup runs synchronously
    // BEFORE React removes the node, letting dispose() unwrap the fabric
    // container first (fabric's cleanupDOM restores the original parent).
    useLayoutEffect(() => {
        let isMounted = true;
        let cancelPendingSave: (() => void) | undefined;

        async function setupCanvas() {
            if (!canvasEl.current || !item || item.type !== 'image') return;
            let editableImageUrl: string;
            try {
                editableImageUrl = await resolveEditableImageUrl(item);
            } catch (err: unknown) {
                logger.warn('[CreativeStudio] Selected image asset could not be resolved for editing', err);
                if (isMounted) {
                    toast.error('This asset cannot be opened in the editor because its image URL is unavailable.');
                }
                return;
            }

            const debouncedSave = debounce(async (snapshot: string) => {
                try {
                    await saveCanvasStateToStorage(item.id, snapshot);
                } catch (err: unknown) {
                    logger.warn('[CreativeStudio] Auto-save failed', err);
                }
            }, 1000);
            cancelPendingSave = debouncedSave.cancel;

            // Fire on every canvas mutation. Bump historyTrigger IMMEDIATELY so the
            // Undo/Redo buttons re-evaluate canUndo()/canRedo() right after a draw
            // (ISSUE-480 — they were stuck disabled until an unrelated re-render),
            // then debounce the heavier state persistence.
            const handleCanvasChange = (reason?: 'restore') => {
                if (!isMounted) return;
                if (reason === 'restore') {
                    setHistoryTrigger(prev => prev + 1);
                    return;
                }
                dirtyRef.current = true;
                setHistoryTrigger(prev => prev + 1);
                // Capture this canvas now; a delayed save must never read the
                // next image after the user switches through Project Assets.
                void canvasOps.toJSON().then(json => {
                    if (json && isMounted) debouncedSave(JSON.stringify(json));
                }).catch(err => logger.warn('[CreativeStudio] Canvas snapshot failed', err));
            };

            // Try to load any previous edits/annotations FIRST
            try {
                let savedState = await getCanvasStateFromStorage(item.id);
                if (savedState && item.origin === 'canvas-export') {
                    // Older saves rewrote the mutable JPEG preview under this
                    // history ID. The original export also has an immutable,
                    // extensionless asset with that ID. Recover that source
                    // only for base images explicitly pointing at this preview.
                    const originalUri = currentUserStorageUri(item.id);
                    if (originalUri) {
                        try {
                            type SavedImageNode = { src?: string; data?: { isBaseImage?: boolean }; objects?: SavedImageNode[] };
                            const parsed = JSON.parse(savedState) as SavedImageNode;
                            const affected: SavedImageNode[] = [];
                            const findMutableBase = (node: SavedImageNode) => {
                                if (node.data?.isBaseImage && resolveStorageUri(node.src) === `${originalUri}.jpg`) affected.push(node);
                                node.objects?.forEach(findMutableBase);
                            };
                            findMutableBase(parsed);
                            if (affected.length) {
                                const originalUrl = await resolveStorageUrl(originalUri);
                                if (!originalUrl.startsWith('gs://')) {
                                    affected.forEach(node => { node.src = originalUrl; });
                                    savedState = JSON.stringify(parsed);
                                }
                            }
                        } catch (error) {
                            logger.warn('[CreativeStudio] Original canvas source recovery was unavailable', error);
                        }
                    }
                }
                if (savedState && isMounted) {
                    // Initialize from saved layers, then repair stale/blank states
                    // that do not contain the selected asset as a base image.
                    canvasOps.initialize(canvasEl.current, undefined, async () => {
                        if (!isMounted) return;

                        await canvasOps.loadFromJSON(savedState);
                        if (!isMounted) return;
                        const recoveredBase = await canvasOps.ensureBaseImage(editableImageUrl);
                        if (!isMounted) return;
                        if (recoveredBase) {
                            logger.warn('[CreativeStudio] Restored missing base image from selected asset URL', {
                                itemId: item.id,
                            });
                        }
                        // Load-time object:added events are not user edits — the
                        // restored canvas is the baseline, not a change. Content
                        // beyond the plain base image is remembered so it can
                        // travel to the board on the first send.
                        dirtyRef.current = false;
                        if (isMounted) canvasOps.setTool(toolRef.current, colorRef.current);
                        baselineJsonRef.current = serializeCanvasObjects(await canvasOps.toJSON());
                        restoredContentRef.current = restoredStateHasContent(savedState);
                    }, handleCanvasChange, setSelectedText);
                } else if (isMounted) {
                    // Initialize WITH base image URL
                    canvasOps.initialize(canvasEl.current, editableImageUrl, async () => {
                        // The base image placement fires object:added before
                        // onReady — that is the baseline, not a user edit.
                        dirtyRef.current = false;
                        if (isMounted) canvasOps.setTool(toolRef.current, colorRef.current);
                        baselineJsonRef.current = serializeCanvasObjects(await canvasOps.toJSON());
                    }, handleCanvasChange, setSelectedText);
                }

                try {
                    const savedSession = await creativeSessionService.loadSession(sessionId);
                    if (savedSession && isMounted) {
                        setIsHighFidelity(savedSession.settings?.modelTier === 'pro');
                        setMagicFillPrompt(savedSession.prompt || '');
                        const restoredDefinitions = Object.fromEntries(
                            (savedSession.references || [])
                                .filter((ref) => ref.prompt.trim().length > 0)
                                .map((ref) => [ref.colorId, ref.prompt])
                        );
                        setDefinitions(restoredDefinitions);
                        setReferenceRoles(Object.fromEntries(
                            (savedSession.references || []).map(ref => [ref.colorId, ref.role || 'objects'])
                        ));

                        if ((savedSession.generatedCandidates || []).length > 0) {
                            const restoredCandidates = await Promise.all(
                                (savedSession.generatedCandidates || []).map(async (candidateUri) => ({
                                    id: crypto.randomUUID(),
                                    url: await resolveStorageUrl(candidateUri),
                                    storageUri: candidateUri.startsWith('data:') ? undefined : candidateUri,
                                    prompt: savedSession.prompt
                                }))
                            );
                            setGeneratedCandidates(restoredCandidates);
                        }
                    }
                } catch (sessionErr) {
                    logger.warn('[CreativeStudio] Creative session restore skipped', sessionErr);
                }
            } catch (err: unknown) {
                logger.warn('[CreativeStudio] Failed to restore canvas state', err);
                if (isMounted) {
                    // Fallback to fresh canvas with resolved URL
                    canvasOps.initialize(canvasEl.current, await resolveEditableImageUrl(item), async () => {
                        dirtyRef.current = false;
                        if (isMounted) canvasOps.setTool(toolRef.current, colorRef.current);
                        baselineJsonRef.current = serializeCanvasObjects(await canvasOps.toJSON());
                    }, handleCanvasChange, setSelectedText);
                }
            }
        }

        setupCanvas();

        return () => {
            isMounted = false;
            cancelPendingSave?.();
            if (item?.type === 'image' && dirtyRef.current) {
                void canvasOps.toJSON().then(json => {
                    if (json) return saveCanvasStateToStorage(item.id, JSON.stringify(json));
                }).catch(err => logger.warn('[CreativeStudio] Canvas switch save failed', err));
            }
            if (item?.type === 'image') {
                void creativeSessionService.upsertFromManifest(manifestRef.current, { lastAction: 'leave_editor' })
                    .catch(err => logger.warn('[CreativeStudio] Edit definitions save failed', err));
            }
            canvasOps.dispose();
        };
    }, [item]);

    // Sync brush color
    useEffect(() => {
        if (isMagicFillMode) {
            canvasOps.updateBrushColor(activeColor);
            setMagicFillPrompt(definitions[activeColor.id] || '');
        }
    }, [activeColor, isMagicFillMode, definitions]);

    const handlePromptChange = (val: string) => {
        setMagicFillPrompt(val);
        setDefinitions(prev => ({
            ...prev,
            [activeColor.id]: val
        }));
    };

    const toggleMagicFill = () => {
        const newTool = activeTool === 'brush' ? 'select' : 'brush';
        setActiveTool(newTool);
        
        if (activeTool === 'brush') {
            setGeneratedCandidates([]);
        }

        canvasOps.setTool(newTool, activeColor);

        if (newTool === 'brush') {
            toast.info(`Annotating with ${activeColor.name}. Describe your edit.`);
            setMagicFillPrompt(definitions[activeColor.id] || '');
        }
    };

    const handleSetTool = (tool: 'select' | 'line' | 'polygon' | 'text' | 'brush') => {
        setActiveTool(tool === 'text' ? 'select' : tool);
        canvasOps.setTool(tool, colorRef.current);
        if (tool === 'brush') {
            setMagicFillPrompt(definitions[activeColor.id] || '');
        }
    };

    const handleAddRectangle = () => {
        canvasOps.addRectangle(activeColor.hex);
        setHistoryTrigger(prev => prev + 1);
    };
    const handleAddCircle = () => {
        canvasOps.addCircle(activeColor.hex);
        setHistoryTrigger(prev => prev + 1);
    };
    const handleAddText = () => {
        handleSetTool('text');
        setHistoryTrigger(prev => prev + 1);
    };
    const handleAddSketchLayer = () => {
        const layerId = canvasOps.addBlankSketchLayer(activeColor.name || 'Sketch Layer');
        if (layerId) {
            handleSelectLayer(layerId);
        }
        handleSetTool('brush');
        setIsLayersPanelOpen(true);
        toast.info(`Blank sketch layer added. Draw on the canvas to create a sketch.`);
    };

    const handleFitArtboardToArtwork = () => {
        if (canvasOps.fitArtboardToArtwork()) {
            setHistoryTrigger(previous => previous + 1);
            toast.success('Artboard fitted to artwork. Undo restores the previous margins.');
        } else {
            toast.info('The artboard already fits the artwork.');
        }
    };

    const handleUndo = async () => {
        await canvasOps.undo();
        setHistoryTrigger(prev => prev + 1);
    };

    const handleRedo = async () => {
        await canvasOps.redo();
        setHistoryTrigger(prev => prev + 1);
    };

    // Layers panel: derived from historyTrigger so the list stays in sync with
    // every canvas mutation (add/remove/reorder/undo/redo) without a separate
    // subscription.
    const layers = useMemo(() => canvasOps.getLayers(), [historyTrigger]); // eslint-disable-line react-hooks/exhaustive-deps

    const toggleLayersPanel = () => setIsLayersPanelOpen(prev => !prev);

    const handleSelectLayer = (id: string) => {
        setSelectedLayerId(id);
        handleSetTool('select');
        canvasOps.selectLayer(id);
    };

    const handleToggleLayerVisibility = (id: string) => {
        canvasOps.toggleLayerVisibility(id);
        setHistoryTrigger(prev => prev + 1);
    };

    const handleToggleLayerLock = (id: string) => {
        canvasOps.toggleLayerLock(id);
        setHistoryTrigger(prev => prev + 1);
    };

    const handleDeleteLayer = (id: string) => {
        canvasOps.deleteLayer(id);
        if (selectedLayerId === id) setSelectedLayerId(null);
        setHistoryTrigger(prev => prev + 1);
    };

    const handleReorderLayer = (id: string, direction: 'up' | 'down') => {
        canvasOps.reorderLayer(id, direction);
        setHistoryTrigger(prev => prev + 1);
    };

    const persistDraftCandidates = async (candidates: Candidate[], sourcePrompt: string): Promise<Candidate[]> => {
        if (!item || candidates.length === 0) return candidates;
        const { addToHistory } = useStore.getState();
        const persistedCandidates: Candidate[] = [];

        await Promise.all(candidates.map(async (candidate, index) => {
            try {
                const blob = await dataUrlToBlob(candidate.url);
                const assetId = await saveAssetToStorage(blob);
                const storageUri = currentUserStorageUri(assetId);
                const persistedCandidate = {
                    ...candidate,
                    storageUri,
                };
                persistedCandidates[index] = persistedCandidate;
                addToHistory({
                    id: assetId,
                    url: candidate.url,
                    storageUri,
                    prompt: candidate.prompt || sourcePrompt || `Magic Edit option ${index + 1}`,
                    type: 'image',
                    timestamp: Date.now(),
                    projectId: currentProjectId || item.projectId || 'default',
                    origin: 'editor',
                    parentId: item.id,
                    tags: ['magic-edit', 'draft-candidate'],
                });
            } catch (error: unknown) {
                logger.warn('[CreativeStudio] Draft candidate persistence skipped', {
                    candidateId: candidate.id,
                    error: error instanceof Error ? error.message : String(error),
                });
            }
        }));

        return candidates.map((candidate, index) => persistedCandidates[index] ?? candidate);
    };

    const handleUpdateDefinition = (colorId: string, prompt: string) => {
        setDefinitions(prev => ({ ...prev, [colorId]: prompt }));
        if (colorId === activeColor.id) {
            setMagicFillPrompt(prompt);
        }
    };

    const handleUpdateReferenceImage = (colorId: string, image: { mimeType: string, data: string } | null) => {
        setReferenceImages(prev => ({ ...prev, [colorId]: image }));
    };

    const handleUpdateReferenceRole = (colorId: string, role: CreativeVaultScope) => {
        setReferenceRoles(prev => ({ ...prev, [colorId]: role }));
    };

    const handleDetectObjects = async () => {
        if (!item || !canvasOps.isInitialized()) return;
        const detectedCanvas = canvasEl.current;
        
        try {
            setIsProcessing(true);
            setProcessingStatus('Analyzing Image...');
            toast.info('Detecting objects...');

            const base64 = canvasOps.getBaseImageBase64();
            if (!base64) throw new Error('Could not extract base image.');

            const objects = await imageAnalysisService.detectObjects(base64);
            if (canvasEl.current !== detectedCanvas) return;
            if (objects && objects.length > 0) {
                handleSetTool('select');
                canvasOps.addBoundingBoxes(objects, async (label: string) => {
                    if (canvasEl.current !== detectedCanvas) return;
                    try {
                        setIsProcessing(true);
                        setProcessingStatus(`Extracting mask for: ${label}...`);
                        toast.info(`Smart selecting ${label}...`);
                        
                        const currentBase64 = canvasOps.getBaseImageBase64();
                        if (!currentBase64) return;
                        
                        const maskBase64 = await imageAnalysisService.extractSegmentationMask(currentBase64, label);
                        if (canvasEl.current !== detectedCanvas) return;
                        await canvasOps.addSegmentationMask(maskBase64, colorRef.current);
                        handleSetTool('brush');
                        toast.success(`Successfully selected ${label}.`);
                    } catch (err: any) {
                        logger.error('[CreativeStudio] Segmentation failed', err);
                        toast.error(err.message || 'Segmentation failed.');
                    } finally {
                        setIsProcessing(false);
                        setProcessingStatus('');
                    }
                });
                setHasDetections(true);
                toast.success(`Detected ${objects.length} objects.`);
            } else {
                toast.info('No prominent objects detected.');
            }
        } catch (error: any) {
            logger.error('[CreativeStudio] Object detection failed', error);
            toast.error(error.message || 'Object detection failed.');
        } finally {
            setIsProcessing(false);
            setProcessingStatus('');
        }
    };

    const handleClearDetections = () => {
        if (!canvasOps.isInitialized()) return;
        canvasOps.clearDetections();
        setHasDetections(false);
        toast.info('Cleared detections from canvas.');
    };

    const handleMagicFill = async () => {
        if (!item) return;
        await runMagicFill({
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
        });
    };

    const handleAnimate = async () => {
        if (!item || isProcessing) return;
        setIsProcessing(true);
        setProcessingStatus('Starting animation...');
        const { aspectRatio, coercedFrom } = normalizeVideoAspectRatio(studioControls.aspectRatio);
        if (coercedFrom && coercedFrom !== aspectRatio) {
            toast.info(`Animating ${coercedFrom} art as ${aspectRatio} video.`);
        }
        toast.info('Starting video generation...');
        try {
            const artwork = await prepareArtworkForAction();
            if (!artwork) return;
            const result = await VideoDirector.triggerAnimation(artwork, {
                aspectRatio,
            });
            if (!result.success) {
                throw new Error(result.error || 'Unknown error');
            }
            if (result.jobId) {
                // ISSUE-1395 (audit): the animation job used to be fired and
                // forgotten — the billed Veo artifact completed server-side
                // but was never surfaced anywhere. Poll to completion and add
                // the finished video to the gallery.
                const { VideoGeneration } = await import('@/services/video/VideoGenerationService');
                void VideoGeneration.waitForJob(result.jobId)
                    .then((completed) => {
                        const playableUrl = completed.output?.url || completed.videoUrl || completed.url || '';
                        if (!playableUrl) return;
                        const { addToHistory, currentProjectId: projectId } = useStore.getState();
                        addToHistory({
                            id: completed.id,
                            url: playableUrl,
                            prompt: `Animation of: ${item.prompt || 'untitled'}`,
                            type: 'video',
                            timestamp: Date.now(),
                            projectId: projectId || item.projectId || 'default',
                            origin: 'generated',
                        });
                        toast.success('Animation complete — added to your gallery!');
                    })
                    .catch((err: unknown) => {
                        logger.warn('[CreativeStudio] Animation job did not complete:', err);
                        toast.error(err instanceof Error ? err.message : 'Animation failed to complete.');
                    });
            }
            toast.success('Video generation started in background!');
        } catch (error: unknown) {
            toast.error(error instanceof Error ? error.message : 'Animation failed');
        } finally {
            setIsProcessing(false);
            setProcessingStatus('');
        }
    };

    const handleCandidateSelect = async (candidate: Candidate, index: number) => {
        await canvasOps.applyCandidateImage(candidate.url, isMagicFillMode, activeColor);
        setGeneratedCandidates([]);
        setHistoryTrigger(prev => prev + 1);
        await updateSession({
            lastAction: 'candidate_selected',
            selectedCandidateUri: candidate.storageUri || candidate.url,
            outputUri: candidate.storageUri || candidate.url,
        });
        toast.success(`Applied Option ${index + 1}`);
    };

    const handleCandidateApply = async (selected: Candidate[]) => {
        const first = selected[0];
        if (!first) return;
        const index = generatedCandidates.findIndex(candidate => candidate.id === first.id);
        await handleCandidateSelect(first, index >= 0 ? index : 0);
    };

    const handleFlattenCanvas = async () => {
        if (!canvasOps.isInitialized()) return;
        
        setIsProcessing(true);
        setProcessingStatus('Flattening Layers...');
        
        try {
            const success = await canvasOps.flattenCanvas();
            if (success) {
                toast.success('Canvas flattened! Edits are now permanent.');
                // Auto-save the new state
                await saveCanvas();
                await updateSession({
                    lastAction: 'flatten_canvas',
                });
            } else {
                toast.error('Failed to flatten canvas.');
            }
        } catch (error: any) {
            logger.error('[CreativeStudio] Flatten failed', error);
            toast.error('An error occurred while flattening.');
        } finally {
            setIsProcessing(false);
            setProcessingStatus('');
        }
    };

    /**
     * Persist the current canvas state: export the flattened artwork to
     * storage, add it to the gallery as a canvas-export asset, and save the
     * layer state for reload. Returns the persisted export ({url, storageUri})
     * so callers can hand the EDITED output onward (e.g. the canvas send
     * flow) — or null when nothing could be persisted.
     */
    const saveCanvas = async (): Promise<{ url: string; storageUri?: string } | null> => {
        if (!item) return null;
        return saveCreativeCanvas({
            item,
            toast,
            setIsSavingCanvas,
            currentUserStorageUri,
            currentProjectId,
            persistSession,
            editManifest,
            candidatePersistenceUri,
            generatedCandidates,
            baselineJsonRef,
            dirtyRef,
        });
    };

    const prepareArtworkForAction = async (): Promise<HistoryItem | null> => {
        if (!item || item.type !== 'image') return item;
        const sourceCanvas = canvasEl.current;
        const currentJson = serializeCanvasObjects(await canvasOps.toJSON());
        const changed = dirtyRef.current && currentJson !== baselineJsonRef.current;
        let saved = lastExportRef.current;
        if (changed || restoredContentRef.current) {
            saved = await saveCanvas();
            if (!saved?.storageUri) throw new Error('Save the current canvas before sending this artwork.');
            if (canvasEl.current !== sourceCanvas) return null;
            lastExportRef.current = saved;
            baselineJsonRef.current = currentJson;
            restoredContentRef.current = false;
        }
        return saved ? { ...item, url: saved.url, storageUri: saved.storageUri, parentId: item.id, origin: 'canvas-export' } : item;
    };

    /**
     * ISSUE-1391 (founder-requested flow): one-click handoff of the asset
     * being edited straight onto the canvas — the "more direct way of getting
     * assets between locations and pages". Stages it onto the InfiniteCanvas
     * with its natural dimensions and switches view. Mirrors
     * openImageInStudio's cascade positioning so repeated sends land visibly.
     *
     * ISSUE-1395 follow-up: an untouched canvas must NOT spawn a duplicate
     * gallery export ("Canvas edit of…") — persistence happens only when the
     * user actually changed something, and in that case the EDITED output
     * (not the original asset) is what lands on the board.
     */
    const handleSendToCanvas = async () => {
        if (!item) return;
        await sendCanvasToBoard({
            item,
            dirtyRef,
            baselineJsonRef,
            restoredContentRef,
            lastExportRef,
            saveCanvas,
            onClose,
            toast,
        });
    };

    const handleRefineInternal = async () => {
        if (!item) return;
        onClose();
        const { addWhiskItem, setPendingPrompt, setViewMode, setGenerationMode } = useStore.getState();
        setGenerationMode('image');
        setViewMode('gallery');
        const whiskId = crypto.randomUUID();
        addWhiskItem('subject', 'image', item.url, item.prompt || "Reference", whiskId);
        setPendingPrompt(item.prompt);
        try {
            const { ImageGeneration } = await import('@/services/image/ImageGenerationService');
            const { fetchAsBase64 } = await import('@/services/storage/safeStorageFetch');
            const { mimeType, base64 } = await fetchAsBase64(item.url);
            const caption = await ImageGeneration.captionImage({ mimeType, data: base64 }, 'subject');
            useStore.getState().updateWhiskItem('subject', whiskId, { intelligenceCaption: caption });
            toast.success("Essence locked!");
        } catch {
            toast.warning("Manual check required.");
        }
    };

    const handleCreateLastFrame = async () => {
        if (!item || item.type !== 'image') return;
        setIsProcessing(true);
        setProcessingStatus("Analyzing Scene...");
        try {
            const { ImageGeneration } = await import('@/services/image/ImageGenerationService');
            const { fetchAsBase64 } = await import('@/services/storage/safeStorageFetch');
            const artwork = await prepareArtworkForAction();
            if (!artwork) return;
            const { mimeType, base64 } = await fetchAsBase64(artwork.url);
            const preview = await CloudStorageService.compressImage(`data:${mimeType};base64,${base64}`, { maxWidth: 1024, maxHeight: 1024, quality: 0.8, format: 'jpeg' });
            const previewData = preview.dataUri.split(',')[1]!;
            // Print masters can exceed the edit payload limit when sent twice
            // as content and style. Reuse the bounded artwork preview for both.
            const synthesisImage = { mimeType: 'image/jpeg', data: previewData };
            const climaxDescription = await ImageGeneration.captionImage({ mimeType: 'image/jpeg', data: previewData }, 'subject');

            setProcessingStatus("Synthesizing...");
            const refinedPrompt = `${climaxDescription}, cinematic climax, dramatic lighting.`;
            const synthResults = await ImageGeneration.remixImage({
                contentImage: synthesisImage,
                styleImage: synthesisImage,
                prompt: refinedPrompt
            });

            if (!synthResults?.url) {
                throw new Error('The image service did not return a usable end frame. Try again.');
            }

            const storageUri = resolveStorageUri(synthResults.url);
            const targetAsset: HistoryItem = {
                id: crypto.randomUUID(),
                url: synthResults.url,
                storageUri,
                prompt: `End Frame: ${refinedPrompt}`,
                type: 'image',
                timestamp: Date.now(),
                projectId: currentProjectId
            };
            useStore.getState().addToHistory(targetAsset);
            setEndFrameItem(targetAsset as { id: string; url: string; prompt: string; type: 'image' | 'video' });
            toast.success("Climax frame created!");
        } catch (error: unknown) {
            toast.error(`Error: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
            setIsProcessing(false);
            setProcessingStatus('');
        }
    };

    const batchExportDimensions = async () => {
        if (!item) return;
        await exportCanvasBatchFormats({
            item,
            setIsProcessing,
            setProcessingStatus,
            currentUserStorageUri,
            currentProjectId,
            toast,
        });
    };

    return {
        // State
        isProcessing,
        processingStatus,
        isMagicFillMode,
        selectedText,
        updateSelectedText: (properties: Partial<CanvasTextProperties>) => canvasOps.updateSelectedText(properties),
        isSelectingEndFrame,
        isDefinitionsOpen,
        isLayersPanelOpen,
        layers,
        selectedLayerId,
        hasDetections,
        prompt,
        activeColor,
        definitions,
        referenceImages,
        referenceRoles,
        generatedCandidates,
        endFrameItem,
        magicFillPrompt,
        isHighFidelity,
        canvasEl,
        generatedHistory,

        // Setters
        setIsSelectingEndFrame,
        setEndFrameItem,
        setIsDefinitionsOpen,
        toggleLayersPanel,
        setActiveColor,
        setMagicFillPrompt: handlePromptChange,
        setIsHighFidelity,
        setGeneratedCandidates,

        // Handlers
        toggleMagicFill,
        handleUpdateDefinition,
        handleUpdateReferenceImage,
        handleUpdateReferenceRole,
        handleMagicFill,
        handleDetectObjects,
        handleClearDetections,
        handleSelectLayer,
        handleToggleLayerVisibility,
        handleToggleLayerLock,
        handleDeleteLayer,
        handleReorderLayer,
        handleAnimate,
        handleCandidateSelect,
        handleCandidateApply,
        saveCanvas,
        isSavingCanvas,
        handleFlattenCanvas,
        handleFitArtboardToArtwork,
        handleRefine: onRefine || handleRefineInternal,
        handleCreateLastFrame,
        batchExportDimensions,
        handleSendToCanvas,
        prepareArtworkForAction,
        handleUndo,
        handleRedo,
        canUndo: canvasOps.canUndo(),
        canRedo: canvasOps.canRedo(),
        activeTool,
        handleSetTool,
        handleAddRectangle,
        handleAddCircle,
        handleAddText,
        handleAddSketchLayer,
        sessionId,
        editManifest,
        editSummary,
    };
}
