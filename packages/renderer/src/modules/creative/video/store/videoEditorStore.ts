import { create } from 'zustand';
import { v4 as uuidv4 } from 'uuid';
import { MembershipService } from '@/services/MembershipService';
import { logger } from '@/utils/logger';
import type { StoryboardProject, StoryboardSlot } from '@/modules/creative/video/schemas/storyboard';
import type { ScreenwriterStoryboardHandoff } from '@/types/handoff';
import type { TimelineTool, TrackType, VideoClip, VideoEditorState, VideoProject, VideoTrack } from '@/modules/creative/video/store/videoEditorTypes';
import { INITIAL_PROJECT, audioGridStoryboard, blankProjectForId, compileScreenwriterStoryboardHandoff } from '@/modules/creative/video/store/videoEditorProject';

export type { CanonicalMasterRenderReference, ClipType, TimelineTool, TrackType, VideoClip, VideoProject, VideoTrack } from '@/modules/creative/video/store/videoEditorTypes';
export { INITIAL_PROJECT, blankProjectForId, compileScreenwriterStoryboardHandoff } from '@/modules/creative/video/store/videoEditorProject';
export { TimelineCompileError, compileApprovalToTimeline } from '@/modules/creative/video/store/timelineCompile';

const isSafeDimension = (value: number) => Number.isInteger(value) && value >= 64 && value <= 8192;
const isSafeFps = (value: number) => Number.isInteger(value) && value >= 1 && value <= 120;
const sanitizeProjectSettings = (candidate: Partial<VideoProject>, _fallback: VideoProject): Partial<VideoProject> => {
    const safe = { ...candidate };
    if (safe.width !== undefined && !isSafeDimension(safe.width)) delete safe.width;
    if (safe.height !== undefined && !isSafeDimension(safe.height)) delete safe.height;
    if (safe.fps !== undefined && !isSafeFps(safe.fps)) delete safe.fps;
    return safe;
};

// Setup BroadcastChannel for sync to popout window
// Exported so hooks can reuse the same singleton instead of creating fire-and-forget channels.
export let syncChannel: BroadcastChannel | null = null;
let _heartbeatExpiryTimer: ReturnType<typeof setTimeout> | null = null;

// Resets (or starts) the 5-second crash-detection window.
// Called on POPOUT_OPENED and every HEARTBEAT — so the popout is declared dead
// exactly 5 s after the last sign of life, regardless of polling interval.
const resetHeartbeatExpiry = () => {
    if (_heartbeatExpiryTimer) clearTimeout(_heartbeatExpiryTimer);
    _heartbeatExpiryTimer = setTimeout(() => {
        useVideoEditorStore.getState().setIsPopoutActive(false);
        _heartbeatExpiryTimer = null;
    }, 5000);
};

if (typeof window !== 'undefined') {
    syncChannel = new BroadcastChannel('indii-video-editor-sync');
    syncChannel.onmessage = (event) => {
        if (event.data?.type === 'POPOUT_OPENED') {
            useVideoEditorStore.getState().setIsPopoutActive(true);
            resetHeartbeatExpiry();
            // Give it the latest state immediately
            syncChannel?.postMessage({
                type: 'SYNC_PROJECT',
                project: useVideoEditorStore.getState().project,
                artifactUrl: useVideoEditorStore.getState().previewArtifactUrl,
            });
        } else if (event.data?.type === 'POPOUT_CLOSED') {
            useVideoEditorStore.getState().setIsPopoutActive(false);
            if (_heartbeatExpiryTimer) {
                clearTimeout(_heartbeatExpiryTimer);
                _heartbeatExpiryTimer = null;
            }
        } else if (event.data?.type === 'HEARTBEAT') {
            resetHeartbeatExpiry();
        }
    };
}

const HISTORY_LIMIT = 50;
/** True while undo/redo is applying a snapshot — that change must not re-record itself. */
let _restoring = false;
/** True while continuous dragging/trimming is occurring — bypasses undo history recording. */
let _transient = false;
/** Project snapshot captured at the start of a continuous drag session. */
let _dragInitialProject: VideoProject | null = null;

