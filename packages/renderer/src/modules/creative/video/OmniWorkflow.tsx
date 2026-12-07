import React, { useState, useRef, useEffect, useCallback } from 'react';
import {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    Video, Film, Shield, Sliders, Play,
    Sparkles, RefreshCw, Upload, Image,
    Sparkle, Info, Download
} from 'lucide-react';
import { useStore, type StoreState } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { useToast } from '@/core/context/ToastContext';
import { CostControlService } from '@/services/billing/CostControlService';
import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '@/services/firebase';
import { CreativeStorageService } from '@/services/creative/CreativeStorageService';
import { materializeVideoFrameForHandoff } from '@/services/creative/CreativeMediaHandoffService';
import { creativeAssetPayloadToHistoryItem, readCreativeAssetDrag } from '@/services/creative/CreativeAssetDragService';
import { resolveStorageUri } from '@/services/storage/storageUri';
import { normalizeVideoAspectRatio } from '@/services/video/videoAspectRatio';
import { GenerateOmniRemixSchema } from '@indii/shared';
import { downloadAsset } from '@/utils/download';
// ISSUE-1440: shared single-open disclosure primitive for controller secondaries.
import SectionCard from '@/components/ui/SectionCard';
import { OMNI_TASKS, OmniGatewayResponseSchema, POSE_COORDINATES, callableErrorMessage, resolveStorageUrl, uploadOmniReferences, type OmniResolution, type OmniTask, type ReferenceMedia, type StoryboardFrame } from '@/modules/creative/video/omniWorkflowModel';
import { OmniAddFrameModal } from '@/modules/creative/video/components/OmniAddFrameModal';
import { OmniLyricOverlay } from '@/modules/creative/video/components/OmniLyricOverlay';
import { OmniMotionCard } from '@/modules/creative/video/components/OmniMotionCard';
import { OmniTaskSettings } from '@/modules/creative/video/components/OmniTaskSettings';
import { OmniPoseGuide } from '@/modules/creative/video/components/OmniPoseGuide';
import { OmniStoryboardStrip } from '@/modules/creative/video/components/OmniStoryboardStrip';
import { OmniReferencesCard } from '@/modules/creative/video/components/OmniReferencesCard';

