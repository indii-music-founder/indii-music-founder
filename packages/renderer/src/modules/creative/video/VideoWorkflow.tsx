import { resolveStorageUri } from '@/services/storage/storageUri';
import { processJobUpdate, extractVideoAnchorUris } from '@/modules/creative/video/processVideoJobUpdate';
export { processJobUpdate } from '@/modules/creative/video/processVideoJobUpdate';
export type { JobStatus, VideoJobUpdateData } from '@/modules/creative/video/processVideoJobUpdate';
import { logger } from '@/utils/logger';
import { VideoAspectRatioSchema } from '@/modules/creative/video/schemas';

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useStore, HistoryItem } from '@/core/store';
import { projectBucketMatches } from '@/core/constants';
import { useShallow } from 'zustand/react/shallow';
import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { VideoGeneration } from "@/services/video/VideoGenerationService";
import { WhiskService } from "@/services/WhiskService";
import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '@/services/firebase';
import { materializeVideoFrameForHandoff } from '@/services/creative/CreativeMediaHandoffService';
import { creativeAssetPayloadToHistoryItem, readCreativeAssetDrag, writeCreativeAssetDrag } from '@/services/creative/CreativeAssetDragService';
import { Scissors, ChevronDown, ChevronUp, Music, Trash2, Send } from 'lucide-react';
import { ErrorBoundary } from '@/core/components/ErrorBoundary';
import { StoryboardSyncView } from '@/modules/creative/video/components/StoryboardSyncView';
import { SessionIngestionPanel } from '@/modules/creative/video/components/SessionIngestionPanel';
import { BlenderStudioView } from '@/modules/creative/video/components/BlenderStudioView';
import { VideoModeSwitcher } from '@/modules/creative/video/components/VideoModeSwitcher';
import { VideoTechnicalSettings } from '@/modules/creative/video/components/VideoTechnicalSettings';

import { IntelligencePromptInput } from '@/modules/creative/components/veo/IntelligencePromptInput';
import { DailiesStrip } from '@/modules/creative/video/components/DailiesStrip';
import { VideoStage } from '@/modules/creative/video/components/VideoStage';
import { useGlobalShortcut } from '@/hooks/useGlobalShortcut';
import { resolveStorageUrl } from '@/services/storage/resolveStorageUrl';
import { useToast } from '@/core/context/ToastContext';
import { useOptionalAdaptiveWorkspace } from '@/components/layout/AdaptiveWorkspaceContext';

// Lazy load the heavy Editor
const VideoEditor = React.lazy(() => import('@/modules/creative/video/editor/VideoEditor').then(module => ({ default: module.VideoEditor })));

