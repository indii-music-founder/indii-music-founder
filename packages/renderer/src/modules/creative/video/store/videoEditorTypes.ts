import type { MembershipTier } from '@/services/MembershipService';
import type { ExtendedVideoProject, SceneSegment } from '@/services/video/SceneExtensionService';
import type { StoryboardProject, StoryboardSlot } from '@/modules/creative/video/schemas/storyboard';
import type { ScreenwriterStoryboardHandoff } from '@/types/handoff';
/**
 * MIG-001: The canonical project model lives in @indii/shared (`IndiiVideoProject`).
 * The names below are renderer-facing compatibility aliases — indii owns the model,
 * engines adapt to it. Do NOT add engine-specific fields here; extend the shared type.
 */
import type {
    IndiiVideoClip,
    IndiiVideoProject,
    IndiiVideoTrack,
    IndiiTrackType,
} from '@indii/shared';

export type ClipType = IndiiVideoClip['type'];

export type TimelineTool = 'select' | 'razor' | 'ripple' | 'slip';

/** Immutable audio identity sent to the render backend; preview URLs are not authority. */
/** Canonical render-master reference is owned by @indii/shared. */
export type CanonicalMasterRenderReference = NonNullable<IndiiVideoClip['canonicalMaster']>;

export type VideoClip = IndiiVideoClip;

export type VideoTrack = IndiiVideoTrack;

export type TrackType = IndiiTrackType;

export type VideoProject = IndiiVideoProject;

/** The video editor store: project, playback, selection, history and every action. */
export interface VideoEditorState {
    project: VideoProject;
    currentTime: number;
    isPlaying: boolean;
    selectedClipId: string | null;
    activeTool: TimelineTool;

    // Actions
    setProject: (project: VideoProject) => void;
    setActiveTool: (tool: TimelineTool) => void;
    updateProjectSettings: (settings: Partial<VideoProject>) => void;
    setCurrentTime: (time: number) => void;
    setIsPlaying: (isPlaying: boolean) => void;
    setSelectedClipId: (id: string | null) => void;

    // Undo/redo history (in-memory; capped)
    past: VideoProject[];
    future: VideoProject[];
    undo: () => void;
    redo: () => void;

    // Loop-region playback
    loopRegion: { a: number; b: number } | null;
    setLoopIn: () => void;
    setLoopOut: () => void;
    clearLoop: () => void;

    addTrack: (type: VideoTrack['type']) => void;
    removeTrack: (id: string) => void;
    toggleMuteTrack: (trackId: string) => void;
    toggleSoloTrack: (trackId: string) => void;
    toggleHideTrack: (trackId: string) => void;
    toggleLockTrack: (trackId: string) => void;
    reorderTracks: (startIndex: number, endIndex: number) => void;
    moveTrack: (trackId: string, targetIndex: number) => void;

    addClip: (clip: Omit<VideoClip, 'id'>) => void;
    /** Imports a media URL (video/image/audio) as a new clip onto an appropriate track. */
    importMediaUrlAsClip: (mediaUrl: string, mediaType: 'video' | 'image' | 'audio', title?: string) => void;
    updateClip: (id: string, updates: Partial<VideoClip>) => void;
    /** Update clip during active drag/trim without pushing to past undo history. */
    updateClipTransient: (id: string, updates: Partial<VideoClip>) => void;
    /** Commit final drag/trim state and record a single undo snapshot from pre-drag state. */
    commitTransientClipUpdate: (id: string, updates?: Partial<VideoClip>) => void;
    /** Abort active drag/trim and restore pre-drag project state without recording history. */
    abortTransientClipUpdate: () => void;
    removeClip: (id: string) => void;
    /** Delete + close the gap: later clips on the same track slide left. */
    rippleDeleteClip: (id: string) => void;
    /** Ripple trim: adjusts in/out point and slides downstream clips on the same track. */
    rippleTrimClip: (clipId: string, edge: 'resize-left' | 'resize-right', deltaFrames: number) => void;
    /** Update ripple trim during active drag without pushing to past undo history. */
    updateRippleTransient: (clipId: string, edge: 'resize-left' | 'resize-right', deltaFrames: number) => void;
    /** Commit any multi-clip transient update (such as ripple trim) to undo history. */
    commitTransientUpdate: () => void;
    /** Slip tool: adjust media source window (sourceInUs/sourceOutUs) while keeping timeline position/duration constant. */
    slipClip: (clipId: string, deltaFrames: number) => void;
    /** Razor: cut a clip at a frame; source trims (µs) shift with the split. */
    splitClip: (id: string, atFrame: number) => void;
    /** Copy a clip right after itself on the same track. */
    duplicateClip: (id: string) => void;
    addKeyframe: (clipId: string, property: string, frame: number, value: number) => void;
    removeKeyframe: (clipId: string, property: string, frame: number) => void;
    updateKeyframe: (clipId: string, property: string, frame: number, updates: Partial<{ value: number, easing: 'linear' | 'easeIn' | 'easeOut' | 'easeInOut' }>) => void;
    moveKeyframe: (clipId: string, property: string, oldFrame: number, newFrame: number) => void;