export default function OmniWorkflow() {
    const toast = useToast();
    const fileInputRef = useRef<HTMLInputElement>(null);
    const imageInputRef = useRef<HTMLInputElement>(null);

    // Global Store State Connection
    const {
        studioControls,
        setStudioControls,
        addToHistory,
        currentProjectId,
        pendingStageHandoff,
        consumeStageHandoff,
        sendToStage
    } = useStore(useShallow((state: StoreState) => ({
        studioControls: state.studioControls,
        setStudioControls: state.setStudioControls,
        addToHistory: state.addToHistory,
        currentProjectId: state.currentProjectId,
        pendingStageHandoff: state.pendingStageHandoff,
        consumeStageHandoff: state.consumeStageHandoff,
        sendToStage: state.sendToStage
    })));

    // Local Interactive States
    const [isRemixing, setIsRemixing] = useState(false);
    const [remixPrompt, setRemixPrompt] = useState('Remix performance into an analog film concert scene with dramatic stage lighting');
    // Launch from the only input required by Omni: a text prompt. Users can
    // opt into image/reference/video editing modes when they add that media.
    const [omniTask, setOmniTaskState] = useState<OmniTask>(() => {
        if (studioControls.omniTask) return studioControls.omniTask;
        if (studioControls.omniReferenceVideo) return 'edit';
        return 'text_to_video';
    });

    const setOmniTask = useCallback((task: OmniTask) => {
        setOmniTaskState(task);
        setStudioControls({ omniTask: task });
    }, [setStudioControls]);

    const [omniResolution, setOmniResolution] = useState<OmniResolution>('720p');
    const [cameraDirection, setCameraDirection] = useState('slow dolly in');
    const [lightingDirection, setLightingDirection] = useState('cinematic motivated lighting');
    const [physicalLocation, setPhysicalLocation] = useState('');
    // ISSUE-1440: controller secondaries collapsed behind disclosures — the visible
    // spine is mode + resolution + prompt + Generate.
    const [openControllerSection, setOpenControllerSection] = useState<'camera' | 'references' | 'motion' | null>(null);
    const [sourceVideoLabel, setSourceVideoLabelState] = useState<string | null>(() => {
        if (studioControls.omniSourceVideoLabel) return studioControls.omniSourceVideoLabel;
        if (studioControls.omniReferenceVideo) return 'Selected source video';
        return null;
    });

    const setSourceVideoLabel = useCallback((label: string | null) => {
        setSourceVideoLabelState(label);
        setStudioControls({ omniSourceVideoLabel: label });
    }, [setStudioControls]);

    const [failedSourcePreviewUrl, setFailedSourcePreviewUrl] = useState<string | null>(null);
    const [referenceVideoUri, setReferenceVideoUriState] = useState<string | null>(() => {
        if (studioControls.omniReferenceVideoUri) return studioControls.omniReferenceVideoUri;
        if (studioControls.omniReferenceVideo) {
            return resolveStorageUri(studioControls.omniReferenceVideo) || studioControls.omniReferenceVideo;
        }
        return null;
    });

    const setReferenceVideoUri = useCallback((uri: string | null) => {
        setReferenceVideoUriState(uri);
        setStudioControls({ omniReferenceVideoUri: uri });
    }, [setStudioControls]);

    useEffect(() => {
        if (studioControls.omniTask && studioControls.omniTask !== omniTask) {
            setOmniTaskState(studioControls.omniTask);
        }
    }, [studioControls.omniTask, omniTask]);

    useEffect(() => {
        if (studioControls.omniSourceVideoLabel !== undefined && studioControls.omniSourceVideoLabel !== sourceVideoLabel) {
            setSourceVideoLabelState(studioControls.omniSourceVideoLabel);
        }
    }, [studioControls.omniSourceVideoLabel, sourceVideoLabel]);

    useEffect(() => {
        if (studioControls.omniReferenceVideoUri !== undefined && studioControls.omniReferenceVideoUri !== referenceVideoUri) {
            setReferenceVideoUriState(studioControls.omniReferenceVideoUri);
        }
    }, [studioControls.omniReferenceVideoUri, referenceVideoUri]);
    const [referenceMedia, setReferenceMedia] = useState<ReferenceMedia[]>([]);
    const [referenceVideos, setReferenceVideos] = useState<ReferenceMedia[]>([]);
    const [activeFrameIndex, setActiveFrameIndex] = useState(0);
    const [outputVideoUrl, setOutputVideoUrl] = useState<string | null>(null);
    const [outputStorageUri, setOutputStorageUri] = useState<string | undefined>();
    const [sourceJobId, setSourceJobId] = useState<string | null>(null);
    const [previousInteractionId, setPreviousInteractionId] = useState<string | null>(null);
    const [previousJobId, setPreviousJobId] = useState<string | null>(null);
    const [synthIdApplied, setSynthIdApplied] = useState(false);
    const [routingOutputTo, setRoutingOutputTo] = useState<'veo' | 'editor' | 'image' | null>(null);

    // Storyboard frame modal/creator state
    const [isAddingFrame, setIsAddingFrame] = useState(false);
    const [newFrameTimestamp, setNewFrameTimestamp] = useState<number>(3);
    const [newFramePrompt, setNewFramePrompt] = useState<string>('');
    const [newFrameImage, setNewFrameImage] = useState<File | null>(null);

    // Flow Storyboard frames (dynamic state)
    const [storyboard, setStoryboard] = useState<StoryboardFrame[]>([]);

    // Consume cross-stage handoff if asset sent from Veo or Image stage
    useEffect(() => {
        const handoff = pendingStageHandoff?.omni;
        if (handoff) {
            if (handoff.role === 'source-video' && handoff.item.type === 'video') {
                // Set both preview URL and gs:// URI for backend.
                const label = handoff.item.prompt || 'Selected source video';
                const uri = handoff.item.storageUri || resolveStorageUri(handoff.item.url) || '';
                setSourceVideoLabel(label);
                setReferenceMedia([]);
                setReferenceVideoUri(uri);
                setSourceJobId(handoff.item.id);
                setPreviousInteractionId(null);
                setPreviousJobId(null);
                setOmniTask('edit');
                setStudioControls({
                    omniReferenceVideo: handoff.item.url,
                    omniTask: 'edit',
                    omniReferenceVideoUri: uri,
                    omniSourceVideoLabel: label,
                });
                toast.success(`Loaded performance from ${handoff.originStage} stage — ready to remix!`);
            } else if ((handoff.role === 'first-frame' || handoff.role === 'reference-image') && handoff.item.type === 'image') {
                const referenceUri = handoff.item.storageUri || resolveStorageUri(handoff.item.url);
                if (referenceUri) {
                    setReferenceMedia(prev => {
                        const next = prev.filter(entry => entry.uri !== referenceUri);
                        const entry = {
                            uri: referenceUri,
                            label: handoff.item.prompt || `${handoff.originStage} reference`,
                        };
                        return handoff.role === 'first-frame'
                            ? [entry, ...next].slice(0, 8)
                            : [...next, entry].slice(-8);
                    });
                    if (handoff.role === 'first-frame') {
                        setSourceVideoLabel(null);
                        setReferenceVideoUri(null);
                        setPreviousInteractionId(null);
                        setPreviousJobId(null);
                        setStudioControls({
                            omniReferenceVideo: null,
                            omniTask: 'image_to_video',
                            omniReferenceVideoUri: null,
                            omniSourceVideoLabel: null,
                        });
                        setOmniTask('image_to_video');
                        toast.info(`Using image from ${handoff.originStage} as Omni's starting frame.`);
                    } else {
                        if (!referenceVideoUri) setOmniTask('reference_to_video');
                        toast.info(`Using image from ${handoff.originStage} as visual reference.`);
                    }
                } else {
                    toast.info('Reference images are unavailable for this asset.');
                }
            } else if (handoff.role === 'reference-audio' && handoff.item.type === 'music') {
                toast.info('Add the uploaded audio on the editor timeline. Final export replaces generated video audio with your mixer master.');
            }
            // Consume the handoff (clear pending)
            consumeStageHandoff('omni');
        }
    }, [pendingStageHandoff?.omni, consumeStageHandoff, referenceVideoUri, setOmniTask, setReferenceVideoUri, setSourceVideoLabel, setStudioControls, toast]);

    const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (file) {
            try {
                const userId = auth.currentUser?.uid;
                if (!userId) throw new Error('User must be authenticated to upload reference video.');
                setSourceVideoLabel(file.name);
                setReferenceMedia([]);
                const previewUrl = URL.createObjectURL(file);
                const uploadedUri = await CreativeStorageService.uploadReferenceMedia(userId, file, 'video');
                setReferenceVideoUri(uploadedUri);
                setSourceJobId(null);
                setPreviousInteractionId(null);
                setPreviousJobId(null);
                setOmniTask('edit');
                setStudioControls({
                    omniReferenceVideo: previewUrl,
                    omniTask: 'edit',
                    omniReferenceVideoUri: uploadedUri,
                    omniSourceVideoLabel: file.name,
                });
                toast.success(`Loaded reference performance: ${file.name}`);
            } catch (error) {
                setSourceVideoLabel(null);
                setReferenceVideoUri(null);
                setStudioControls({
                    omniReferenceVideo: null,
                    omniTask: 'text_to_video',
                    omniReferenceVideoUri: null,
                    omniSourceVideoLabel: null,
                });
                toast.error(`Reference upload failed: ${callableErrorMessage(error)}`);
            }
        }
    };

    const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? []).slice(0, Math.max(0, 8 - referenceMedia.length));
        if (files.length === 0) return;
        try {
            const uploaded = await uploadOmniReferences(files, 'image', 'User must be authenticated to upload reference images.');
            setReferenceMedia(prev => [...prev, ...uploaded].slice(0, 8));
            if (omniTask === 'text_to_video' || omniTask === 'edit') setOmniTask('reference_to_video');
            toast.success(`Loaded ${uploaded.length} visual reference${uploaded.length === 1 ? '' : 's'}.`);
        } catch (error) {
            toast.error(`Image upload failed: ${callableErrorMessage(error)}`);
        } finally {
            e.target.value = '';
        }
    };

    const handleReferenceClipUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = Array.from(e.target.files ?? []).slice(0, Math.max(0, 3 - referenceVideos.length));
        if (files.length === 0) return;
        try {
            const uploaded = await uploadOmniReferences(files, 'video', 'Sign in before uploading reference clips.');
            setReferenceVideos(previous => [...previous, ...uploaded].slice(0, 3));
            if (omniTask === 'text_to_video') setOmniTask('reference_to_video');
            toast.success(`Loaded ${uploaded.length} video reference${uploaded.length === 1 ? '' : 's'}.`);
        } catch (error) {
            toast.error(`Reference clip upload failed: ${callableErrorMessage(error)}`);
        } finally {
            e.target.value = '';
        }
    };

    const ensureOmniReferenceUri = useCallback(async (
        item: NonNullable<ReturnType<typeof creativeAssetPayloadToHistoryItem>>,
        mediaType: 'image' | 'video',
    ) => {
        const existingUri = item.storageUri || resolveStorageUri(item.url);
        if (existingUri) return existingUri;
        const userId = auth.currentUser?.uid;
        if (!userId) throw new Error('Sign in before importing this external asset.');
        return CreativeStorageService.uploadReferenceMedia(userId, item.url, mediaType, {
            projectId: currentProjectId || item.projectId || undefined,
        });
    }, [currentProjectId]);

    const handleCreativeAssetDrop = useCallback(async (event: React.DragEvent<HTMLDivElement>) => {
        event.preventDefault();
        event.stopPropagation();
        const payload = readCreativeAssetDrag(event.dataTransfer);
        if (!payload) return;
        const item = creativeAssetPayloadToHistoryItem(payload);

        try {
            if (item?.type === 'video') {
                const uri = await ensureOmniReferenceUri(item, 'video');
                const label = payload.asset.name || item.prompt || 'Selected source video';
                setSourceVideoLabel(label);
                setReferenceMedia([]);
                setReferenceVideoUri(uri);
                setSourceJobId(item.id);
                setPreviousInteractionId(null);
                setPreviousJobId(null);
                setOmniTask('edit');
                setStudioControls({
                    omniReferenceVideo: item.url,
                    omniTask: 'edit',
                    omniReferenceVideoUri: uri,
                    omniSourceVideoLabel: label,
                });
                toast.success('Dropped video loaded as the Omni edit source.');
                return;
            }

            if (item?.type === 'image') {
                const uri = await ensureOmniReferenceUri(item, 'image');
                setReferenceMedia(previous => {
                    const withoutDuplicate = previous.filter(reference => reference.uri !== uri);
                    return [...withoutDuplicate, { uri, label: item.prompt || payload.asset.name }].slice(-8);
                });
                if (referenceMedia.length === 0) {
                    setReferenceVideoUri(null);
                    setSourceVideoLabel(null);
                    setPreviousInteractionId(null);
                    setPreviousJobId(null);
                    setStudioControls({
                        omniReferenceVideo: null,
                        omniTask: 'image_to_video',
                        omniReferenceVideoUri: null,
                        omniSourceVideoLabel: null,
                    });
                    setOmniTask('image_to_video');
                    toast.success('Dropped image loaded as Omni’s starting frame.');
                } else {
                    if (!referenceVideoUri) setOmniTask('reference_to_video');
                    toast.success('Dropped image added as an Omni visual reference.');
                }
                return;
            }

            if (item?.type === 'music') {
                toast.info('Add this music on the editor timeline. Omni video audio is discarded in the final mix.');
                return;
            }
            toast.info(`${payload.asset.name} cannot be used in Omni’s current media inputs.`);
        } catch (error) {
            toast.error(`Could not use dropped asset: ${callableErrorMessage(error)}`);
        }
    }, [ensureOmniReferenceUri, referenceMedia.length, referenceVideoUri, setOmniTask, setReferenceVideoUri, setSourceVideoLabel, setStudioControls, toast]);

    const handleStartRemix = async () => {
        const canContinueInteraction = !!previousInteractionId && !!previousJobId;
        if ((omniTask === 'edit' || omniTask === 'extend') && !canContinueInteraction && !referenceVideoUri) {
            toast.error(`${omniTask === 'extend' ? 'Extension' : 'Edit'} mode needs an uploaded source video or a completed Omni result.`);
            return;
        }
        if (omniTask === 'image_to_video' && referenceMedia.length === 0) {
            toast.error('Image-to-video needs at least one image.');
            return;
        }
        if (omniTask === 'reference_to_video' && referenceMedia.length === 0 && referenceVideos.length === 0) {
            toast.error('Reference-to-video needs at least one reference image or video clip.');
            return;
        }
        if (!remixPrompt.trim()) {
            toast.error('Describe the video you want to create.');
            return;
        }

        const { aspectRatio, coercedFrom } = normalizeVideoAspectRatio(studioControls.aspectRatio);
        if (coercedFrom && coercedFrom !== aspectRatio) {
            toast.info(`Omni supports only 16:9 and 9:16, so ${coercedFrom} was mapped to ${aspectRatio}.`);
        }

        setIsRemixing(true);
        setOutputVideoUrl(null);
        setOutputStorageUri(undefined);
        setSynthIdApplied(false);
        toast.info(canContinueInteraction && omniTask === 'edit'
            ? 'Continuing the stored Omni edit…'
            : canContinueInteraction && omniTask === 'extend'
                ? 'Extending the stored Omni video by 10 seconds…'
                : 'Generating with Gemini Omni Flash…');

        try {
            const durationSeconds = omniTask === 'extend' ? 10 : Math.min(10, Math.max(3, studioControls.duration || 8));
            const directedPrompt = [
                remixPrompt.trim(),
                cameraDirection.trim() ? `Camera: ${cameraDirection.trim()}.` : '',
                lightingDirection.trim() ? `Lighting: ${lightingDirection.trim()}.` : '',
                physicalLocation.trim() ? `Physical location: ${physicalLocation.trim()}.` : '',
            ].filter(Boolean).join('\n');
            const ratePerSecond = omniResolution === '360p' ? 0.034 : omniResolution === '1080p' ? 0.15 : omniResolution === '4k' ? 0.30 : 0.10;
            const estimatedCost = Math.round(durationSeconds * ratePerSecond * 100) / 100;
            const usePreviousInteraction = omniTask === 'edit' && canContinueInteraction;
            const usePreviousExtension = omniTask === 'extend' && canContinueInteraction;
            const firstFrameUri = omniTask === 'image_to_video' ? referenceMedia[0]?.uri : undefined;
            const lastFrameUri = omniTask === 'image_to_video' ? referenceMedia[1]?.uri : undefined;
            const referenceUris = omniTask === 'image_to_video'
                ? referenceMedia.slice(2).map(entry => entry.uri)
                : referenceMedia.map(entry => entry.uri);
            const basePayload = {
                prompt: directedPrompt,
                task: omniTask,
                ...((omniTask === 'edit' || omniTask === 'extend') && !usePreviousInteraction && !usePreviousExtension && referenceVideoUri ? { referenceVideoUri } : {}),
                ...(firstFrameUri ? { firstFrameUri } : {}),
                ...(lastFrameUri ? { lastFrameUri } : {}),
                referenceUris,
                referenceVideoUris: referenceVideos.map(entry => entry.uri),
                ...((usePreviousInteraction || usePreviousExtension) && previousInteractionId && previousJobId
                    ? { previousInteractionId, previousJobId }
                    : {}),
                storyboard: storyboard.map(frame => ({
                    timestamp: Math.min(durationSeconds, Math.max(0, frame.timestamp)),
                    prompt: frame.prompt,
                    ...(frame.referenceUri ? { referenceUri: frame.referenceUri } : {}),
                })),
                aspectRatio,
                resolution: omniResolution,
                durationSeconds,
                posePreservation: studioControls.posePreservation,
                beatPulse: studioControls.beatPulse,
                characterXRay: studioControls.characterXRay,
                activePosePreset: studioControls.activePosePreset,
                ...(studioControls.lyricsText ? { lyricsText: studioControls.lyricsText } : {}),
                typographyStyle: studioControls.typographyStyle,
                visualizerColor: studioControls.visualizerColor,
                ...(sourceJobId ? { parentId: sourceJobId } : {}),
            };
            const basePayloadValidation = GenerateOmniRemixSchema.safeParse(basePayload);
            if (!basePayloadValidation.success) {
                const errorMsg = basePayloadValidation.error.issues.map(issue => issue.message).join(', ');
                throw new Error(`Invalid Omni gateway payload: ${errorMsg}`);
            }

            const costCheck = await CostControlService.checkAndReserve({
                operationType: 'video',
                estimatedCost,
                userId: auth.currentUser?.uid || '',
                metadata: {
                    durationSeconds,
                    model: 'gemini-omni-1.1-flash',
                    task: omniTask,
                    aspectRatio,
                    referenceCount: referenceMedia.length,
                },
            });
            if (!costCheck.allowed || !costCheck.operationId) {
                throw new Error(`Omni remix blocked: ${costCheck.reason || 'Cost reservation failed.'}`);
            }

            const generateOmniRemixV3 = httpsCallable(functions, 'generateOmniRemixV3');
            const payload = {
                ...basePayloadValidation.data,
                costEstimate: estimatedCost,
                costReservationId: costCheck.operationId,
            };
            const response = await generateOmniRemixV3(payload);
            const parsedResponse = OmniGatewayResponseSchema.safeParse(response.data);
            if (!parsedResponse.success) {
                throw new Error('The Omni gateway returned an invalid response. The generated job was not added to local history.');
            }
            const data = parsedResponse.data;
            const videoUrl = await resolveStorageUrl(data.resultUri);
            const storageUri = resolveStorageUri(data.resultUri) || (data.resultUri.startsWith('gs://') ? data.resultUri : undefined);
            setOutputVideoUrl(videoUrl);
            setOutputStorageUri(storageUri);
            setPreviousInteractionId(data.interactionId);
            setPreviousJobId(data.jobId);
            setSynthIdApplied(data.synthIdApplied);
            setOmniTask('edit');

            const remixId = `omni_remix_${Date.now()}`;
            addToHistory({
                id: remixId,
                type: 'video',
                url: videoUrl,
                storageUri,
                prompt: `Omni ${data.task}: ${directedPrompt}`,
                timestamp: Date.now(),
                projectId: currentProjectId || '',
                origin: 'generated',
                parentId: sourceJobId || undefined,
                meta: JSON.stringify({
                    jobId: data.jobId,
                    interactionId: data.interactionId,
                    task: data.task,
                    aspectRatio,
                    durationSeconds,
                    posePreservation: studioControls.posePreservation,
                    beatPulse: studioControls.beatPulse,
                    characterXRay: studioControls.characterXRay,
                    synthIdApplied: data.synthIdApplied,
                    activePosePreset: studioControls.activePosePreset,
                    lyricsText: studioControls.lyricsText || undefined,
                    typographyStyle: studioControls.typographyStyle,
                    visualizerColor: studioControls.visualizerColor,
                    cameraDirection,
                    lightingDirection,
                    physicalLocation: physicalLocation || undefined,
                    firstFrameUri,
                    referenceUris,
                    storyboard: payload.storyboard,
                    parentId: sourceJobId || undefined,
                })
            });

            toast.success('Omni video completed with automatic SynthID. You can refine it with another edit.');
        } catch (error) {
            const message = callableErrorMessage(error);
            if (message.includes('not configured for API use yet')) {
                toast.error(`API UNAVAILABLE: ${message}`);
            } else {
                toast.error(`Omni remix failed: ${message}`);
            }
        } finally {
            setIsRemixing(false);
        }
    };

    const handleDownload = async () => {
        if (!outputVideoUrl) return;
        const saved = await downloadAsset(outputVideoUrl, `omni_remix_${Date.now()}.mp4`);
        if (saved) toast.success('Video download started.');
        else toast.error('Video download failed. Please try again.');
    };

    const buildOutputItem = () => {
        if (!outputVideoUrl) return null;
        return {
            id: previousJobId || `omni_remix_${Date.now()}`,
            url: outputVideoUrl,
            storageUri: outputStorageUri,
            type: 'video' as const,
            prompt: remixPrompt,
            timestamp: Date.now(),
            projectId: currentProjectId || '',
            origin: 'generated' as const,
            parentId: sourceJobId || undefined,
        };
    };

    const handleSendOutputToVeo = () => {
        const item = buildOutputItem();
        if (!item || routingOutputTo) return;
        setRoutingOutputTo('veo');
        try {
            sendToStage('veo', {
                item,
                role: 'source-video',
                originStage: 'omni',
                timestamp: Date.now(),
                parentJobId: sourceJobId || undefined,
            });
            toast.success('Sent to Veo; its last frame will become the next shot’s first frame.');
        } finally {
            setRoutingOutputTo(null);
        }
    };

    const handleSendOutputToEditor = () => {
        const item = buildOutputItem();
        if (!item || routingOutputTo) return;
        setRoutingOutputTo('editor');
        try {
            sendToStage('editor', {
                item,
                role: 'source-video',
                originStage: 'omni',
                timestamp: Date.now(),
                parentJobId: sourceJobId || undefined,
            });
        } finally {
            setRoutingOutputTo(null);
        }
    };

    const handleSendOutputFrameToImage = async () => {
        const item = buildOutputItem();
        if (!item || routingOutputTo) return;
        const userId = auth.currentUser?.uid;
        if (!userId) {
            toast.error('Sign in before extracting a frame for Image Studio.');
            return;
        }

        setRoutingOutputTo('image');
        try {
            const frame = await materializeVideoFrameForHandoff(item, 'last', {
                userId,
                projectId: currentProjectId || undefined,
            });
            sendToStage('image', {
                item: frame,
                role: 'image-input',
                originStage: 'omni',
                timestamp: Date.now(),
                parentJobId: sourceJobId || undefined,
            });
            toast.success('Extracted the Omni end frame into Image Studio.');
        } catch (error) {
            toast.error(`Frame handoff failed: ${callableErrorMessage(error)}`);
        } finally {
            setRoutingOutputTo(null);
        }
    };

    // Storyboard Frame Actions
    const handleAddFrame = async () => {
        if (!newFramePrompt.trim()) {
            toast.error("Please specify a scene prompt!");
            return;
        }
        const maxDuration = Math.min(10, Math.max(3, studioControls.duration || 8));
        if (newFrameTimestamp < 0 || newFrameTimestamp > maxDuration) {
            toast.error(`Storyboard timestamps must be between 0 and ${maxDuration} seconds.`);
            return;
        }

        let referenceUri: string | undefined;
        let previewUrl: string | undefined;
        if (newFrameImage) {
            const usedImageCount = referenceMedia.length + storyboard.filter(frame => frame.referenceUri).length;
            if (usedImageCount >= 8) {
                toast.error('Omni accepts at most eight images across frames and references.');
                return;
            }
            const userId = auth.currentUser?.uid;
            if (!userId) {
                toast.error('Sign in before uploading a storyboard concept image.');
                return;
            }
            referenceUri = await CreativeStorageService.uploadReferenceMedia(userId, newFrameImage, 'image');
            previewUrl = URL.createObjectURL(newFrameImage);
        }

        const newFrame: StoryboardFrame = {
            id: `frame_${Date.now()}`,
            timestamp: newFrameTimestamp,
            prompt: newFramePrompt,
            ...(referenceUri ? { referenceUri } : {}),
            ...(previewUrl ? { previewUrl } : {}),
        };

        setStoryboard(prev => [...prev, newFrame].sort((a, b) => a.timestamp - b.timestamp));
        setIsAddingFrame(false);
        setNewFramePrompt('');
        setNewFrameImage(null);
        toast.success("Added new scene frame to storyboard sequence!");
    };

    const handleDeleteFrame = (id: string, e: React.MouseEvent) => {
        e.stopPropagation();
        setStoryboard(prev => prev.filter(f => f.id !== id));
        setActiveFrameIndex(0);
        toast.info("Removed frame from sequence");
    };

    const activePosePreset = POSE_COORDINATES[studioControls.activePosePreset] || POSE_COORDINATES['guitar_solo'] || { joints: [], bones: [] };
    const visualizerColor = studioControls.visualizerColor || '#8B5CF6';
    const pulseIntensity = studioControls.beatPulse || 0.5;
    const hasPreviousInteraction = !!previousInteractionId && !!previousJobId;
    const canGenerate = !!remixPrompt.trim() && !isRemixing && (
        omniTask === 'text_to_video'
        || ((omniTask === 'edit' || omniTask === 'extend') && (hasPreviousInteraction || !!referenceVideoUri))
        || (omniTask === 'image_to_video' && referenceMedia.length > 0)
        || (omniTask === 'reference_to_video' && (referenceMedia.length > 0 || referenceVideos.length > 0))
    );
    const selectedTask = OMNI_TASKS.find(task => task.value === omniTask) ?? OMNI_TASKS[0];

    return (
        <div className="flex-1 flex overflow-hidden h-full bg-[#070709] text-white select-none">
            {/* Left Panel: Stage & Live Preview */}
            <div className="flex-1 flex flex-col p-6 min-w-0 border-r border-white/5 relative">
                <div className="flex items-center justify-between mb-4">
                    <h2 className="text-sm font-bold uppercase tracking-wider text-green-400 flex items-center gap-2">
                        <div className="p-1 bg-green-500/10 rounded-lg">
                            <Video size={14} className="text-green-400" />
                        </div>
                        Omni Stage
                    </h2>
                    {studioControls.omniReferenceVideo && (
                        <button
                            onClick={() => {
                                if (studioControls.omniReferenceVideo?.startsWith('blob:')) {
                                    URL.revokeObjectURL(studioControls.omniReferenceVideo);
                                }
                                setSourceVideoLabel(null);
                                setReferenceVideoUri(null);
                                setSourceJobId(null);
                                setPreviousInteractionId(null);
                                setPreviousJobId(null);
                                setOmniTask('text_to_video');
                                setStudioControls({
                                    omniReferenceVideo: null,
                                    omniTask: 'text_to_video',
                                    omniReferenceVideoUri: null,
                                    omniSourceVideoLabel: null,
                                });
                                setOutputVideoUrl(null);
                                toast.info("Reference video cleared");
                            }}
                            className="text-[10px] text-gray-500 hover:text-red-400 uppercase font-mono tracking-wider font-bold transition-colors"
                        >
                            Reset Source
                        </button>
                    )}
                </div>

                {/* Main Video Arena */}
                <div
                    className="flex-1 flex flex-col items-center justify-center border border-white/10 rounded-2xl bg-white/[0.02] shadow-2xl relative overflow-hidden group"
                    onDragOver={(event) => {
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'copy';
                    }}
                    onDrop={(event) => { void handleCreativeAssetDrop(event); }}
                    data-testid="omni-asset-drop-zone"
                >
                    {/* Synchronized Beat Pulse Glow Rings */}
                    <div 
                        className="absolute inset-0 rounded-2xl pointer-events-none transition-all duration-300"
                        style={{
                            boxShadow: `inset 0 0 ${40 + pulseIntensity * 40}px ${visualizerColor}${isRemixing ? '33' : '15'}`,
                            border: `2.5px solid ${visualizerColor}${isRemixing ? '66' : '22'}`
                        }}
                    />

                    {/* Background glows */}
                    <div className="absolute top-1/4 left-1/4 w-96 h-96 bg-green-600/5 rounded-full blur-[100px] pointer-events-none" />
                    <div className="absolute bottom-1/4 right-1/4 w-96 h-96 bg-blue-600/5 rounded-full blur-[100px] pointer-events-none" />

                    {outputVideoUrl ? (
                        <div className="absolute inset-0 w-full h-full flex flex-col justify-between p-4 z-10 bg-black">
                            <video 
                                src={outputVideoUrl} 
                                className="w-full h-full object-cover rounded-xl"
                                controls
                                muted
                                autoPlay 
                                loop
                            />
                            {/* Gemini automatically applies SynthID to every Omni video. */}
                            {synthIdApplied && (
                                <div className="absolute top-6 right-6 flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-500/10 border border-emerald-500/20 backdrop-blur-md rounded-full shadow-lg pointer-events-none select-none z-30">
                                    <Shield size={10} className="text-emerald-400" />
                                    <span className="text-[9px] font-bold text-emerald-400 font-mono uppercase tracking-widest">SynthID Applied</span>
                                </div>
                            )}

                            {/* Dynamic Kinetic Lyric Typography Preview Layer */}
                            {studioControls.lyricsText && <OmniLyricOverlay text={studioControls.lyricsText} typographyStyle={studioControls.typographyStyle} />}

                            <div className="absolute bottom-6 right-6 flex gap-2 z-20">
                                <button
                                    onClick={handleSendOutputToVeo}
                                    disabled={routingOutputTo !== null}
                                    className="bg-white hover:bg-gray-200 text-black p-3 rounded-full shadow-2xl hover:scale-105 transition-all flex items-center justify-center border border-cyan-400/30"
                                    title="Continue from this video's last frame in Video Studio"
                                    aria-label="Continue Omni video in Video Studio"
                                >
                                    <Video size={16} />
                                </button>
                                <button
                                    onClick={handleSendOutputToEditor}
                                    disabled={routingOutputTo !== null}
                                    className="bg-white hover:bg-gray-200 text-black p-3 rounded-full shadow-2xl hover:scale-105 transition-all flex items-center justify-center border border-emerald-400/30"
                                    title="Open this Omni video in the timeline editor"
                                    aria-label="Open Omni video in timeline editor"
                                >
                                    <Film size={16} />
                                </button>
                                <button
                                    onClick={() => { void handleSendOutputFrameToImage(); }}
                                    disabled={routingOutputTo !== null}
                                    className="bg-white hover:bg-gray-200 text-black p-3 rounded-full shadow-2xl hover:scale-105 transition-all flex items-center justify-center border border-fuchsia-400/30"
                                    title="Extract the final frame into Image Studio"
                                    aria-label="Send Omni final frame to Image Studio"
                                >
                                    <Image size={16} />
                                </button>
                                <button
                                    onClick={handleDownload}
                                    className="bg-white hover:bg-gray-200 text-black p-3 rounded-full shadow-2xl hover:scale-105 transition-all flex items-center justify-center border border-green-400/30"
                                    title="Download Video"
                                >
                                    <Download size={16} />
                                </button>
                            </div>
                        </div>
                    ) : studioControls.omniReferenceVideo ? (
                        <div className="absolute inset-0 flex flex-col justify-between p-4 z-10">
                            <video
                                key={studioControls.omniReferenceVideo}
                                src={studioControls.omniReferenceVideo}
                                aria-label="Omni source video preview"
                                className="absolute inset-0 w-full h-full object-contain bg-black"
                                controls
                                muted
                                playsInline
                                preload="metadata"
                                onError={() => setFailedSourcePreviewUrl(studioControls.omniReferenceVideo)}
                                onLoadedMetadata={() => setFailedSourcePreviewUrl(null)}
                            />
                            {failedSourcePreviewUrl === studioControls.omniReferenceVideo && (
                                <div role="alert" className="absolute inset-x-4 top-14 z-20 rounded-lg bg-black/90 border border-red-500/30 p-3 text-sm text-red-200">
                                    Source video preview could not load. Reset the source and select it again.
                                </div>
                            )}
                            {/* Identity badges do not intercept video playback controls. */}
                            <div className="relative z-20 pointer-events-none flex items-center gap-2 self-start px-2.5 py-1.5 bg-black/60 rounded-lg border border-white/10 backdrop-blur-md">
                                <Film size={12} className="text-green-400 animate-pulse" />
                                <span className="text-[10px] font-bold uppercase font-mono tracking-wider">Source Video</span>
                            </div>

                            {/* Dynamic Kinetic Lyric Typography Preview Layer (on base reference) */}
                            {studioControls.lyricsText && <OmniLyricOverlay text={studioControls.lyricsText} typographyStyle={studioControls.typographyStyle} />}
                            
                            {/* User-selected pose guide; this is not a detected source pose. */}
                            {studioControls.characterXRay && (
                                <OmniPoseGuide pose={activePosePreset} color={visualizerColor} presetName={studioControls.activePosePreset} />
                            )}

                            <div className="absolute top-4 right-4 z-20 pointer-events-none max-w-[50%]">
                                <span className="block text-[10px] font-mono text-gray-200 bg-black/70 px-2 py-1 rounded border border-white/10 truncate" title={sourceVideoLabel || 'Selected source video'}>
                                    {sourceVideoLabel || 'Selected source video'}
                                </span>
                            </div>
                        </div>
                    ) : (
                        <div 
                            onClick={() => fileInputRef.current?.click()}
                            className="flex flex-col items-center justify-center p-8 cursor-pointer select-none text-center hover:bg-white/[0.04] transition-all rounded-xl h-full w-full border border-dashed border-white/10 hover:border-green-500/40"
                        >
                            <div className="p-4 rounded-full bg-green-500/10 border border-green-500/20 text-green-400 mb-4 group-hover:scale-115 transition-all shadow-inner shadow-green-500/5">
                                <Upload size={28} />
                            </div>
                            <span className="text-xs font-bold uppercase tracking-widest text-white">
                                {omniTask === 'edit' ? 'Upload a video to edit' : 'Optional video source'}
                            </span>
                            <span className="text-[10px] text-gray-500 mt-1.5 uppercase tracking-wider font-mono">
                                {omniTask === 'edit' ? 'Choose .mp4/.mov, or switch generation mode' : `${selectedTask.label} is ready from the controller`}
                            </span>
                            <input 
                                type="file" 
                                id="omni-video-file-input"
                                ref={fileInputRef}
                                accept="video/*" 
                                onChange={handleVideoUpload} 
                                className="sr-only focus:outline-none focus:ring-2 focus:ring-dept-creative focus:ring-offset-2 focus:ring-offset-[#070709] rounded-md"
                                aria-label="Upload Artist Base Performance Video"
                            />
                        </div>
                    )}
                </div>

                {/* Bottom Storyboard Panel */}
                <OmniStoryboardStrip
                    storyboard={storyboard}
                    activeFrameIndex={activeFrameIndex}
                    setActiveFrameIndex={setActiveFrameIndex}
                    onAddFrame={() => setIsAddingFrame(true)}
                    handleDeleteFrame={handleDeleteFrame}
                />
            </div>

            {/* Right Panel: Omni Controller & Dubbing */}
            <div className="w-80 border-l border-white/5 flex flex-col bg-[#08080a] p-4 shrink-0 overflow-y-auto custom-scrollbar">
                <h3 className="text-xs font-bold uppercase tracking-widest text-green-400 mb-4 flex items-center gap-2">
                    <Sliders size={14} className="text-green-400" />
                    Omni Controller
                </h3>

                <div className="space-y-6 flex-1 flex flex-col">
                    <OmniTaskSettings
                        omniTask={omniTask}
                        setOmniTask={setOmniTask}
                        taskDescription={selectedTask.description}
                        hasPreviousInteraction={hasPreviousInteraction}
                        omniResolution={omniResolution}
                        setOmniResolution={setOmniResolution}
                    />

                    {/* Conversational Remix Box */}
                    <div className="space-y-2">
                        <label className="text-[10px] font-bold text-gray-500 uppercase tracking-widest font-mono flex items-center gap-1.5">
                            <Sparkle size={11} className="text-green-400" />
                            Video prompt and edit directives
                        </label>
                        <textarea
                            value={remixPrompt}
                            onChange={(e) => setRemixPrompt(e.target.value)}
                            className="w-full bg-black/60 text-white text-xs p-3 rounded-xl border border-white/10 outline-none focus:border-green-500/50 focus:ring-1 focus:ring-green-500/10 h-24 resize-none placeholder:text-gray-600 transition-all font-mono leading-relaxed"
                            placeholder="Describe the visual action, camera, lighting, and style…"
                        />
                    </div>

                    {/* ISSUE-1440: directive inputs are secondaries — collapsed by default,
                        since the prompt itself already covers camera/lighting/style. */}
                    <SectionCard
                        title="Camera & lighting directives"
                        icon={<Sparkle size={11} className="text-green-400" />}
                        isOpen={openControllerSection === 'camera'}
                        onToggle={() => setOpenControllerSection(prev => prev === 'camera' ? null : 'camera')}
                    >
                        <div className="grid grid-cols-1 gap-2">
                            <input
                                value={cameraDirection}
                                onChange={(event) => setCameraDirection(event.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-black/60 p-2 text-[10px] text-white outline-none focus:border-green-500/50"
                                aria-label="Camera movement and shot control"
                                placeholder="Camera: slow dolly in, locked medium close-up…"
                            />
                            <input
                                value={lightingDirection}
                                onChange={(event) => setLightingDirection(event.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-black/60 p-2 text-[10px] text-white outline-none focus:border-green-500/50"
                                aria-label="Cinematic lighting control"
                                placeholder="Lighting: neon rim light, soft key…"
                            />
                            <input
                                value={physicalLocation}
                                onChange={(event) => setPhysicalLocation(event.target.value)}
                                className="w-full rounded-lg border border-white/10 bg-black/60 p-2 text-[10px] text-white outline-none focus:border-green-500/50"
                                aria-label="Physical location control"
                                placeholder="Physical location: Detroit rooftop at dusk…"
                            />
                        </div>
                    </SectionCard>

                    {/* ISSUE-1440: X-ray + motion sliders collapsed as advanced secondaries. */}
                    <OmniMotionCard
                        isOpen={openControllerSection === 'motion'}
                        onToggle={() => setOpenControllerSection(prev => prev === 'motion' ? null : 'motion')}
                        studioControls={studioControls}
                        setStudioControls={setStudioControls}
                    />

                    {/* ISSUE-1440: the soundtrack + SynthID info cards compressed to one
                        muted line — facts worth keeping, chrome worth losing. */}
                    <div className="flex items-start gap-2 p-3 rounded-lg bg-white/[0.02] border border-white/5">
                        <Info size={12} className="text-green-400 mt-0.5 shrink-0" />
                        <p className="text-[9px] text-gray-500 leading-relaxed">
                            SynthID watermark is always applied. Generated audio is muted in the export — add your uploaded audio in the timeline mixer; your master is the only soundtrack.
                        </p>
                    </div>

                    {/* ISSUE-1440: image + clip references merged into one section. */}
                    <OmniReferencesCard
                        isSectionOpen={openControllerSection === 'references'}
                        onToggle={() => setOpenControllerSection(prev => prev === 'references' ? null : 'references')}
                        omniTask={omniTask}
                        referenceMedia={referenceMedia}
                        setReferenceMedia={setReferenceMedia}
                        referenceVideos={referenceVideos}
                        setReferenceVideos={setReferenceVideos}
                        imageInputRef={imageInputRef}
                        onImageUpload={handleImageUpload}
                        onReferenceClipUpload={handleReferenceClipUpload}
                    />

                    {/* Remix Synthesis Button */}
                    <button 
                        onClick={handleStartRemix}
                        disabled={!canGenerate}
                        className="w-full mt-6 py-3.5 bg-gradient-to-r from-green-600 to-indigo-600 hover:from-green-500 hover:to-indigo-500 disabled:from-gray-850 disabled:to-gray-850 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl text-xs font-bold uppercase tracking-widest font-mono flex items-center justify-center gap-2 shadow-xl shadow-green-500/10 border border-green-400/20 hover:scale-[1.01] active:scale-[0.99] transition-all shrink-0 text-white"
                    >
                        {isRemixing ? (
                            <>
                                <RefreshCw size={14} className="animate-spin text-green-200" />
                                Generating Omni video…
                            </>
                        ) : (
                            <>
                                <Sparkles size={14} fill="white" className="text-green-200 animate-pulse" />
                                {hasPreviousInteraction && omniTask === 'edit' ? 'Refine Last Omni Video' : 'Generate Omni Video'}
                            </>
                        )}
                    </button>
                </div>
            </div>

            {/* Storyboard Add Frame Modal */}
            <OmniAddFrameModal
                isAddingFrame={isAddingFrame}
                setIsAddingFrame={setIsAddingFrame}
                newFrameTimestamp={newFrameTimestamp}
                setNewFrameTimestamp={setNewFrameTimestamp}
                newFramePrompt={newFramePrompt}
                setNewFramePrompt={setNewFramePrompt}
                setNewFrameImage={setNewFrameImage}
                handleAddFrame={handleAddFrame}
                studioControls={studioControls}
            />
        </div>
    );
}
