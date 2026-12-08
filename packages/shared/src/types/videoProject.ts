import type { MusicRelationshipType } from '../schemas/musicRelationship.js';

/**
 * IndiiVideoProject — the framework-neutral video project model. (MIG-001, ADR-001)
 *
 * indii.music owns this model. No rendering engine's types may appear here;
 * engines adapt TO this model, never the reverse. Renderer-side names
 * (`VideoProject`, `VideoClip`, …) are compatibility aliases of these types.
 *
 * Timing contract:
 * - Frame fields (`startFrame`, `durationInFrames`, keyframe `frame`) are the
 *   persisted editor timeline representation.
 * - Microseconds (µs) are canonical for source-media trim boundaries. Use the
 *   helpers below instead of hand-multiplying when crossing representations.
 *   (Field names are generic film/timeline vocabulary, deliberately kept so that
 *   persisted documents remain stable across the engine migration.)
 */

export type IndiiClipType = 'video' | 'image' | 'text' | 'audio' | 'effect';

/** Stable, persisted identity for a named cinematic treatment in the editor. */
export type IndiiVideoTreatmentPresetId =
    | 'amber-night-cinematic'
    | 'clean-grid'
    | 'bold-arrival'
    | 'neon-night'
    | 'vinyl-warm'
    | 'cold-blue'
    | 'sunset-punch'
    | 'raw-documentary'
    | 'candy-pop';

/**
 * Cinematic treatment vocabulary (MIG-010). Framework-neutral descriptions of
 * the compositor-level effects users ask for in plain language ("make it feel
 * like an amber night"): scene backgrounds, velocity-matched seams between
 * clips, kinetic text entrances, counters, and audio fade automation.
 * Engines adapt TO this model; no engine's syntax may appear here.
 */

export type IndiiBackgroundKind = 'solid' | 'radial-glow' | 'grid' | 'ghost-text';

export interface IndiiBackground {
    kind: IndiiBackgroundKind;
    /** Canvas color; defaults to a near-black in the compiler. */
    color?: string;
    /** The one accent hue (glow/grid/ghost tint). */
    accent?: string;
    /** Ghost word rendered very large at low opacity (kind: ghost-text). */
    ghostText?: string;
    /** Glow strength, 0.05–0.5 (kind: radial-glow). */
    glowOpacity?: number;
    /** Where the glow sits (kind: radial-glow). */
    glowPosition?: 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right' | 'center';
}

export type IndiiSeamDirection = 'LEFT' | 'RIGHT' | 'UP' | 'DOWN';

/**
 * The transition between adjacent clips. cut-the-curve: the outgoing clip
 * accelerates in `direction` and the incoming clip continues the same vector
 * at matched speed — one continuous camera move across the cut.
 */
export interface IndiiSeam {
    type: 'cut-the-curve';
    direction: IndiiSeamDirection;
}

/** Kinetic arrival styles for a clip. */
export interface IndiiEntrance {
    /** waterfall: word-by-word cascade (text only). inverse-zoom: oversized arrival retracting into place. */
    type: 'waterfall' | 'inverse-zoom';
    /** waterfall only — seconds between word arrivals (default 0.05). */
    staggerSeconds?: number;
}

/** Animates a text clip's leading number from 0 to `to` (seek-safe counter). */
export interface IndiiCountUp {
    to: number;
    prefix?: string;
    suffix?: string;
    durationInFrames?: number;
}

/** Volume automation for an audio-bearing clip (audio clip or video with hasAudio). */
export interface IndiiAudioFade {
    inSeconds?: number;
    outSeconds?: number;
}


/**
 * Timeline effect clips (ISSUE-1840/1845). The clip's own x/y/width/height
 * (canvas fractions) is the effect region for blur, highlight and box; arrows
 * use `arrow`; zoom scales the clip named by `zoom.targetClipId` (or every
 * visual clip under it) toward a focus point for the effect's duration.
 */
export type IndiiEffectKind = 'blur' | 'highlight' | 'box' | 'arrow' | 'zoom';

export interface IndiiEffect {
    kind: IndiiEffectKind;
    /** blur: radius in px (1–60). */
    blurPx?: number;
    /** highlight: darkness of everything outside the region, 0.1–0.9. */
    dimOpacity?: number;
    /** box/arrow stroke and highlight ring color. */
    color?: string;
    /** box/arrow stroke width in px. */
    strokeWidth?: number;
    /** arrow endpoints as canvas fractions. */
    arrow?: { fromX: number; fromY: number; toX: number; toY: number };
    /** zoom: level 1.1–4 toward focus (canvas fractions). */
    zoom?: { level: number; focusX: number; focusY: number; targetClipId?: string; easeSeconds?: number };
}

/** Per-clip color adjustment, each -1..1 (0 = unchanged). */
export interface IndiiColorAdjust {
    brightness?: number;
    contrast?: number;
    saturation?: number;
}