    // Job Tracking
    jobId: string | null;
    status: 'idle' | 'queued' | 'processing' | 'stitching' | 'completed' | 'failed' | 'cancelled';
    progress: number;
    setJobId: (id: string | null) => void;
    setStatus: (status: 'idle' | 'queued' | 'processing' | 'stitching' | 'completed' | 'failed' | 'cancelled') => void;
    setProgress: (progress: number) => void;

    // Membership
    membershipTier: MembershipTier;
    setMembershipTier: (tier: MembershipTier) => void;
    getMaxDurationFrames: () => number;

    // Scene Extension (60s+ videos)
    extendedProject: ExtendedVideoProject | null;
    setExtendedProject: (project: ExtendedVideoProject | null) => void;
    updateExtendedSegment: (segmentId: string, updates: Partial<SceneSegment>) => void;

    // Veo 3.1 Enhanced Options
    referenceImages: { mimeType: string; data: string }[];
    setReferenceImages: (images: { mimeType: string; data: string }[]) => void;
    addReferenceImage: (image: { mimeType: string; data: string }) => void;
    removeReferenceImage: (index: number) => void;
    generateAudio: boolean;
    setGenerateAudio: (enabled: boolean) => void;
    inputAudio: string | null;
    setInputAudio: (url: string | null) => void;

    // Timeline Zoom (P1)
    timelineZoom: number;
    setTimelineZoom: (zoom: number) => void;

    // View Mode (Director vs Editor vs Storyboard vs 3D Blender)
    viewMode: 'director' | 'editor' | 'storyboard' | '3d';
    setViewMode: (mode: 'director' | 'editor' | 'storyboard' | '3d') => void;

    // Storyboard Timeline
    storyboardProject: StoryboardProject | null;
    setStoryboardProject: (project: StoryboardProject | null) => void;
    updateStoryboardSlot: (slotId: string, updates: Partial<StoryboardSlot>) => void;
    generateStoryboardSlots: (bpm: number, durationSeconds: number) => void;
    receiveStoryboardHandoff: (handoff: ScreenwriterStoryboardHandoff) => void;

    // Popout Viewer State
    isPopoutActive: boolean;
    setIsPopoutActive: (active: boolean) => void;

    /** Rendered artifact (indii pipeline output) backing the preview surfaces. */
    previewArtifactUrl: string | null;
    setPreviewArtifactUrl: (url: string | null) => void;

    // Persistence (ISSUE-1147)
    isLoadingProject: boolean;
    resetProjectForId: (projectId: string) => void;
    loadProjectFromDoc: (project: VideoProject) => void;
    setIsLoadingProject: (loading: boolean) => void;

    // Persistence failure surfaces (ISSUE-1195). A failed load or save used to be
    // a `logger.warn` and nothing else, which is how a user discovers their work
    // is not being saved only after losing it.
    projectLoadError: string | null;
    projectSaveError: string | null;
    setProjectLoadError: (message: string | null) => void;
    setProjectSaveError: (message: string | null) => void;

    // ISSUE-1194: true when the signed-in session can never persist a timeline
    // (guest/anonymous). Firestore's `isAuthenticated()` excludes anonymous, so
    // every write is denied at the rules layer. The editor is still reachable, so
    // the user must be told up front rather than discovering it on reload.
    isEphemeralSession: boolean;
    setIsEphemeralSession: (ephemeral: boolean) => void;
}
