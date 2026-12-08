/**
 * Cut ranges out of clips and close the gaps (ISSUE-1838 transcript edits,
 * ISSUE-1839 silence removal, ISSUE-1846 agent cuts).
 *
 * Ranges are absolute timeline frames, end exclusive. Each cut clip becomes
 * the kept pieces, laid end to end from where it started; source trims (µs),
 * keyframes and playback rate stay faithful to the media. Later clips on the
 * same track slide left by what was removed. Clips recorded together share a
 * `linkGroupId` and are cut together, so camera, screen and mic stay in sync.
 * Captions made from a cut clip are dropped; callers rebuild them.
 */
import type { VideoClip, VideoProject } from '@/modules/creative/video/store/videoEditorTypes';

export interface FrameRange {
    /** First removed frame (absolute timeline frame). */
    start: number;
    /** First kept frame after the cut. */
    end: number;
}

export interface CutResult {
    project: VideoProject;
    /** Frames removed from the longest cut track. */
    removedFrames: number;
    /** Ids of clips that were cut. */
    cutClipIds: string[];
    /** Source clip ids whose captions were dropped and should be rebuilt. */
    captionsDroppedFor: string[];
}

const US_PER_SECOND = 1_000_000;

/** Clamp to [lo, hi), round to frames, sort and merge overlaps; drop empties. */
export function normalizeRanges(ranges: FrameRange[], lo: number, hi: number): FrameRange[] {
    const clamped = ranges
        .map(range => ({
            start: Math.max(lo, Math.round(Math.min(range.start, range.end))),
            end: Math.min(hi, Math.round(Math.max(range.start, range.end))),
        }))
        .filter(range => Number.isFinite(range.start) && Number.isFinite(range.end) && range.end > range.start)
        .sort((a, b) => a.start - b.start);
    const merged: FrameRange[] = [];
    for (const range of clamped) {
        const last = merged[merged.length - 1];
        if (last && range.start <= last.end) last.end = Math.max(last.end, range.end);
        else merged.push({ ...range });
    }
    return merged;
}

/** The clips a cut must touch: the named clips plus everything linked to them. */
export function expandLinkedClips(project: VideoProject, clipIds: string[]): VideoClip[] {
    const named = project.clips.filter(clip => clipIds.includes(clip.id));
    const groups = new Set(named.map(clip => clip.linkGroupId).filter((id): id is string => Boolean(id)));
    return project.clips.filter(clip =>
        clipIds.includes(clip.id) || (clip.linkGroupId !== undefined && groups.has(clip.linkGroupId)));
}

const sourceWindow = (clip: VideoClip): { inUs: number; rate: number } => ({
    inUs: clip.sourceInUs ?? 0,
    rate: Math.min(4, Math.max(0.25, clip.playbackRate ?? 1)),
});

/** Source time (µs) at an absolute timeline frame inside a clip. */
export function sourceUsAtFrame(clip: VideoClip, frame: number, fps: number): number {
    const { inUs, rate } = sourceWindow(clip);
    return inUs + Math.round(((frame - clip.startFrame) * rate * US_PER_SECOND) / fps);
}

/** Absolute timeline frame where a source time (µs) plays, or null when trimmed away. */
export function frameAtSourceUs(clip: VideoClip, sourceUs: number, fps: number): number | null {
    const { inUs, rate } = sourceWindow(clip);
    const outUs = clip.sourceOutUs ?? inUs + Math.round((clip.durationInFrames * rate * US_PER_SECOND) / fps);
    if (sourceUs < inUs || sourceUs > outUs) return null;
    return clip.startFrame + ((sourceUs - inUs) * fps) / (rate * US_PER_SECOND);
}

const splitKeyframes = (
    clip: VideoClip,
    keepStart: number,
    keepEnd: number,
): VideoClip['keyframes'] => {
    if (!clip.keyframes) return undefined;
    const out: NonNullable<VideoClip['keyframes']> = {};
    let any = false;
    for (const [property, frames] of Object.entries(clip.keyframes)) {
        const kept = frames
            .filter(key => {
                const absolute = clip.startFrame + key.frame;
                return absolute >= keepStart && absolute < keepEnd;
            })
            .map(key => ({ ...key, frame: clip.startFrame + key.frame - keepStart }));
        if (kept.length > 0) { out[property] = kept; any = true; }
    }
    return any ? out : undefined;
};

/**
 * Remove `ranges` from the named clips (and their linked clips) and close the gaps.
 * Pure: returns a new project. `newId` supplies ids for the second and later pieces.
 */
export function cutTimelineRanges(
    project: VideoProject,
    clipIds: string[],
    ranges: FrameRange[],
    newId: () => string,
): CutResult {
    const fps = project.fps || 30;
    const targets = expandLinkedClips(project, clipIds)
        .filter(clip => clip.type !== 'effect')
        // Later clips first, so cutting one never moves another target on the same track.
        .sort((a, b) => b.startFrame - a.startFrame);
    let clips = [...project.clips];
    let removedMax = 0;
    const cutClipIds: string[] = [];

    for (const target of targets) {
        const current = clips.find(clip => clip.id === target.id);
        if (!current) continue;
        const start = current.startFrame;
        const end = current.startFrame + current.durationInFrames;
        const cuts = normalizeRanges(ranges, start, end);
        if (cuts.length === 0) continue;

        const keeps: FrameRange[] = [];
        let cursor = start;
        for (const cut of cuts) {
            if (cut.start > cursor) keeps.push({ start: cursor, end: cut.start });
            cursor = cut.end;
        }
        if (cursor < end) keeps.push({ start: cursor, end });
        const removed = cuts.reduce((sum, cut) => sum + (cut.end - cut.start), 0);

        const pieces: VideoClip[] = [];
        let place = start;
        keeps.forEach((keep, index) => {
            const length = keep.end - keep.start;
            if (length < 1) return;
            const piece: VideoClip = {
                ...current,
                id: index === 0 ? current.id : newId(),
                startFrame: place,
                durationInFrames: length,
                keyframes: splitKeyframes(current, keep.start, keep.end),
            };
            if (current.type === 'video' || current.type === 'audio') {
                piece.sourceInUs = sourceUsAtFrame(current, keep.start, fps);
                piece.sourceOutUs = sourceUsAtFrame(current, keep.end, fps);
            }
            // Transitions belong to the outer edges only.
            if (index > 0) delete piece.transitionIn;
            if (index < keeps.length - 1) delete piece.transitionOut;
            pieces.push(piece);
            place += length;
        });

        clips = [
            ...clips
                .filter(clip => clip.id !== current.id)
                .map(clip => (clip.trackId === current.trackId && clip.startFrame >= end
                    ? { ...clip, startFrame: Math.max(0, clip.startFrame - removed) }
                    : clip)),
            ...pieces,
        ];
        cutClipIds.push(current.id);
        removedMax = Math.max(removedMax, removed);
    }

    const captionsDroppedFor = [...new Set(clips
        .filter(clip => clip.captionOfClipId && cutClipIds.includes(clip.captionOfClipId))
        .map(clip => clip.captionOfClipId!))];
    clips = clips
        .filter(clip => !(clip.captionOfClipId && cutClipIds.includes(clip.captionOfClipId)))
        .sort((a, b) => a.startFrame - b.startFrame);

    return {
        project: { ...project, clips },
        removedFrames: removedMax,
        cutClipIds,
        captionsDroppedFor,
    };
}