export const useVideoEditorStore = create<VideoEditorState>((_set, get) => {
    // Custom set wrapper to broadcast project sync
    const set: typeof _set = (partial, replace) => {
        const before = get();
        const safeSet = _set as unknown as (p: unknown, r?: boolean) => void;
        safeSet(partial, replace);
        let state = get();
        // Every user edit lands in the undo history (capped); a new edit
        // clears the redo stack. Undo/redo applications are exempt.
        if (state.project !== before.project && !_restoring) {
            if (_transient) {
                // In transient drag mode: capture the initial pre-drag project snapshot once.
                if (_dragInitialProject === null) {
                    _dragInitialProject = before.project;
                }
                // Do NOT push to past and do NOT clear future while dragging.
            } else {
                safeSet({
                    past: [...before.past, before.project].slice(-HISTORY_LIMIT),
                    future: [],
                }, false);
                state = get();
            }
        }
        // A rendered artifact represents one exact project snapshot. Any
        // timeline mutation invalidates it so preview can never silently show
        // stale pixels for the newly edited project.
        if (state.project !== before.project && state.previewArtifactUrl !== null) {
            safeSet({ previewArtifactUrl: null }, false);
            state = get();
        }
        // After setting, if project was updated, sync it out.
        // Zustand batches updates but we can grab the latest.
        if (syncChannel && window.location.pathname !== '/video-popout') {
            syncChannel.postMessage({
                type: 'SYNC_PROJECT',
                project: state.project,
                artifactUrl: state.previewArtifactUrl,
            });
        }
    };

    return {
        project: INITIAL_PROJECT,
        currentTime: 0,
        loopRegion: null,
        isPlaying: false,
        selectedClipId: null,
        activeTool: 'select',
        setActiveTool: (tool: TimelineTool) => set({ activeTool: tool }),
        past: [],
        future: [],
        undo: () => {
            const state = get();
            if (state.past.length === 0) return;
            _restoring = true;
            try {
                set({
                    project: state.past[state.past.length - 1],
                    past: state.past.slice(0, -1),
                    future: [...state.future, state.project],
                });
            } finally {
                _restoring = false;
            }
        },
        redo: () => {
            const state = get();
            if (state.future.length === 0) return;
            _restoring = true;
            try {
                set({
                    project: state.future[state.future.length - 1],
                    future: state.future.slice(0, -1),
                    past: [...state.past, state.project].slice(-HISTORY_LIMIT),
                });
            } finally {
                _restoring = false;
            }
        },
        jobId: null,
        status: 'idle',
        progress: 0,
        membershipTier: 'free',
        extendedProject: null,
        referenceImages: [],
        generateAudio: true,
        inputAudio: null,
        setInputAudio: (url) => set({ inputAudio: url }),
        timelineZoom: 1,

        viewMode: 'director',
        setViewMode: (mode) => set({ viewMode: mode }),

        storyboardProject: null,
        setStoryboardProject: (project: StoryboardProject | null) => set({ storyboardProject: project }),
        updateStoryboardSlot: (slotId: string, updates: Partial<StoryboardSlot>) => set((state: VideoEditorState) => {
            if (!state.storyboardProject) return {};
            return {
                storyboardProject: {
                    ...state.storyboardProject,
                    slots: state.storyboardProject.slots.map((s: StoryboardSlot) =>
                        s.id === slotId ? { ...s, ...updates } : s
                    )
                }
            };
        }),
        generateStoryboardSlots: (bpm: number, durationSeconds: number) => set((state: VideoEditorState) => ({
            storyboardProject: audioGridStoryboard(bpm, durationSeconds, state.storyboardProject),
        })),
        receiveStoryboardHandoff: (handoff: ScreenwriterStoryboardHandoff) => set(() => ({
            storyboardProject: compileScreenwriterStoryboardHandoff(handoff),
            viewMode: 'storyboard',
        })),

        isPopoutActive: false,
        previewArtifactUrl: null,
        setPreviewArtifactUrl: (url) => set({ previewArtifactUrl: url }),
        setIsPopoutActive: (active) => set({ isPopoutActive: active }),

        // Persistence (ISSUE-1147)
        isLoadingProject: false,
        setIsLoadingProject: (loading) => set({ isLoadingProject: loading }),
        resetProjectForId: (projectId) => set({ project: blankProjectForId(projectId), selectedClipId: null }),
        loadProjectFromDoc: (project) => set({ project, selectedClipId: null }),

        // Persistence failure surfaces (ISSUE-1195)
        projectLoadError: null,
        projectSaveError: null,
        setProjectLoadError: (message) => set({ projectLoadError: message }),
        setProjectSaveError: (message) => set({ projectSaveError: message }),

        // Guest sessions cannot persist (ISSUE-1194)
        isEphemeralSession: false,
        setIsEphemeralSession: (ephemeral) => set({ isEphemeralSession: ephemeral }),

        setJobId: (id) => set({ jobId: id }),
        setStatus: (status) => set({ status }),
        setProgress: (progress) => set({ progress }),
        setMembershipTier: (tier) => set({ membershipTier: tier }),

        // Scene Extension actions
        setExtendedProject: (project) => set({ extendedProject: project }),
        updateExtendedSegment: (segmentId, updates) => set((state) => {
            if (!state.extendedProject) return {};
            return {
                extendedProject: {
                    ...state.extendedProject,
                    segments: state.extendedProject.segments.map((seg) =>
                        seg.id === segmentId ? { ...seg, ...updates } : seg
                    ),
                },
            };
        }),

        // Reference Images actions (max 3 per Veo 3.1)
        setReferenceImages: (images) => set({ referenceImages: images.slice(0, 3) }),
        addReferenceImage: (image) => set((state) => {
            if (state.referenceImages.length >= 3) {
                logger.warn('[VideoEditor] Max 3 reference images allowed');
                return {};
            }
            return { referenceImages: [...state.referenceImages, image] };
        }),
        removeReferenceImage: (index) => set((state) => ({
            referenceImages: state.referenceImages.filter((_, i) => i !== index),
        })),

        // Audio generation toggle
        setGenerateAudio: (enabled) => set({ generateAudio: enabled }),

        // Timeline zoom (0.25 to 4x)
        setTimelineZoom: (zoom) => set({ timelineZoom: Math.max(0.25, Math.min(4, zoom)) }),

        getMaxDurationFrames: () => {
            const { membershipTier, project } = get();
            return MembershipService.getMaxVideoDurationFrames(membershipTier, project.fps);
        },

        setProject: (project) => {
            _dragInitialProject = null;
            _transient = false;
            set((state) => ({
                project: {
                    ...project,
                    width: isSafeDimension(project.width) ? project.width : state.project.width,
                    height: isSafeDimension(project.height) ? project.height : state.project.height,
                    fps: isSafeFps(project.fps) ? project.fps : state.project.fps,
                }
            }));
        },
        updateProjectSettings: (settings) => set((state) => {
            const newSettings = sanitizeProjectSettings(settings, state.project);

            // Enforce duration limits based on membership tier
            if (newSettings.durationInFrames) {
                const maxDurationFrames = MembershipService.getMaxVideoDurationFrames(
                    state.membershipTier,
                    newSettings.fps || state.project.fps
                );

                if (newSettings.durationInFrames > maxDurationFrames) {
                    newSettings.durationInFrames = maxDurationFrames;
                    const maxSeconds = MembershipService.getMaxVideoDurationSeconds(state.membershipTier);
                    const formattedDuration = MembershipService.formatDuration(maxSeconds);
                    logger.warn(
                        `Project duration limited to ${formattedDuration} (${MembershipService.getTierDisplayName(state.membershipTier)} tier). ` +
                        MembershipService.getUpgradeMessage(state.membershipTier, 'video')
                    );
                }
            }

            return {
                project: { ...state.project, ...newSettings }
            };
        }),
        setCurrentTime: (time) => set((state) => {
            // Loop-region enforcement: while playing, crossing the out-point
            // snaps back to the in-point. Paused scrubbing stays unrestricted.
            const loop = state.loopRegion;
            if (state.isPlaying && loop && time >= loop.b) {
                return { currentTime: loop.a };
            }
            return { currentTime: time };
        }),
        setIsPlaying: (isPlaying) => set({ isPlaying }),
        setSelectedClipId: (id) => set({ selectedClipId: id }),

        setLoopIn: () => set((state) => {
            const a = Math.max(0, state.currentTime);
            const b = state.loopRegion?.b ?? state.project.durationInFrames;
            return { loopRegion: a < b ? { a, b } : { a: 0, b: state.project.durationInFrames } };
        }),
        setLoopOut: () => set((state) => {
            const b = Math.min(state.project.durationInFrames, Math.max(1, state.currentTime));
            const a = state.loopRegion?.a ?? 0;
            return { loopRegion: a < b ? { a, b } : null };
        }),
        clearLoop: () => set({ loopRegion: null }),

        addTrack: (type) => set((state) => {
            const newTrack: VideoTrack = {
                id: uuidv4(),
                name: `${type} Track`,
                type,
                isMuted: false,
                isLocked: false,
                isSolo: false,
            };
            return {
                project: {
                    ...state.project,
                    tracks: [...state.project.tracks, newTrack]
                }
            };
        }),

        removeTrack: (id) => set((state) => {
            // An editor project must always retain an import target. Keeping the
            // final track is safer than creating a zero-track project that later
            // import/drop operations cannot route into.
            if (state.project.tracks.length <= 1) return {};
            const trackExists = state.project.tracks.some(t => t.id === id);
            if (!trackExists) return {};

            const clipsOnTrack = state.project.clips.filter(c => c.trackId === id);
            const shouldClearSelection = state.selectedClipId !== null &&
                clipsOnTrack.some(c => c.id === state.selectedClipId);

            return {
                ...(shouldClearSelection ? { selectedClipId: null } : {}),
                project: {
                    ...state.project,
                    tracks: state.project.tracks.filter(t => t.id !== id),
                    clips: state.project.clips.filter(c => c.trackId !== id)
                }
            };
        }),

        toggleMuteTrack: (trackId) => set((state) => {
            const track = state.project.tracks.find(t => t.id === trackId);
            if (!track) return {};
            return {
                project: {
                    ...state.project,
                    tracks: state.project.tracks.map(t =>
                        t.id === trackId ? { ...t, isMuted: !t.isMuted } : t
                    )
                }
            };
        }),

        toggleSoloTrack: (trackId) => set((state) => {
            const track = state.project.tracks.find(t => t.id === trackId);
            if (!track) return {};
            return {
                project: {
                    ...state.project,
                    tracks: state.project.tracks.map(t =>
                        t.id === trackId ? { ...t, isSolo: !t.isSolo } : t
                    )
                }
            };
        }),

        toggleHideTrack: (trackId) => set((state) => {
            const track = state.project.tracks.find(t => t.id === trackId);
            if (!track) return {};
            return {
                project: {
                    ...state.project,
                    tracks: state.project.tracks.map(t =>
                        t.id === trackId ? { ...t, isHidden: !t.isHidden } : t
                    )
                }
            };
        }),

        toggleLockTrack: (trackId) => set((state) => {
            const track = state.project.tracks.find(t => t.id === trackId);
            if (!track) return {};
            const nextLocked = !track.isLocked;
            // When locking a track, deselect any currently selected clip on that track
            const shouldClearSelection = nextLocked && state.selectedClipId !== null &&
                state.project.clips.some(c => c.id === state.selectedClipId && c.trackId === trackId);

            return {
                ...(shouldClearSelection ? { selectedClipId: null } : {}),
                project: {
                    ...state.project,
                    tracks: state.project.tracks.map(t =>
                        t.id === trackId ? { ...t, isLocked: nextLocked } : t
                    )
                }
            };
        }),

        reorderTracks: (startIndex, endIndex) => set((state) => {
            const tracks = state.project.tracks;
            if (
                !Number.isInteger(startIndex) ||
                !Number.isInteger(endIndex) ||
                startIndex < 0 ||
                startIndex >= tracks.length ||
                endIndex < 0 ||
                endIndex >= tracks.length ||
                startIndex === endIndex
            ) {
                return {};
            }
            const nextTracks = [...tracks];
            const [moved] = nextTracks.splice(startIndex, 1);
            if (!moved) return {};
            nextTracks.splice(endIndex, 0, moved);
            return {
                project: {
                    ...state.project,
                    tracks: nextTracks
                }
            };
        }),

        moveTrack: (trackId, targetIndex) => set((state) => {
            const tracks = state.project.tracks;
            const startIndex = tracks.findIndex(t => t.id === trackId);
            if (
                startIndex === -1 ||
                !Number.isInteger(targetIndex) ||
                targetIndex < 0 ||
                targetIndex >= tracks.length ||
                startIndex === targetIndex
            ) {
                return {};
            }
            const nextTracks = [...tracks];
            const [moved] = nextTracks.splice(startIndex, 1);
            if (!moved) return {};
            nextTracks.splice(targetIndex, 0, moved);
            return {
                project: {
                    ...state.project,
                    tracks: nextTracks
                }
            };
        }),

        addClip: (clipData) => set((state) => {
            const newClip: VideoClip = {
                id: uuidv4(),
                ...clipData
            };
            const requiredDuration = Math.max(
                state.project.durationInFrames,
                newClip.startFrame + newClip.durationInFrames
            );
            return {
                project: {
                    ...state.project,
                    clips: [...state.project.clips, newClip],
                    durationInFrames: requiredDuration
                }
            };
        }),

        importMediaUrlAsClip: (mediaUrl, mediaType, title) => set((state) => {
            const targetTrackType: TrackType = mediaType === 'audio' ? 'audio' : 'video';
            let targetTrack = state.project.tracks.find(t => t.type === targetTrackType);
            const nextTracks = [...state.project.tracks];

            if (!targetTrack) {
                targetTrack = {
                    id: uuidv4(),
                    name: `${mediaType === 'audio' ? 'Audio' : 'Video'} Track`,
                    type: targetTrackType,
                    isMuted: false,
                    isLocked: false,
                    isSolo: false,
                };
                nextTracks.push(targetTrack);
            }

            // Calculate start frame right after the latest clip on that track
            const trackClips = state.project.clips.filter(c => c.trackId === targetTrack!.id);
            const startFrame = trackClips.reduce((max, c) => Math.max(max, c.startFrame + c.durationInFrames), 0);
            const defaultDurationFrames = mediaType === 'image' ? 150 : 240; // 5s for image, 8s for video/audio @ 30fps

            const newClip: VideoClip = {
                id: uuidv4(),
                name: title || `Imported ${mediaType}`,
                type: mediaType,
                src: mediaUrl,
                startFrame,
                durationInFrames: defaultDurationFrames,
                trackId: targetTrack.id,
            };

            const requiredDuration = Math.max(
                state.project.durationInFrames,
                startFrame + defaultDurationFrames
            );

            return {
                project: {
                    ...state.project,
                    tracks: nextTracks,
                    clips: [...state.project.clips, newClip],
                    durationInFrames: requiredDuration,
                },
                selectedClipId: newClip.id,
            };
        }),

        updateClip: (id, updates) => set((state) => {
            const clips = state.project.clips.map(c => c.id === id ? { ...c, ...updates } : c);
            const updated = clips.find(c => c.id === id);
            const requiredDuration = updated
                ? Math.max(state.project.durationInFrames, updated.startFrame + updated.durationInFrames)
                : state.project.durationInFrames;
            return { project: { ...state.project, clips, durationInFrames: requiredDuration } };
        }),

        updateClipTransient: (id, updates) => {
            _transient = true;
            try {
                get().updateClip(id, updates);
            } finally {
                _transient = false;
            }
        },

        commitTransientClipUpdate: (id, updates = {}) => {
            const initial = _dragInitialProject;
            _dragInitialProject = null;

            const before = get();
            const clips = before.project.clips.map(c => c.id === id ? { ...c, ...updates } : c);
            const updated = clips.find(c => c.id === id);
            const requiredDuration = updated
                ? Math.max(before.project.durationInFrames, updated.startFrame + updated.durationInFrames)
                : before.project.durationInFrames;
            const finalProject: VideoProject = {
                ...before.project,
                clips,
                durationInFrames: requiredDuration,
            };

            const baseProject = initial ?? before.project;
            const didChange = finalProject !== baseProject && (
                finalProject.clips.length !== baseProject.clips.length ||
                finalProject.durationInFrames !== baseProject.durationInFrames ||
                finalProject.clips.some((c, idx) => {
                    const b = baseProject.clips[idx];
                    return !b || c.id !== b.id || c.startFrame !== b.startFrame ||
                        c.durationInFrames !== b.durationInFrames ||
                        c.sourceInUs !== b.sourceInUs || c.sourceOutUs !== b.sourceOutUs ||
                        c.trackId !== b.trackId ||
                        // Drag sessions can also carry value edits (properties panel
                        // commits, volume trims, renames). Keyframes compare by
                        // reference: transient drags never rebuild that array, so a
                        // reference difference is always a real user edit.
                        c.name !== b.name || c.volume !== b.volume ||
                        c.opacity !== b.opacity || c.scale !== b.scale ||
                        c.playbackRate !== b.playbackRate || c.keyframes !== b.keyframes;
                })
            );

            if (!didChange) {
                if (finalProject !== before.project) {
                    _restoring = true;
                    try {
                        set({ project: finalProject });
                    } finally {
                        _restoring = false;
                    }
                }
                return;
            }

            _restoring = true;
            try {
                set({
                    project: finalProject,
                    past: [...before.past, baseProject].slice(-HISTORY_LIMIT),
                    future: [],
                    previewArtifactUrl: null,
                });
            } finally {
                _restoring = false;
            }
        },

        abortTransientClipUpdate: () => {
            if (_dragInitialProject !== null) {
                const initial = _dragInitialProject;
                _dragInitialProject = null;
                _restoring = true;
                try {
                    set({ project: initial });
                } finally {
                    _restoring = false;
                }
            }
        },

        removeClip: (id) => set((state) => ({
            project: {
                ...state.project,
                clips: state.project.clips.filter(c => c.id !== id)
            },
            ...(state.selectedClipId === id ? { selectedClipId: null } : {}),
        })),

        rippleDeleteClip: (id) => set((state) => {
            const clip = state.project.clips.find(c => c.id === id);
            if (!clip) return {};
            const gapEnd = clip.startFrame + clip.durationInFrames;
            return {
                project: {
                    ...state.project,
                    clips: state.project.clips
                        .filter(c => c.id !== id)
                        .map(c => (c.trackId === clip.trackId && c.startFrame >= gapEnd
                            ? { ...c, startFrame: c.startFrame - clip.durationInFrames }
                            : c))
                        .sort((a, b) => a.startFrame - b.startFrame),
                },
                ...(state.selectedClipId === id ? { selectedClipId: null } : {}),
            };
        }),

        rippleTrimClip: (clipId, edge, deltaFrames) => set((state) => {
            const clip = state.project.clips.find(c => c.id === clipId);
            if (!clip) return {};
            const fps = state.project.fps || 30;
            const rate = clip.playbackRate ?? 1;
            const usPerFrame = (1_000_000 / fps) * rate;

            if (edge === 'resize-right') {
                const currentDuration = clip.durationInFrames;
                const newDuration = Math.max(1, currentDuration + deltaFrames);
                const effectiveDelta = newDuration - currentDuration;
                if (effectiveDelta === 0) return {};

                let newSourceOutUs = clip.sourceOutUs;
                if (clip.sourceInUs !== undefined && clip.sourceOutUs !== undefined) {
                    newSourceOutUs = Math.max(clip.sourceInUs + 1, clip.sourceInUs + Math.round(newDuration * usPerFrame));
                }

                const oldEnd = clip.startFrame + currentDuration;
                const nextClips = state.project.clips.map((c) => {
                    if (c.id === clipId) {
                        return {
                            ...c,
                            durationInFrames: newDuration,
                            ...(newSourceOutUs !== undefined ? { sourceOutUs: newSourceOutUs } : {}),
                        };
                    }
                    if (c.trackId === clip.trackId && c.startFrame >= oldEnd) {
                        return {
                            ...c,
                            startFrame: Math.max(0, c.startFrame + effectiveDelta),
                        };
                    }
                    return c;
                }).sort((a, b) => a.startFrame - b.startFrame);

                const maxClipEnd = nextClips.reduce((max, c) => Math.max(max, c.startFrame + c.durationInFrames), 0);
                return {
                    project: {
                        ...state.project,
                        clips: nextClips,
                        durationInFrames: Math.max(state.project.durationInFrames, maxClipEnd),
                    },
                };
            } else {
                // edge === 'resize-left'
                const currentDuration = clip.durationInFrames;
                const newDuration = Math.max(1, currentDuration - deltaFrames);
                const effectiveShrink = currentDuration - newDuration;
                if (effectiveShrink === 0) return {};

                let newSourceInUs = clip.sourceInUs;
                if (clip.sourceInUs !== undefined && clip.sourceOutUs !== undefined) {
                    const calculatedSourceIn = clip.sourceInUs + Math.round(effectiveShrink * usPerFrame);
                    newSourceInUs = Math.max(0, Math.min(clip.sourceOutUs - 1, calculatedSourceIn));
                }

                const oldEnd = clip.startFrame + currentDuration;
                const nextClips = state.project.clips.map((c) => {
                    if (c.id === clipId) {
                        return {
                            ...c,
                            durationInFrames: newDuration,
                            ...(newSourceInUs !== undefined ? { sourceInUs: newSourceInUs } : {}),
                        };
                    }
                    if (c.trackId === clip.trackId && c.startFrame >= oldEnd) {
                        return {
                            ...c,
                            startFrame: Math.max(0, c.startFrame - effectiveShrink),
                        };
                    }
                    return c;
                }).sort((a, b) => a.startFrame - b.startFrame);

                const maxClipEnd = nextClips.reduce((max, c) => Math.max(max, c.startFrame + c.durationInFrames), 0);
                return {
                    project: {
                        ...state.project,
                        clips: nextClips,
                        durationInFrames: Math.max(state.project.durationInFrames, maxClipEnd),
                    },
                };
            }
        }),

        updateRippleTransient: (clipId, edge, deltaFrames) => {
            _transient = true;
            try {
                if (_dragInitialProject) {
                    _restoring = true;
                    try {
                        set({ project: _dragInitialProject });
                    } finally {
                        _restoring = false;
                    }
                }
                get().rippleTrimClip(clipId, edge, deltaFrames);
            } finally {
                _transient = false;
            }
        },

        commitTransientUpdate: () => {
            const initial = _dragInitialProject;
            _dragInitialProject = null;
            const current = get().project;
            if (initial && current !== initial) {
                _restoring = true;
                try {
                    set({
                        project: current,
                        past: [...get().past, initial].slice(-HISTORY_LIMIT),
                        future: [],
                        previewArtifactUrl: null,
                    });
                } finally {
                    _restoring = false;
                }
            }
        },

        slipClip: (clipId, deltaFrames) => set((state) => {
            const clip = state.project.clips.find(c => c.id === clipId);
            if (!clip) return {};
            const fps = state.project.fps || 30;
            const rate = clip.playbackRate ?? 1;
            const usPerFrame = (1_000_000 / fps) * rate;
            const deltaUs = Math.round(deltaFrames * usPerFrame);
            if (deltaUs === 0) return {};

            const durationUs = Math.round(clip.durationInFrames * usPerFrame);
            const currentSourceIn = clip.sourceInUs ?? 0;
            const currentSourceOut = clip.sourceOutUs ?? (currentSourceIn + durationUs);
            const windowUs = Math.max(1, currentSourceOut - currentSourceIn);

            const newSourceInUs = Math.max(0, currentSourceIn + deltaUs);
            const newSourceOutUs = newSourceInUs + windowUs;

            return {
                project: {
                    ...state.project,
                    clips: state.project.clips.map(c => c.id === clipId ? {
                        ...c,
                        sourceInUs: newSourceInUs,
                        sourceOutUs: newSourceOutUs,
                    } : c),
                },
            };
        }),

        splitClip: (id, atFrame) => set((state) => {
            const clip = state.project.clips.find(c => c.id === id);
            if (!clip) return {};
            const start = clip.startFrame;
            const end = start + clip.durationInFrames;
            const splitFrame = Math.round(atFrame);
            if (!Number.isFinite(splitFrame) || splitFrame <= start || splitFrame >= end) return {};

            const leftFrames = splitFrame - start;
            const rightFrames = end - splitFrame;
            const left: VideoClip = { ...clip, id: uuidv4(), name: `${clip.name} A`, durationInFrames: leftFrames };
            const right: VideoClip = { ...clip, id: uuidv4(), name: `${clip.name} B`, startFrame: splitFrame, durationInFrames: rightFrames };

            // Partition and offset keyframes for left and right halves
            if (clip.keyframes) {
                const leftKeyframes: NonNullable<VideoClip['keyframes']> = {};
                const rightKeyframes: NonNullable<VideoClip['keyframes']> = {};
                let hasLeft = false;
                let hasRight = false;

                for (const [prop, kfs] of Object.entries(clip.keyframes)) {
                    if (!Array.isArray(kfs)) continue;
                    const leftKfs = kfs
                        .filter(k => k.frame < leftFrames)
                        .map(k => ({ ...k }))
                        .sort((a, b) => a.frame - b.frame);
                    const rightKfs = kfs
                        .filter(k => k.frame >= leftFrames)
                        .map(k => ({ ...k, frame: k.frame - leftFrames }))
                        .sort((a, b) => a.frame - b.frame);

                    if (leftKfs.length > 0) {
                        leftKeyframes[prop] = leftKfs;
                        hasLeft = true;
                    }
                    if (rightKfs.length > 0) {
                        rightKeyframes[prop] = rightKfs;
                        hasRight = true;
                    }
                }

                left.keyframes = hasLeft ? leftKeyframes : undefined;
                right.keyframes = hasRight ? rightKeyframes : undefined;
            }

            // Source-trim-aware: the µs window shifts with the split so the
            // two halves cover the same media region as the original.
            if (clip.type === 'video' || clip.type === 'audio') {
                const rate = clip.playbackRate ?? 1;
                const sourceIn = clip.sourceInUs ?? 0;
                const sourceOut = clip.sourceOutUs ?? sourceIn + Math.round(clip.durationInFrames * rate * 1_000_000 / state.project.fps);
                const boundary = sourceIn + Math.round(leftFrames * rate * 1_000_000 / state.project.fps);
                if (!Number.isFinite(rate) || rate < 0.25 || rate > 4 || boundary >= sourceOut) return {};
                left.sourceInUs = sourceIn; left.sourceOutUs = boundary;
                right.sourceInUs = boundary; right.sourceOutUs = sourceOut;
            }

            const clips = [...state.project.clips.filter(c => c.id !== id), left, right]
                .sort((a, b) => a.startFrame - b.startFrame);
            return {
                project: { ...state.project, clips },
                selectedClipId: right.id,
            };
        }),

        duplicateClip: (id) => set((state) => {
            const clip = state.project.clips.find(c => c.id === id);
            if (!clip) return {};
            const copy: VideoClip = {
                ...clip,
                id: uuidv4(),
                name: `${clip.name} copy`,
                startFrame: clip.startFrame + clip.durationInFrames,
                keyframes: clip.keyframes
                    ? Object.fromEntries(
                        Object.entries(clip.keyframes).map(([prop, kfs]) => [
                            prop,
                            Array.isArray(kfs) ? kfs.map(k => ({ ...k })) : [],
                        ])
                    )
                    : undefined,
            };
            const copyEndFrame = copy.startFrame + copy.durationInFrames;
            const requiredDuration = Math.max(state.project.durationInFrames, copyEndFrame);

            return {
                project: {
                    ...state.project,
                    clips: [...state.project.clips, copy],
                    durationInFrames: requiredDuration,
                },
                selectedClipId: copy.id,
            };
        }),

        addKeyframe: (clipId: string, property: string, frame: number, value: number) => set((state) => {
            const clip = state.project.clips.find(c => c.id === clipId);
            if (!clip) return {};

            const currentKeyframes = clip.keyframes?.[property] || [];
            // Remove existing keyframe at same frame if any
            const filtered = currentKeyframes.filter(k => k.frame !== frame);
            const newKeyframes = [...filtered, { frame, value }].sort((a, b) => a.frame - b.frame);

            return {
                project: {
                    ...state.project,
                    clips: state.project.clips.map(c => c.id === clipId ? {
                        ...c,
                        keyframes: {
                            ...c.keyframes,
                            [property]: newKeyframes
                        }
                    } : c)
                }
            };
        }),

        removeKeyframe: (clipId: string, property: string, frame: number) => set((state) => {
            const clip = state.project.clips.find(c => c.id === clipId);
            if (!clip || !clip.keyframes || !clip.keyframes[property]) return {};

            return {
                project: {
                    ...state.project,
                    clips: state.project.clips.map(c => c.id === clipId ? {
                        ...c,
                        keyframes: {
                            ...c.keyframes,
                            [property]: clip.keyframes![property]!.filter(k => k.frame !== frame)
                        }
                    } : c)
                }
            };
        }),

        updateKeyframe: (clipId: string, property: string, frame: number, updates: Partial<{ value: number, easing: 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }>) => set((state) => {
            const clip = state.project.clips.find(c => c.id === clipId);
            if (!clip || !clip.keyframes || !clip.keyframes[property]) return {};

            return {
                project: {
                    ...state.project,
                    clips: state.project.clips.map(c => c.id === clipId ? {
                        ...c,
                        keyframes: {
                            ...c.keyframes,
                            [property]: clip.keyframes![property]!.map(k => k.frame === frame ? { ...k, ...updates } : k)
                        }
                    } : c)
                }
            };
        }),

        moveKeyframe: (clipId: string, property: string, oldFrame: number, newFrame: number) => set((state) => {
            const clip = state.project.clips.find(c => c.id === clipId);
            if (!clip || !clip.keyframes || !clip.keyframes[property]) return {};

            const keyframes = clip.keyframes[property]!;
            const targetKf = keyframes.find(k => k.frame === oldFrame);
            if (!targetKf) return {};

            // Discrete integer frame clamped to valid clip bounds [0, durationInFrames]
            const targetFrame = Math.max(0, Math.min(Math.round(newFrame), clip.durationInFrames));
            if (targetFrame === oldFrame) return {};

            // Remove old keyframe and any colliding keyframe at the target destination
            const remaining = keyframes.filter(k => k.frame !== oldFrame && k.frame !== targetFrame);
            const updatedKf = { ...targetKf, frame: targetFrame };
            const sorted = [...remaining, updatedKf].sort((a, b) => a.frame - b.frame);

            return {
                project: {
                    ...state.project,
                    clips: state.project.clips.map(c => c.id === clipId ? {
                        ...c,
                        keyframes: {
                            ...c.keyframes,
                            [property]: sorted
                        }
                    } : c)
                }
            };
        }),
    };
});

if (typeof window !== 'undefined' && import.meta.env.DEV) {
    (window as unknown as Record<string, unknown>).useVideoEditorStore = useVideoEditorStore;
}
