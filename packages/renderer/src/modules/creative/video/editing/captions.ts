/**
 * Captions and subtitle files from clip transcripts (ISSUE-1838, ISSUE-1847).
 *
 * Transcripts live on clips in source time, so they survive trims, splits and
 * cuts. Captions are rebuilt from them: each caption is a text clip on the
 * Captions track carrying the words it shows, which the compiler highlights
 * as they are spoken.
 */
import type { IndiiCaptionStyle } from '@indii/shared';
import type { VideoClip, VideoProject } from '@/modules/creative/video/store/videoEditorTypes';
import { frameAtSourceUs } from '@/modules/creative/video/editing/timelineCuts';

export const CAPTION_TRACK_NAME = 'Captions';

export interface CaptionOptions {
    maxWordsPerCaption?: number;
    maxSecondsPerCaption?: number;
    /** Break when two words are further apart than this. */
    maxGapSeconds?: number;
    style?: IndiiCaptionStyle;
    textColor?: string;
    fontFamily?: string;
    uppercase?: boolean;
}

export interface TimelineWord {
    text: string;
    /** Absolute timeline frames. */
    start: number;
    end: number;
    clipId: string;
    /** Index into the clip's transcript. */
    wordIndex: number;
}

/** Every transcript word that is still on the timeline, in order. Linked clips contribute once. */
export function timelineWords(project: VideoProject): TimelineWord[] {
    const fps = project.fps || 30;
    const seenGroups = new Map<string, string>();
    const out: TimelineWord[] = [];
    const hidden = new Set(project.tracks.filter(track => track.isHidden || track.isMuted).map(track => track.id));
    for (const clip of [...project.clips].sort((a, b) => a.startFrame - b.startFrame)) {
        if ((clip.type !== 'video' && clip.type !== 'audio') || !clip.transcript || hidden.has(clip.trackId)) continue;
        if (clip.linkGroupId) {
            // One clip per recording speaks for the group (the first with a transcript, by media identity).
            const owner = seenGroups.get(clip.linkGroupId);
            if (owner && owner !== clip.transcript.sourceUri) continue;
            seenGroups.set(clip.linkGroupId, clip.transcript.sourceUri);
        }
        const clipEnd = clip.startFrame + clip.durationInFrames;
        clip.transcript.words.forEach((word, wordIndex) => {
            const start = frameAtSourceUs(clip, word.startUs, fps);
            const end = frameAtSourceUs(clip, word.endUs, fps);
            if (start === null || end === null) return;
            const s = Math.max(clip.startFrame, Math.round(start));
            const e = Math.min(clipEnd, Math.max(s + 1, Math.round(end)));
            if (s >= clipEnd) return;
            out.push({ text: word.text, start: s, end: e, clipId: clip.id, wordIndex });
        });
    }
    return out.sort((a, b) => a.start - b.start);
}

/** Group words into caption lines. */
export function groupCaptionWords(words: TimelineWord[], fps: number, options: CaptionOptions = {}): TimelineWord[][] {
    const maxWords = Math.max(1, options.maxWordsPerCaption ?? 6);
    const maxFrames = Math.round((options.maxSecondsPerCaption ?? 2.8) * fps);
    const maxGap = Math.round((options.maxGapSeconds ?? 0.6) * fps);
    const groups: TimelineWord[][] = [];
    let current: TimelineWord[] = [];
    for (const word of words) {
        const first = current[0];
        const last = current[current.length - 1];
        const breakHere = first && last && (
            current.length >= maxWords
            || word.end - first.start > maxFrames
            || word.start - last.end > maxGap
            || word.clipId !== last.clipId
            || /[.!?]$/.test(last.text)
        );
        if (breakHere) { groups.push(current); current = []; }
        current.push(word);
    }
    if (current.length > 0) groups.push(current);
    return groups;
}

