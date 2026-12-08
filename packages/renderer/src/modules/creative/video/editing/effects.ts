/**
 * Effect clips, zooms and track helpers (ISSUE-1840, ISSUE-1845), plus
 * transcript word selection → cut ranges (ISSUE-1838).
 */
import type { IndiiEffect, IndiiEffectKind, IndiiTrackType } from '@indii/shared';
import type { VideoClip, VideoProject, VideoTrack } from '@/modules/creative/video/store/videoEditorTypes';
import type { FrameRange } from '@/modules/creative/video/editing/timelineCuts';
import { timelineWords } from '@/modules/creative/video/editing/captions';

export const EFFECT_TRACK_NAME = 'Effects';

export const EFFECT_LABELS: Record<IndiiEffectKind, string> = {
    blur: 'Blur',
    highlight: 'Highlight',
    box: 'Box',
    arrow: 'Arrow',
    zoom: 'Zoom',
};

/** Find a track by type and name, adding it (at the top for overlays) when missing. */
export function ensureTrack(
    project: VideoProject,
    type: IndiiTrackType,
    name: string,
    newId: () => string,
): { project: VideoProject; track: VideoTrack } {
    const existing = project.tracks.find(track => track.type === type && track.name === name)
        ?? project.tracks.find(track => track.type === type);
    if (existing) return { project, track: existing };
    const track: VideoTrack = { id: newId(), name, type };
    return { project: { ...project, tracks: [...project.tracks, track] }, track };
}

const DEFAULTS: Record<IndiiEffectKind, { effect: IndiiEffect; box: Pick<VideoClip, 'x' | 'y' | 'width' | 'height'> }> = {
    blur: { effect: { kind: 'blur', blurPx: 18 }, box: { x: 0.35, y: 0.35, width: 0.3, height: 0.2 } },
    highlight: { effect: { kind: 'highlight', dimOpacity: 0.55, color: '#F5B13D', strokeWidth: 4 }, box: { x: 0.3, y: 0.3, width: 0.4, height: 0.3 } },
    box: { effect: { kind: 'box', color: '#F5B13D', strokeWidth: 6 }, box: { x: 0.35, y: 0.35, width: 0.3, height: 0.25 } },
    arrow: { effect: { kind: 'arrow', color: '#F5B13D', strokeWidth: 8, arrow: { fromX: 0.25, fromY: 0.25, toX: 0.45, toY: 0.45 } }, box: { x: 0, y: 0, width: 1, height: 1 } },
    zoom: { effect: { kind: 'zoom', zoom: { level: 1.8, focusX: 0.5, focusY: 0.5, easeSeconds: 0.45 } }, box: {} },
};

/** A new effect clip at `startFrame`, `durationFrames` long, on the Effects track. */
export function addEffectClip(
    project: VideoProject,
    kind: IndiiEffectKind,
    startFrame: number,
    durationFrames: number,
    newId: () => string,
    overrides: Partial<VideoClip> = {},
): { project: VideoProject; clip: VideoClip } {
    const { project: withTrack, track } = ensureTrack(project, 'effect', EFFECT_TRACK_NAME, newId);
    const base = DEFAULTS[kind];
    const start = Math.max(0, Math.round(startFrame));
    const duration = Math.max(1, Math.round(durationFrames));
    const clip: VideoClip = {
        id: newId(),
        type: 'effect',
        name: EFFECT_LABELS[kind],
        trackId: track.id,
        startFrame: start,
        durationInFrames: duration,
        ...base.box,
        ...overrides,
        effect: { ...base.effect, ...(overrides.effect ?? {}), kind } as IndiiEffect,
    };
    return {
        project: {
            ...withTrack,
            clips: [...withTrack.clips, clip].sort((a, b) => a.startFrame - b.startFrame),
            durationInFrames: Math.max(withTrack.durationInFrames, start + duration),
        },
        clip,
    };
}

/** Visual clip under the playhead that a zoom should target (topmost video/image). */
export function visualClipAt(project: VideoProject, frame: number): VideoClip | undefined {
    const order = new Map(project.tracks.map((track, index) => [track.id, index]));
    return project.clips
        .filter(clip => (clip.type === 'video' || clip.type === 'image')
            && clip.startFrame <= frame && frame < clip.startFrame + clip.durationInFrames)
        .sort((a, b) => (order.get(b.trackId) ?? 0) - (order.get(a.trackId) ?? 0))[0];
}

/** Stable key for one transcript word on the timeline. */
export const wordKey = (clipId: string, wordIndex: number): string => `${clipId}:${wordIndex}`;

/**
 * Clips and frame ranges that remove the chosen transcript words.
 * A run of chosen words is cut from its first word's start to the start of
 * the next kept word on the same clip (or the run's last word end), so the
 * pause after deleted words goes with them.
 */
export function transcriptSelectionToCuts(project: VideoProject, keys: string[]): { clipIds: string[]; ranges: FrameRange[] } {
    const chosen = new Set(keys);
    const words = timelineWords(project);
    const ranges: FrameRange[] = [];
    const clipIds = new Set<string>();
    let i = 0;
    while (i < words.length) {
        const word = words[i]!;
        if (!chosen.has(wordKey(word.clipId, word.wordIndex))) { i += 1; continue; }
        const runStart = i;
        while (i < words.length && words[i]!.clipId === word.clipId && chosen.has(wordKey(words[i]!.clipId, words[i]!.wordIndex))) i += 1;
        const first = words[runStart]!;
        const last = words[i - 1]!;
        const next = words[i];
        ranges.push({ start: first.start, end: next && next.clipId === first.clipId ? next.start : last.end });
        clipIds.add(first.clipId);
    }
    return { clipIds: [...clipIds], ranges };
}