/** One transcribed word in SOURCE time (survives trims and splits). */
export interface IndiiTranscriptWord {
    text: string;
    startUs: number;
    endUs: number;
}

export interface IndiiClipTranscript {
    words: IndiiTranscriptWord[];
    /** Model that produced it, e.g. a Gemini model id. */
    model: string;
    /** ISO time it was made. */
    createdAt: string;
    /** Source the words were measured against (must equal the clip's media). */
    sourceUri: string;
    language?: string;
}

/** A spoken word inside a caption clip, frames relative to the caption clip start. */
export interface IndiiCaptionWord {
    text: string;
    startFrame: number;
    endFrame: number;
}

export interface IndiiCaptionStyle {
    /** Color of the word being spoken. */
    accentColor?: string;
    /** Color of words not yet spoken. */
    futureColor?: string;
    /** Box behind the spoken word. */
    highlightColor?: string;
}

/** Voice enhancement (ISSUE-1843). `processedAudioSrc` is the baked result. */
export interface IndiiAudioEnhance {
    mode: 'off' | 'minimal' | 'extended';
    /** 0..1 noise reduction strength. */
    noiseReduction?: number;
    /** Processed audio file used instead of the clip's own audio. */
    processedAudioSrc?: string;
    /** The src the processed audio was made from; stale when it differs from clip.src. */
    processedFromSrc?: string;
}

/** Camera background treatment (ISSUE-1842). `processedSrc` is the baked result. */
export interface IndiiBackgroundEffect {
    mode: 'remove' | 'blur' | 'replace';
    blurPx?: number;
    replaceColor?: string;
    replaceImageSrc?: string;
    processedSrc?: string;
    /** The original media, restored when the effect is turned off. */
    originalSrc: string;
    originalCanonicalSourceUri?: string;
}

/** Recorded pointer samples, source time µs, positions as fractions of the recorded frame. */
export interface IndiiCursorSample {
    tUs: number;
    x: number;
    y: number;
}

export interface IndiiCursorStyle {
    enabled: boolean;
    /** Ring diameter in px at 1080p (scaled to canvas). */
    size?: number;
    color?: string;
}

/** Immutable audio identity sent to render backends; preview URLs are not authority. */
export interface IndiiCanonicalMasterRenderReference {
    contentHash: string;
    /** Immutable Cloud Storage generation profiled by the server worker. Legacy references may lack it. */
    generation?: string;
    masterFingerprint: string;
    storagePath: string;
    volume: number;
    /** Internal indii recording identity; ISRC/platform IDs never belong here. */
    canonicalRecordingEntityId?: string;
    /** Explicit use semantics preserved into the rendered video lineage. */
    musicUse?: Extract<MusicRelationshipType,
        | 'USES_FULL_RECORDING'
        | 'USES_RECORDING_EXCERPT'
        | 'USES_ALTERNATE_MIX'
        | 'USES_LIVE_RECORDING'
        | 'USES_INSTRUMENTAL'
        | 'USES_STEM'
        | 'REFERENCES_RELEASE_ONLY'
    >;
}