/** Caption clips for the whole timeline, positioned for the canvas shape. */
export function buildCaptionClips(
    project: VideoProject,
    trackId: string,
    newId: () => string,
    options: CaptionOptions = {},
): VideoClip[] {
    const fps = project.fps || 30;
    const vertical = project.height > project.width;
    const groups = groupCaptionWords(timelineWords(project), fps, options);
    const fontSize = Math.round(project.height * (vertical ? 0.034 : 0.05));
    return groups.map((group, index) => {
        const start = group[0]!.start;
        const nextStart = groups[index + 1]?.[0]?.start ?? Number.POSITIVE_INFINITY;
        const end = Math.min(nextStart, Math.max(start + 1, group[group.length - 1]!.end));
        const text = group.map(word => word.text).join(' ');
        return {
            id: newId(),
            type: 'text',
            name: `Caption ${index + 1}`,
            text,
            trackId,
            startFrame: start,
            durationInFrames: Math.max(1, end - start),
            x: 0.06,
            y: vertical ? 0.64 : 0.78,
            width: 0.88,
            height: vertical ? 0.14 : 0.16,
            fontSize,
            fontWeight: '700',
            fontFamily: options.fontFamily ?? 'Montserrat',
            textAlign: 'center',
            textColor: options.textColor ?? '#ffffff',
            textCase: options.uppercase ? 'uppercase' : 'none',
            textBackground: { color: 'rgba(0,0,0,0.55)', padding: 10, radius: 10 },
            captionWords: group.map(word => ({ text: word.text, startFrame: word.start - start, endFrame: word.end - start })),
            captionStyle: { accentColor: '#F5B13D', ...options.style },
            captionOfClipId: group[0]!.clipId,
        } satisfies VideoClip;
    });
}

/**
 * Replace all generated captions with fresh ones. Creates the Captions track
 * if needed. Returns the project unchanged when there is nothing to caption.
 */
export function applyCaptions(project: VideoProject, newId: () => string, options: CaptionOptions = {}): { project: VideoProject; count: number } {
    let track = project.tracks.find(candidate => candidate.type === 'text' && candidate.name === CAPTION_TRACK_NAME);
    const tracks = [...project.tracks];
    if (!track) {
        track = { id: newId(), name: CAPTION_TRACK_NAME, type: 'text' };
        tracks.push(track);
    }
    const captions = buildCaptionClips({ ...project, tracks }, track.id, newId, options);
    const kept = project.clips.filter(clip => !clip.captionOfClipId);
    const end = captions.reduce((max, clip) => Math.max(max, clip.startFrame + clip.durationInFrames), project.durationInFrames);
    return {
        project: { ...project, tracks, clips: [...kept, ...captions].sort((a, b) => a.startFrame - b.startFrame), durationInFrames: end },
        count: captions.length,
    };
}

export function removeCaptions(project: VideoProject): VideoProject {
    return { ...project, clips: project.clips.filter(clip => !clip.captionOfClipId) };
}

const pad = (value: number, size: number): string => String(value).padStart(size, '0');

const timestamp = (frames: number, fps: number, separator: ',' | '.'): string => {
    const totalMs = Math.max(0, Math.round((frames / fps) * 1000));
    const h = Math.floor(totalMs / 3_600_000);
    const m = Math.floor((totalMs % 3_600_000) / 60_000);
    const s = Math.floor((totalMs % 60_000) / 1000);
    return `${pad(h, 2)}:${pad(m, 2)}:${pad(s, 2)}${separator}${pad(totalMs % 1000, 3)}`;
};

/** Caption cues in timeline order: generated captions if present, else grouped transcript words. */
export function subtitleCues(project: VideoProject, options: CaptionOptions = {}): Array<{ start: number; end: number; text: string }> {
    const fps = project.fps || 30;
    const captionClips = project.clips
        .filter(clip => clip.type === 'text' && clip.captionWords && clip.captionWords.length > 0)
        .sort((a, b) => a.startFrame - b.startFrame);
    if (captionClips.length > 0) {
        return captionClips.map(clip => ({ start: clip.startFrame, end: clip.startFrame + clip.durationInFrames, text: clip.text ?? '' }));
    }
    return groupCaptionWords(timelineWords(project), fps, options).map(group => ({
        start: group[0]!.start,
        end: group[group.length - 1]!.end,
        text: group.map(word => word.text).join(' '),
    }));
}

export function toSrt(project: VideoProject, options: CaptionOptions = {}): string {
    const fps = project.fps || 30;
    return subtitleCues(project, options)
        .map((cue, index) => `${index + 1}\n${timestamp(cue.start, fps, ',')} --> ${timestamp(cue.end, fps, ',')}\n${cue.text}\n`)
        .join('\n');
}

export function toVtt(project: VideoProject, options: CaptionOptions = {}): string {
    const fps = project.fps || 30;
    const body = subtitleCues(project, options)
        .map(cue => `${timestamp(cue.start, fps, '.')} --> ${timestamp(cue.end, fps, '.')}\n${cue.text}\n`)
        .join('\n');
    return `WEBVTT\n\n${body}`;
}