export default function VideoWorkflow() {
    const workspaceMode = useOptionalAdaptiveWorkspace()?.mode ?? 'wide';
    // Global State
    // ⚡ Bolt Optimization: Use useShallow to prevent re-renders on unrelated store updates (like prompt keystrokes)
    const {
        generatedHistory,
        addToHistory,
        updateHistoryItem,
        creativePrompt,
        setCreativePrompt,
        studioControls,
        currentProjectId,
        videoInputs,
        currentOrganizationId,
        pendingPrompt,
        setPendingPrompt,
        selectedItem,
        setVideoInputs,
        whiskState,
        characterReferences,
        setStudioControls,
        isRightPanelOpen,
        toggleRightPanel,
        isPromptBuilderOpen,
        togglePromptBuilder,
        pendingStageHandoff,
        consumeStageHandoff,
        addCharacterReference, sendToStage, userProfile
    } = useStore(useShallow((state: import('@/core/store').StoreState) => ({
        generatedHistory: state.generatedHistory,
        addToHistory: state.addToHistory,
        updateHistoryItem: state.updateHistoryItem,
        creativePrompt: state.creativePrompt,
        setCreativePrompt: state.setCreativePrompt,
        studioControls: state.studioControls,
        currentProjectId: state.currentProjectId,
        videoInputs: state.videoInputs,
        currentOrganizationId: state.currentOrganizationId,
        pendingPrompt: state.pendingPrompt,
        setPendingPrompt: state.setPendingPrompt,
        selectedItem: state.selectedItem,
        setVideoInputs: state.setVideoInputs,
        whiskState: state.whiskState,
        characterReferences: state.characterReferences,
        setStudioControls: state.setStudioControls,
        isRightPanelOpen: state.isRightPanelOpen,
        toggleRightPanel: state.toggleRightPanel,
        isPromptBuilderOpen: state.isPromptBuilderOpen,
        togglePromptBuilder: state.togglePromptBuilder,
        pendingStageHandoff: state.pendingStageHandoff,
        consumeStageHandoff: state.consumeStageHandoff,
        addCharacterReference: state.addCharacterReference, sendToStage: state.sendToStage, userProfile: state.userProfile
    })));

    // Editor Store
    const {
        viewMode, setViewMode, jobId, setJobId,
        status: jobStatus, setStatus: setJobStatus,
        progress: jobProgress, setProgress: setJobProgress,
        inputAudio, storyboardProject
    } = useVideoEditorStore(useShallow(state => ({
        viewMode: state.viewMode, setViewMode: state.setViewMode,
        jobId: state.jobId, setJobId: state.setJobId,
        status: state.status, setStatus: state.setStatus,
        progress: state.progress, setProgress: state.setProgress,
        inputAudio: state.inputAudio, storyboardProject: state.storyboardProject
    })));

    const toast = useToast();
    const blenderOwnerUid = useStore(state => state.user?.uid);

    // View State: 'director' (Generation) or 'editor' (Timeline)
    const [localPrompt, setLocalPrompt] = useState(creativePrompt ?? '');
    const localPromptRef = useRef(localPrompt);

    // Keep ref in sync
    useEffect(() => { localPromptRef.current = localPrompt; }, [localPrompt]);

    // Director State
    const [activeVideo, setActiveVideo] = useState<HistoryItem | null>(null);
    const [sourceJobId, setSourceJobId] = useState<string | null>(null);


    // Stable handler for drag start
    const handleDragStart = React.useCallback((e: React.DragEvent, item: HistoryItem) => {
        writeCreativeAssetDrag(e.dataTransfer, item, 'veo-dailies');
    }, []);

    const handleCreativeAssetDrop = React.useCallback(async (event: React.DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const payload = readCreativeAssetDrag(event.dataTransfer);
        if (!payload) return;
        const item = creativeAssetPayloadToHistoryItem(payload);

        try {
            if (item?.type === 'image') {
                if (!videoInputs.firstFrame) {
                    setVideoInputs({ firstFrame: item });
                    toast.success('Dropped image set as Veo’s first frame.');
                } else if (!videoInputs.lastFrame) {
                    setVideoInputs({ lastFrame: item });
                    toast.success('Dropped image set as Veo’s last frame.');
                } else {
                    addCharacterReference({
                        image: item,
                        referenceType: 'reference',
                        name: item.prompt || payload.asset.name,
                    });
                    toast.success('Dropped image added as a Veo visual reference.');
                }
                return;
            }

            if (item?.type === 'video') {
                const userId = auth.currentUser?.uid;
                if (!userId) throw new Error('Sign in before creating a Veo continuity frame.');
                setActiveVideo(item);
                setSourceJobId(item.id);
                const continuityFrame = await materializeVideoFrameForHandoff(item, 'last', {
                    userId,
                    projectId: currentProjectId || item.projectId || undefined,
                });
                setVideoInputs({ firstFrame: continuityFrame, lastFrame: null });
                toast.success('Dropped video loaded; its last frame starts the next Veo shot.');
                return;
            }

            if (item?.type === 'music') {
                useVideoEditorStore.getState().setInputAudio(item.url);
                toast.success('Dropped audio attached to the Veo shot.');
                return;
            }

            toast.info(`${payload.asset.name} cannot be used by Veo yet.`);
        } catch (error) {
            logger.error('[veo-drop] Failed to prepare dropped asset', error);
            toast.error(error instanceof Error ? error.message : 'Failed to prepare the dropped asset for video.');
        }
    }, [addCharacterReference, currentProjectId, setVideoInputs, toast, videoInputs.firstFrame, videoInputs.lastFrame]);

    // ⚡ Bolt Optimization: Memoize filtered video list to prevent DailiesStrip re-renders
    const videoHistory = useMemo(() => {
        return generatedHistory.filter(h => h.type === 'video' && (!currentProjectId || projectBucketMatches(h.projectId, currentProjectId)));
    }, [generatedHistory, currentProjectId]);

    // Sync pending prompt
    useEffect(() => {
        if (pendingPrompt) {
            setLocalPrompt(pendingPrompt);
            setCreativePrompt(pendingPrompt);

            setPendingPrompt(null);
        }
    }, [pendingPrompt, setCreativePrompt, setPendingPrompt]);

    // Consume cross-stage handoff for Veo. A video sent from Omni (or the
    // gallery) is loaded as the active source and its last frame is persisted
    // as Veo's first frame. Veo only extends Veo-generated provider outputs,
    // so frame continuity is the supported bridge for arbitrary/Omni videos.
    useEffect(() => {
        const handoff = pendingStageHandoff?.veo;
        if (!handoff) return;

        consumeStageHandoff('veo');
        let cancelled = false;

        const receiveAsset = async () => {
            const { item, role } = handoff;

            try {
                if (role === 'reference-image' && item.type === 'image') {
                    addCharacterReference({
                        image: item,
                        referenceType: 'reference',
                        name: item.prompt || 'Reference Image'
                    });
                    toast.success('Reference image received in Veo');
                    return;
                }

                if (role === 'source-video' && item.type === 'video') {
                    setActiveVideo(item);
                    setSourceJobId(item.id);
                    const userId = auth.currentUser?.uid;
                    if (!userId) throw new Error('Sign in before creating a Veo continuity frame.');
                    const firstFrame = await materializeVideoFrameForHandoff(item, 'last', {
                        userId,
                        projectId: currentProjectId || item.projectId || undefined,
                    });
                    if (cancelled) return;
                    setVideoInputs({ firstFrame, lastFrame: null });
                    toast.success('Video loaded in Veo with its last frame ready for continuation');
                    return;
                }

                if ((role === 'first-frame' || role === 'last-frame') && (item.type === 'image' || item.type === 'video')) {
                    const slot = role === 'first-frame' ? 'firstFrame' : 'lastFrame';
                    let frame = item;
                    if (item.type === 'video') {
                        const userId = auth.currentUser?.uid;
                        if (!userId) throw new Error('Sign in before extracting a video frame.');
                        frame = await materializeVideoFrameForHandoff(
                            item,
                            role === 'first-frame' ? 'first' : 'last',
                            {
                                userId,
                                projectId: currentProjectId || item.projectId || undefined,
                            },
                        );
                    }
                    if (cancelled) return;
                    setVideoInputs({ [slot]: frame });
                    setSourceJobId(item.id);
                    toast.success(`${role === 'first-frame' ? 'First' : 'Last'} frame received in Veo`);
                    return;
                }

                logger.warn('[veo-handoff] Unsupported asset/role combination', { role, type: item.type });
                toast.error('That asset cannot be used by Veo in the selected role.');
            } catch (error) {
                if (cancelled) return;
                logger.error('[veo-handoff] Failed to prepare handoff', error);
                toast.error(error instanceof Error ? error.message : 'Failed to prepare the asset for video.');
            }
        };

        void receiveAsset();
        return () => { cancelled = true; };
    }, [pendingStageHandoff?.veo, setVideoInputs, consumeStageHandoff, addCharacterReference, toast, currentProjectId]);

    // The editor is a first-class destination. Route the original durable
    // video into the timeline instead of regenerating or re-uploading it.
    useEffect(() => {
        const handoff = pendingStageHandoff?.editor;
        if (!handoff) return;

        consumeStageHandoff('editor');
        if (handoff.item.type !== 'video' && handoff.item.type !== 'image') {
            toast.error('Only video or image assets can be opened in the timeline editor.');
            return;
        }

        setActiveVideo(handoff.item);
        setSourceJobId(handoff.item.id);
        setViewMode('editor');
        toast.success(`Opened ${handoff.originStage} asset in the timeline editor`);
    }, [pendingStageHandoff?.editor, consumeStageHandoff, setViewMode, toast]);

    // Keyboard Shortcut for Mode Toggle
    useGlobalShortcut({
        id: 'video-mode-toggle',
        key: 'e',
        meta: true,
        ignoreInput: true,
        priority: 'normal',
        handler: (e) => {
            e.preventDefault();
            setViewMode(viewMode === 'director' ? 'editor' : 'director');
            toast.info(`Switched to ${viewMode === 'director' ? 'Editor' : 'Director'} Mode`);
        }
    }, [viewMode, setViewMode, toast]);

    useGlobalShortcut({
        id: 'video-mode-toggle-ctrl',
        key: 'e',
        ctrl: true,
        ignoreInput: true,
        priority: 'normal',
        handler: (e) => {
            e.preventDefault();
            setViewMode(viewMode === 'director' ? 'editor' : 'director');
            toast.info(`Switched to ${viewMode === 'director' ? 'Editor' : 'Director'} Mode`);
        }
    }, [viewMode, setViewMode, toast]);

    // Optimize screen real-estate based on mode
    useEffect(() => {
        if (viewMode === 'editor' && isRightPanelOpen) {
            toggleRightPanel(); // Close right panel in editor mode to prevent squishing
        } else if (viewMode === 'director' && !isRightPanelOpen) {
            toggleRightPanel(); // Re-open in director mode for VEO controls
        }
    }, [viewMode, isRightPanelOpen, toggleRightPanel]);

    // Set initial active video
    useEffect(() => {
        if (selectedItem?.type === 'video') {
            setActiveVideo(selectedItem);
        } else if (generatedHistory.length > 0 && !activeVideo) {
            // Find most recent video, strictly prioritizing durable https URLs over ephemeral blobs
            // to prevent console transport errors when initializing with dead blobs from past sessions.
            const validRecent = generatedHistory.find(
                h => h.type === 'video' &&
                    (!currentProjectId || projectBucketMatches(h.projectId, currentProjectId)) &&
                    !h.url.startsWith('blob:')
            );

            if (validRecent) setActiveVideo(validRecent);
        }
    }, [selectedItem, generatedHistory, activeVideo, currentProjectId]);

    // A canvas handoff sets inputs before this workspace mounts. Restoring
    // the previous clip's metadata must not discard those incoming frames.
    const preserveIncomingFrames = useRef(Boolean(videoInputs.firstFrame || videoInputs.lastFrame));
    const restoredAnchorVideoId = useRef<string | null>(null);

    useEffect(() => {
        if (!activeVideo || activeVideo.type !== 'video') return;
        if (restoredAnchorVideoId.current === activeVideo.id) return;
        restoredAnchorVideoId.current = activeVideo.id;
        if (preserveIncomingFrames.current) {
            preserveIncomingFrames.current = false;
            return;
        }

        if (!activeVideo.meta) {
            setVideoInputs({ firstFrame: null, lastFrame: null });
            return;
        }

        let cancelled = false;
        let restorationFinished = false;

        const restoreAnchors = async () => {
            try {
                const parsedMeta = JSON.parse(activeVideo.meta) as Record<string, unknown>;
                const anchorUris = extractVideoAnchorUris(parsedMeta);

                if (!anchorUris.firstFrameUri && !anchorUris.lastFrameUri) {
                    setVideoInputs({ firstFrame: null, lastFrame: null });
                    return;
                }

                const buildFrameItem = async (uri: string, slot: 'firstFrame' | 'lastFrame'): Promise<HistoryItem> => {
                    const resolvedUrl = await resolveStorageUrl(uri);

                    return {
                        id: `${activeVideo.id}-${slot}-frame`,
                        type: 'image',
                        url: resolvedUrl,
                        storageUri: uri,
                        prompt: `${slot === 'firstFrame' ? 'Start' : 'End'} frame from: ${activeVideo.prompt || 'video'}`,
                        timestamp: activeVideo.timestamp,
                        projectId: activeVideo.projectId,
                        orgId: activeVideo.orgId,
                        origin: activeVideo.origin || 'generated',
                        parentId: activeVideo.id,
                    };
                };

                const [firstFrame, lastFrame] = await Promise.all([
                    anchorUris.firstFrameUri ? buildFrameItem(anchorUris.firstFrameUri, 'firstFrame') : Promise.resolve(null),
                    anchorUris.lastFrameUri ? buildFrameItem(anchorUris.lastFrameUri, 'lastFrame') : Promise.resolve(null),
                ]);

                if (!cancelled) {
                    setVideoInputs({
                        firstFrame,
                        lastFrame,
                    });
                }
            } catch (error) {
                logger.debug('[VideoWorkflow] No stored keyframe anchors to restore', error);
            } finally {
                restorationFinished = true;
            }
        };

        void restoreAnchors();

        return () => {
            cancelled = true;
            if (!restorationFinished && restoredAnchorVideoId.current === activeVideo.id) {
                restoredAnchorVideoId.current = null;
            }
        };
    }, [activeVideo, setVideoInputs]);

    // Job Listener
    useEffect(() => {
        if (!jobId) return;

        const unsubscribe = VideoGeneration.subscribeToJob(jobId, (data) => {
            void processJobUpdate(data, jobId, {
                currentProjectId,
                currentOrganizationId,
                localPrompt: localPromptRef.current,
                addToHistory,
                updateHistoryItem,
                setActiveVideo,
                setJobId,
                setJobStatus,
                setJobProgress: (p) => {
                    setTimeout(() => {
                        useVideoEditorStore.getState().setProgress(p);
                        setJobProgress(p);
                    }, 0); // H10 Fix: Avoid state cascade
                },
                toast,
                resetEditorProgress: () => {
                    setTimeout(() => useVideoEditorStore.getState().setProgress(0), 100); // H9 Fix: Delay reset
                },
                getCurrentStatus: () => useVideoEditorStore.getState().status
            });
        });

        return () => { if (unsubscribe) unsubscribe(); };
    }, [jobId, addToHistory, updateHistoryItem, toast, setJobId, setJobStatus, currentOrganizationId, currentProjectId, setActiveVideo, setJobProgress]);

    const handleGenerate = async (promptOverride?: string) => {
        setJobStatus('queued');
        const isTemporalInpaint = !!(videoInputs.isTemporalInpaint && videoInputs.maskFrame && activeVideo?.type === 'video');
        const isInterpolation = !isTemporalInpaint && !!(videoInputs.firstFrame && videoInputs.lastFrame);
        toast.info(
            isTemporalInpaint
                ? 'Queuing temporal inpaint...'
                : isInterpolation
                    ? 'Queuing interpolation...'
                    : 'Queuing scene generation...'
        );

        // ⚡ Bolt Optimization: Use prompt passed from child component (which has local state)
        // to avoid using stale state due to debounce, falling back to localPrompt.
        const promptToUse = promptOverride || localPrompt;

        // 🔍 Prompt Diagnostics — trace exactly which prompt is being sent
        logger.info('[VideoGeneration] Prompt selection:', {
            promptOverride: promptOverride ? `"${promptOverride.substring(0, 80)}..."` : '(none)',
            localPrompt: localPrompt ? `"${localPrompt.substring(0, 80)}..."` : '(empty)',
            globalPrompt: useStore.getState().prompt ? `"${useStore.getState().prompt.substring(0, 80)}..."` : '(empty)',
            selected: `"${promptToUse.substring(0, 80)}..."`,
        });

        try {
            // Update global prompt before generating
            setLocalPrompt(promptToUse);
            setCreativePrompt(promptToUse);
            if (promptOverride) setLocalPrompt(promptToUse); // Ensure local state matches

            // Synthesize prompt with Whisk references (SUBJECT, SCENE, STYLE, MOTION)
            let finalPrompt = WhiskService.synthesizeVideoPrompt(promptToUse, whiskState);

            if (isTemporalInpaint) {
                finalPrompt = `[TEMPORAL INPAINT MODE]: ${finalPrompt}. Preserve the video structure and replace the masked region only.`;
            }

            // 🧠 Thinking Mode: Incorporate advanced reasoning into the prompt for now
            // until a native 'thinking' parameter is supported for Veo models.
            if (studioControls.thinkingLevel !== 'none') {
                finalPrompt = `[Think CINEMATIC PHYSICS & CONTINUITY]: ${finalPrompt}`;
            }

            // 🔇 Audio Suppression: When generateAudio is disabled, append audio-muting
            // instructions. Veo 3.1 has no API-level audio toggle — this is a prompt-level
            // workaround recommended by the Google Autonomous community.
            let audioNegativePrompt = studioControls.negativePrompt;
            if (!studioControls.generateAudio) {
                const audioSuppression = '(no background music), (no dialogue), (no sound effects), (no audio), (silent video), (muted)';
                audioNegativePrompt = audioNegativePrompt
                    ? `${audioNegativePrompt}, ${audioSuppression}`
                    : audioSuppression;
                // Also add a soft directive to the main prompt
                finalPrompt = `${finalPrompt}. Generate this as a completely silent video with no audio track.`;
                logger.info('[VideoGeneration] 🔇 Audio suppression enabled — negative prompt augmented');
            }

            let results: { id: string; url: string; prompt: string; }[] = [];

            // Validate aspect ratio against the schema; fall back to '16:9' only for truly unsupported values.
            const validatedAR = VideoAspectRatioSchema.safeParse(studioControls.aspectRatio);
            const effectiveAspectRatio = validatedAR.success ? validatedAR.data : '16:9';

            // Combine character references and active Whisk references (max 3 items)
            // Upload Whisk source media to storage and convert to gs:// URIs
            const { auth } = await import('@/services/firebase');
            const { CreativeStorageService } = await import('@/services/creative/CreativeStorageService');
            const userId = auth.currentUser?.uid;

            const whiskMediaUris = userId
                ? (await Promise.all(
                      (await WhiskService.getSourceMedia(whiskState) || []).map(async w => {
                          try {
                              const dataUrl = `data:${w.mimeType};base64,${w.data}`;
                              return await CreativeStorageService.uploadReferenceMedia(userId, dataUrl, 'image', { scope: 'objects' });
                          } catch {
                              return undefined;
                          }
                      })
                  )).filter((uri): uri is string => !!uri)
                : [];

            const combinedReferenceImages = [
                ...(characterReferences || []).map(ref => ({
                    image: { uri: ref.image.url },
                    referenceType: 'asset' as const
                })),
                ...whiskMediaUris.map(uri => ({
                    image: { uri },
                    referenceType: 'asset' as const
                }))
            ].slice(0, 3);

            const sourceVideoUri = isTemporalInpaint ? (activeVideo?.storageUri || activeVideo?.url) : undefined;
            const maskFrameUri = isTemporalInpaint ? (videoInputs.maskFrame?.storageUri || videoInputs.maskFrame?.url) : undefined;
            const frameRange = isTemporalInpaint && videoInputs.maskRange
                ? videoInputs.maskRange
                : undefined;

            if (isTemporalInpaint && (!sourceVideoUri || !maskFrameUri)) {
                throw new Error('Temporal inpaint requires a selected video source and a captured mask frame.');
            }

            // Validate frame range for temporal inpaint: endFrame must be > startFrame (non-zero duration)
            if (isTemporalInpaint && frameRange && frameRange.endFrame <= frameRange.startFrame) {
                throw new Error(`Invalid temporal inpaint frame range: endFrame (${frameRange.endFrame}) must be > startFrame (${frameRange.startFrame}). Set Anchor and End frames at different times.`);
            }

            // Check for long-form Video (Daisy Chain or duration > 8s)
            if (!isTemporalInpaint && (studioControls.duration > 8 || videoInputs.isDaisyChain)) {
                const parsedLongFormSeed = studioControls.seed ? Number(studioControls.seed) : undefined;
                results = await VideoGeneration.generateLongFormVideo({
                    prompt: finalPrompt,
                    totalDuration: Math.max(studioControls.duration, 8), // Ensure at least 1 block
                    aspectRatio: effectiveAspectRatio,
                    resolution: studioControls.resolution,
                    negativePrompt: audioNegativePrompt,
                    // ISSUE-1360: NaN must never reach the gateway as null.
                    seed: Number.isSafeInteger(parsedLongFormSeed) ? parsedLongFormSeed : undefined,
                    firstFrame: videoInputs.firstFrame?.url,
                    // Audio suppression handled via prompt augmentation above
                    inputAudio: useVideoEditorStore.getState().inputAudio || undefined,
                    thinkingLevel: studioControls.thinkingLevel,
                    model: studioControls.model,
                    personGeneration: studioControls.personGeneration,
                    referenceImages: combinedReferenceImages,
                    onProgress: (current: number, total: number) => {
                        // Optional: Could wire this up to a local progress update if store supports it
                        logger.info(`Segment ${current}/${total}`);
                    }
                });
            } else {
                const directorFps = studioControls.fps || 24;
                const directorDuration = studioControls.duration || 6;
                // ISSUE-1360: parseInt("abc") is NaN, which JSON-serializes to
                // null and can reach the gateway as directorSettings.seed=null.
                // Only a safe integer is ever forwarded; anything else is
                // omitted (schema optional). frame URIs that are not strings
                // are omitted rather than sent as null.
                const parsedDirectorSeed = studioControls.seed ? Number(studioControls.seed) : undefined;
                const safeDirectorSeed = Number.isSafeInteger(parsedDirectorSeed) ? parsedDirectorSeed : undefined;
                const safeFirstFrameUri = videoInputs.firstFrame?.url || undefined;
                const safeLastFrameUri = videoInputs.lastFrame?.url || undefined;
                const safeSeed = studioControls.seed ? Number(studioControls.seed) : undefined;
                const directorSettings = {
                    fps: directorFps,
                    durationSeconds: directorDuration,
                    totalFrames: Math.round(directorFps * directorDuration),
                    aspectRatio: effectiveAspectRatio,
                    resolution: studioControls.resolution,
                    seed: safeDirectorSeed,
                    firstFrameUri: safeFirstFrameUri,
                    lastFrameUri: safeLastFrameUri,
                    cameraMovement: studioControls.cameraMovement,
                    motionStrength: studioControls.motionStrength,
                };

                results = await VideoGeneration.generateVideo({
                    mode: isTemporalInpaint ? 'temporal_inpaint' : undefined,
                    prompt: finalPrompt,
                    resolution: studioControls.resolution,
                    aspectRatio: effectiveAspectRatio,
                    negativePrompt: audioNegativePrompt,
                    seed: Number.isSafeInteger(safeSeed) ? safeSeed : undefined,
                    fps: studioControls.fps,
                    cameraMovement: studioControls.cameraMovement,
                    motionStrength: studioControls.motionStrength,
                    shotList: studioControls.shotList,
                    firstFrame: safeFirstFrameUri,
                    lastFrame: safeLastFrameUri,
                    sourceVideoUri,
                    maskFrameUri,
                    maskTrackUri: maskFrameUri,
                    frameRange,
                    timeOffset: videoInputs.timeOffset,
                    referenceImages: combinedReferenceImages,
                    personGeneration: studioControls.personGeneration,
                    orgId: currentOrganizationId,
                    duration: studioControls.duration,
                    durationSeconds: studioControls.duration,
                    directorSettings,
                    // Audio suppression handled via prompt augmentation above
                    inputAudio: useVideoEditorStore.getState().inputAudio || undefined,
                    thinkingLevel: studioControls.thinkingLevel,
                    model: studioControls.model,
                    useGrounding: studioControls.useGrounding,
                    parentId: sourceJobId || undefined
                });
            }

            if (results && results.length > 0) {
                const firstResult = results[0]!;

                // If the URL is provided immediately, complete it. Otherwise, set jobId to listen for updates.
                if (firstResult.url) {
                    for (const res of results) {
                        const filename = `veo_${res.id}.mp4`;
                        const storageUri = resolveStorageUri(res.url);
                        const playableUrl = await resolveStorageUrl(res.url);

                        if (window.electronAPI?.video?.saveAsset) {
                            (window.electronAPI.video.saveAsset(playableUrl, filename) as Promise<string>)
                                .then((path: string) => {
                                    logger.debug('Video saved locally to:', path);
                                    updateHistoryItem(res.id, { localPath: path });
                                })
                                .catch((err: unknown) => logger.error('Failed to save to local folder:', err));
                        }

                        const newAsset = {
                            id: res.id,
                            url: playableUrl,
                            storageUri: storageUri || undefined,
                            localPath: '', // Will be updated async
                            prompt: res.prompt,
                            type: 'video' as const,
                            timestamp: Date.now(),
                            projectId: currentProjectId
                        };
                        addToHistory(newAsset);
                        setActiveVideo(newAsset);
                    }
                    setJobStatus('completed');
                    toast.success('Scene generated!');
                } else {
                    // Start listening for the background job
                    setJobId(firstResult!.id);
                    setJobStatus('processing');
                    useStore.getState().addJob({
                        id: firstResult!.id,
                        title: `Rendering scene…`,
                        progress: 0,
                        status: 'running',
                        type: 'video_render'
                    });
                }
            }
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : 'Unknown error';
            logger.error("[VideoGeneration] handleGenerate() failed:", {
                errorMessage: message,
                errorType: error?.constructor?.name || 'unknown',
                errorStack: error instanceof Error ? error.stack?.substring(0, 500) : undefined,
            });

            // Classify error for user-friendly messaging
            let userMessage = message;
            if (message.includes('safety filter') || message.includes('content policy') || message.includes('CONTENT_FILTERED')) {
                userMessage = `Safety filter: ${message}`;
            } else if (message.includes('timed out') || message.includes('TIMEOUT')) {
                userMessage = 'Video generation timed out. The API may be under heavy load — please try again.';
            } else if (message.includes('quota') || message.includes('Quota exceeded')) {
                userMessage = message; // Already user-friendly
            } else if (message.includes('circuit breaker') || message.includes('OPEN')) {
                userMessage = 'Service temporarily unavailable due to repeated errors. Please wait a moment and try again.';
            } else if (message.includes('400') || message.includes('INVALID_ARGUMENT')) {
                userMessage = `Invalid request: ${message}. Please check your settings and try again.`;
            } else if (message.includes('does not support temporal inpaint')) {
                // ISSUE-869: temporal inpaint is gated by a server feature flag with no
                // client-side mirror, so the UI can't know in advance it's disabled.
                userMessage = 'Temporal inpaint is not enabled on this server yet. Try Interpolation (first/last frame) or standard scene generation instead.';
            } else {
                userMessage = `Generation failed: ${message}`;
            }

            toast.error(userMessage);
            setJobStatus('failed');
        }
    };

    const handleCancelJob = useCallback(async () => {
        if (!jobId) return;
        try {
            const cancelVideoJob = httpsCallable(functions, 'cancelVideoJob');
            await cancelVideoJob({ jobId });
            setJobStatus('cancelled');
            setJobProgress(0);
            setJobId(null);
            toast.info('Video generation cancelled.');
        } catch (error: unknown) {
            logger.warn('[VideoWorkflow] Failed to cancel video job', error);
            toast.error(error instanceof Error ? error.message : 'Failed to cancel video generation.');
        }
    }, [jobId, setJobId, setJobProgress, setJobStatus, toast]);

    const estimatedCost = VideoGeneration.estimateVideoCost(studioControls.duration || 6, studioControls.model);

    const openSessionProxy = useCallback(async (session: import('@indii/shared').VideoSession) => {
        const proxy = session.proxyManifest?.proxy;
        if (!proxy) {
            toast.error('This session does not have a completed proxy manifest.');
            return;
        }
        const storageUri = `gs://${proxy.bucket}/${proxy.path}`;
        const url = await resolveStorageUrl(storageUri);
        const active = useStore.getState();
        const projectOrganizationId = active.projects?.find(project => project.id === active.currentProjectId)?.orgId;
        const sessionOrganizationId = projectOrganizationId || active.currentOrganizationId || 'org-default';
        if (active.user?.uid !== session.ownerUid || active.currentProjectId !== session.projectId
            || sessionOrganizationId !== session.organizationId) throw new Error('Open this recording from its own account and project.');
        const item: HistoryItem = {
            id: session.sessionId,
            url,
            storageUri,
            localPath: '',
            prompt: 'Long recording edit proxy',
            type: 'video',
            timestamp: Date.now(),
            projectId: session.projectId,
            orgId: session.organizationId,
            meta: JSON.stringify({ proxyManifest: session.proxyManifest }),
        };
        addToHistory(item);
        setActiveVideo(item);
        setViewMode('editor');
    }, [addToHistory, setActiveVideo, setViewMode, toast]);

    return (
        <div
            className="flex-1 flex min-h-0 min-w-0 overflow-hidden h-full bg-background relative"
            data-testid="video-workflow-workspace"
            data-workspace-mode={workspaceMode}
        >
            {/* Main Stage (Director View) */}
            <div
                id="director-panel"
                role="tabpanel"
                aria-label="Director Mode"
                className={`flex-1 flex flex-col relative transition-all duration-500 ${viewMode === 'director' ? 'opacity-100 z-10' : 'opacity-0 z-0 hidden'}`}
                onDragOver={(event) => {
                    event.preventDefault();
                    event.dataTransfer.dropEffect = 'copy';
                }}
                onDrop={(event) => { void handleCreativeAssetDrop(event); }}
                data-testid="veo-asset-drop-zone"
            >



                {/* Central Preview Stage (Memoized) */}
                <div
                    className={`flex-1 min-h-0 overflow-hidden relative ${
                        workspaceMode === 'wide'
                            ? 'px-6 pb-56'
                            : workspaceMode === 'standard'
                                ? 'px-5 pb-52'
                                : 'px-3 pb-44'
                    }`}
                    data-testid="video-primary-stage"
                >
                            <VideoStage
                                jobStatus={jobStatus}
                                jobProgress={jobProgress}
                                activeVideo={activeVideo}
                                firstFrame={videoInputs.firstFrame}
                                lastFrame={videoInputs.lastFrame}
                                maskRange={videoInputs.maskRange}
                                setVideoInputs={setVideoInputs}
                                onCancelJob={jobStatus === 'queued' || jobStatus === 'processing' || jobStatus === 'stitching' ? handleCancelJob : undefined}
                            />
                            {/* Send Output Actions */}
                            {activeVideo && activeVideo.type === 'video' && (
                                <div className={`absolute flex gap-2 z-20 ${
                                    workspaceMode === 'focused' ? 'bottom-48 right-3' : 'bottom-60 right-6'
                                }`}>
                                    <button
                                        onClick={() => {
                                            sendToStage('omni', {
                                                item: activeVideo,
                                                role: 'source-video',
                                                originStage: 'veo',
                                                timestamp: Date.now()
                                            });
                                            toast.info('Sent to Omni for remixing!');
                                        }}
                                        className="bg-white hover:bg-gray-200 text-black p-3 rounded-full shadow-2xl hover:scale-105 transition-all flex items-center justify-center border border-purple-400/30"
                                        title="Send to Omni for remixing"
                                    >
                                        <Send size={16} />
                                    </button>
                                    <button
                                        onClick={() => {
                                            sendToStage('editor', {
                                                item: activeVideo,
                                                role: 'source-video',
                                                originStage: 'veo',
                                                timestamp: Date.now()
                                            });
                                        }}
                                        className="bg-white hover:bg-gray-200 text-black px-3 py-2 rounded-full shadow-2xl hover:scale-105 transition-all flex items-center gap-1.5 border border-emerald-400/30 text-xs font-semibold"
                                        title="Open this video in the timeline editor"
                                        aria-label="Open Veo video in timeline editor"
                                        data-testid="open-in-timeline-btn"
                                    >
                                        <Scissors size={14} />
                                        <span className="hidden sm:inline">Timeline Editor</span>
                                    </button>
                                </div>
                            )}
                </div>

                {/* Video Production Mode Switcher — persistent labeled segmented pill */}
                <VideoModeSwitcher viewMode={viewMode} setViewMode={setViewMode} />

                {/* Session Ingestion (keep in top-left, separate from mode pill) */}
                <div className="absolute left-4 top-3 z-40" data-testid="video-mode-actions">
                    <SessionIngestionPanel
                        organizationId={currentOrganizationId}
                        projectId={currentProjectId}
                        onOpenProxy={openSessionProxy}
                    />
                </div>

                {/* Technical Settings Panel (Collapsible, Bottom-Right) */}
                <VideoTechnicalSettings
                    focused={workspaceMode === 'focused'}
                    studioControls={studioControls}
                    setStudioControls={setStudioControls}
                    activeVideoMeta={activeVideo?.meta}
                />

                {/* Dailies Strip (Bottom Overlay) */}
                <DailiesStrip
                    items={videoHistory}
                    selectedId={activeVideo?.id || null}
                    onSelect={setActiveVideo}
                    onDragStart={handleDragStart}
                />

                {/* Bottom Prompt Input Bar */}
                <div className={`flex-none border-t border-white/10 bg-background/80 backdrop-blur-xl shrink-0 z-30 ${
                    workspaceMode === 'focused' ? 'p-2' : 'p-4'
                }`}>
                    <div className={`flex items-center justify-center max-w-4xl mx-auto w-full ${
                        workspaceMode === 'focused' ? 'gap-2' : 'gap-4'
                    }`}>
                        <div className="flex-1 flex flex-col gap-2 relative">
                            {useVideoEditorStore.getState().inputAudio && (
                                <div className="absolute -top-8 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1 bg-green-500/90 backdrop-blur-md rounded-full border border-green-400/50 shadow-lg shadow-green-500/20 animate-in fade-in zoom-in duration-300">
                                    <Music className="w-3 h-3 text-white animate-pulse" />
                                    <span className="text-[10px] font-bold text-white uppercase tracking-tighter">Custom Audio Attached</span>
                                    <button
                                        onClick={() => useVideoEditorStore.getState().setInputAudio(null)}
                                        className="ml-1 hover:text-red-200 transition-colors"
                                    >
                                        <Trash2 className="w-3 h-3" />
                                    </button>
                                </div>
                            )}
                            <IntelligencePromptInput
                                mode="video"
                                prompt={localPrompt}
                                onChange={(val) => {
                                    setLocalPrompt(val);
                                    setCreativePrompt(val);
                                }}
                                onGenerate={() => handleGenerate()}
                                disabled={jobStatus === 'queued' || jobStatus === 'processing'}
                                showBuilder={isPromptBuilderOpen}
                            >
                                <button
                                    onClick={togglePromptBuilder}
                                    data-testid="toggle-prompt-builder"
                                    className="p-1.5 hover:bg-white/10 rounded-lg text-gray-400 hover:text-white transition-colors"
                                    title={isPromptBuilderOpen ? 'Hide Prompt Builder' : 'Show Prompt Builder'}
                                    aria-expanded={isPromptBuilderOpen}
                                >
                                    {isPromptBuilderOpen ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                                </button>
                                <span className="text-[10px] text-muted-foreground uppercase font-mono px-2 border-r border-white/5">
                                    {studioControls?.model?.toUpperCase() || 'PRO'} (${estimatedCost.toFixed(2)})
                                </span>
                                <button
                                    onClick={() => handleGenerate()}
                                    data-testid="video-generate-btn"
                                    disabled={jobStatus === 'queued' || jobStatus === 'processing' || !localPrompt.trim()}
                                    className="bg-foreground text-background p-1.5 rounded-lg hover:bg-white/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                                >
                                    {(jobStatus === 'queued' || jobStatus === 'processing') ? (
                                        <>
                                            <div className="w-4 h-4 animate-spin border-2 border-background border-t-transparent rounded-full" />
                                            <span className="sr-only">Generating...</span>
                                        </>
                                    ) : (
                                        <>
                                            <div data-testid="icon-Send" className="w-4 h-4" />
                                            <span className="sr-only">Generate</span>
                                        </>
                                    )}
                                </button>
                            </IntelligencePromptInput>
                        </div>
                    </div>
                </div>
            </div>

            {/* Editor Container (Full Screen Overlay) */}
            {viewMode === 'editor' && (
                <div
                    id="editor-panel"
                    role="tabpanel"
                    aria-label="Editor Mode"
                    className="absolute inset-0 z-50 bg-background"
                >
                    <ErrorBoundary fallback={<div className="p-6 text-red-500">Editor Error</div>}>
                        <React.Suspense fallback={<div className="flex items-center justify-center h-full text-yellow-500">Loading Cutting Room...</div>}>
                            <div className="h-full flex flex-col">
                                {/* Editor Header Removed - using Global Navbar */}
                                <div className="flex-1 relative overflow-hidden">
                                    <VideoEditor initialVideo={activeVideo || undefined} />
                                </div>
                            </div>
                        </React.Suspense>
                    </ErrorBoundary>
                </div>
            )}
            {/* Storyboard Sync Container */}
            {viewMode === 'storyboard' && <StoryboardSyncView onBack={() => setViewMode('director')} />}
            {/* 3D Blender Video Studio */}
            {viewMode === '3d' && (
                <BlenderStudioView
                    onBack={() => setViewMode('director')}
                    inputAudio={inputAudio}
                    storyboardProject={storyboardProject}
                    userProfile={userProfile}
                    ownerUid={blenderOwnerUid}
                    projectId={currentProjectId}
                    organizationId={currentOrganizationId}
                    onSaved={(item) => {
                        setActiveVideo(item);
                        toast.success('3D video saved to your project.');
                    }}
                />
            )}
        </div>
    );
}