export interface IndiiVideoClip {
    id: string;
    type: IndiiClipType;
    src?: string; // URL for video/image/audio
    text?: string; // Content for text
    startFrame: number;
    durationInFrames: number;
    trackId: string;
    name: string;
    // Visual properties
    x?: number;
    y?: number;
    width?: number;
    height?: number;
    scale?: number;
    opacity?: number;
    rotation?: number;
    anchorX?: number; // 0 to 1 (percentage)
    anchorY?: number; // 0 to 1 (percentage)
    borderRadius?: number;
    volume?: number; // 0 to 1
    /** Verified by media probing; controls whether a video gets a separate audio element. */
    hasAudio?: boolean;
    /** Constant playback speed (pitch-preserved) — render-safe, 0.25–4. */
    playbackRate?: number;
    masterFingerprint?: string;
    isrc?: string;
    canonicalMaster?: IndiiCanonicalMasterRenderReference;
    /** Server-owned GCS identity for cloud renders; `src` remains preview-only. */
    canonicalSourceUri?: string;
    // Text specific properties
    textColor?: string;
    fontSize?: number;
    fontWeight?: string;
    textAlign?: 'left' | 'center' | 'right';
    /** Bundle-safe family from the compiler's embedded set (Archivo Black, Space Mono, …). */
    fontFamily?: string;
    /** Em units, e.g. 0.08 — tighter for display sizes. */
    letterSpacing?: number;
    textCase?: 'none' | 'uppercase' | 'lowercase';
    /** Caption/panel treatment behind the text. */
    textBackground?: {
        color: string;
        padding?: number;
        radius?: number;
    };
    /** Drop shadow for legibility over footage. */
    textShadow?: {
        color?: string;
        blur?: number;
        offsetX?: number;
        offsetY?: number;
    };
    filter?: {
        type: 'blur' | 'grayscale' | 'sepia' | 'contrast' | 'brightness';
        intensity: number; // 0-100
    };
    transitionIn?: { type: 'fade' | 'slide' | 'wipe' | 'zoom'; duration: number };
    transitionOut?: { type: 'fade' | 'slide' | 'wipe' | 'zoom'; duration: number };
    /** Cinematic arrival treatment (waterfall words / inverse-zoom retraction). */
    entrance?: IndiiEntrance;
    /** Text-only seek-safe counter (e.g. "4 AGENTS" ticks 0→4). */
    countUp?: IndiiCountUp;
    /** Volume automation for audio-bearing clips. */
    audioFade?: IndiiAudioFade;
    keyframes?: {
        [key: string]: IndiiVideoKeyframe[];
    };
    // ── Borumi-parity editing fields (ISSUE-1837..1847)
    /** Effect clips only. */
    effect?: IndiiEffect;
    colorAdjust?: IndiiColorAdjust;
    /** Word-level transcript of this clip's media, source time. */
    transcript?: IndiiClipTranscript;
    /** Caption clips: words to highlight as they are spoken. */
    captionWords?: IndiiCaptionWord[];
    captionStyle?: IndiiCaptionStyle;
    /** Id of the clip whose speech this caption shows. */
    captionOfClipId?: string;
    audioEnhance?: IndiiAudioEnhance;
    backgroundEffect?: IndiiBackgroundEffect;
    cursorTrack?: IndiiCursorSample[];
    cursorStyle?: IndiiCursorStyle;
    /** Clips recorded together (camera, screen, mic) share this id and are cut together. */
    linkGroupId?: string;
    /** Recorder provenance: which take of which scene. */
    recording?: { sceneId?: string; takeIndex?: number; source: 'camera' | 'screen' | 'microphone' | 'screen-audio' };
    // Session Breakdown & Master Sync fields (ISSUE-1180) — µs is canonical
    sourceInUs?: number;
    sourceOutUs?: number;
    sourceGeneration?: string;
    proxyGeneration?: string;
    syncAlignmentId?: string;
    syncLock?: boolean;
    audioRecipeId?: string;
    approvalReceiptId?: string;
    planId?: string;
}

export type IndiiKeyframeEasing = 'linear' | 'easeIn' | 'easeOut' | 'easeInOut';

export interface IndiiVideoKeyframe {
    frame: number; // Relative to clip start
    value: number;
    easing?: IndiiKeyframeEasing;
}

export type IndiiAnimatableProperty = 'scale' | 'opacity' | 'rotation' | 'x' | 'y' | 'volume';

export type IndiiTrackType = 'video' | 'audio' | 'text' | 'image' | 'effect';

export interface IndiiVideoTrack {
    id: string;
    name: string;
    type: IndiiTrackType;
    isMuted?: boolean;
    isHidden?: boolean;
    isLocked?: boolean;
    isSolo?: boolean;
}

export interface IndiiVideoProject {
    id: string;
    name: string;
    fps: number;
    durationInFrames: number;
    width: number;
    height: number;
    tracks: IndiiVideoTrack[];
    clips: IndiiVideoClip[];
    /** Scene treatment behind all clips. */
    background?: IndiiBackground;
    /** Transition applied at every adjacent-clip boundary. */
    seam?: IndiiSeam;
    /** The named preset most recently applied; persisted so the picker reflects project state. */
    treatmentPresetId?: IndiiVideoTreatmentPresetId;
    /** Every recorded take, kept even when not on the timeline (ISSUE-1837). */
    takes?: IndiiRecordedTake[];
    /** Teleprompter script for the recorder, one scene per paragraph. */
    script?: string;
}

/** One uploaded stream of a take. */
export interface IndiiTakeStream {
    url: string;
    storageUri: string;
    width?: number;
    height?: number;
    hasAudio: boolean;
    cursorTrack?: IndiiCursorSample[];
}

export interface IndiiRecordedTake {
    id: string;
    scene: string;
    takeIndex: number;
    createdAt: string;
    durationSeconds: number;
    screen?: IndiiTakeStream;
    camera?: IndiiTakeStream;
    /** Microphone-only take (no camera, no screen). */
    audio?: IndiiTakeStream;
    /** Clips this take placed on the timeline share this link group. */
    linkGroupId?: string;
}

const US_PER_SECOND = 1_000_000;

/** Frames for a microsecond span at the given project fps (matches compiler rounding). */
export const usToFrames = (us: number, fps: number): number =>
    Math.round((us / US_PER_SECOND) * fps);

/** Microseconds for a frame count at the given project fps. */
export const framesToUs = (frames: number, fps: number): number =>
    Math.round((frames / fps) * US_PER_SECOND);
