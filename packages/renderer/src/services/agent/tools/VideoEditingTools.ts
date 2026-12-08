/**
 * Agent editing tools for the live video timeline (ISSUE-1846): transcribe,
 * read the transcript, cut words or time ranges (mistakes, false starts),
 * remove silences, add captions, export subtitles, and add titles, callouts,
 * zooms and screen effects. Every change is recorded as an AI version so the
 * user can restore the timeline from before it.
 */
import { v4 as uuidv4 } from 'uuid';

import type { IndiiEffectKind } from '@indii/shared';
import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import type { VideoClip, VideoProject } from '@/modules/creative/video/store/videoEditorTypes';
import { applyCaptions, removeCaptions, timelineWords, toSrt, toVtt } from '@/modules/creative/video/editing/captions';
import { cutTimelineRanges, type FrameRange } from '@/modules/creative/video/editing/timelineCuts';
import { addEffectClip, ensureTrack, transcriptSelectionToCuts, visualClipAt, wordKey } from '@/modules/creative/video/editing/effects';
import { speechClips, proposeSilenceCuts } from '@/modules/creative/video/editing/speech';
import { transcribeClipMedia } from '@/modules/creative/video/services/TranscriptionService';
import { VideoVersionService } from '@/modules/creative/video/services/VideoVersionService';
import type { AnyToolFunction } from '@/services/agent/types';
import { toolError, toolSuccess, wrapTool } from '@/services/agent/utils/ToolUtils';

const store = () => useVideoEditorStore.getState();
const project = () => store().project;
const fpsOf = (p: VideoProject) => p.fps || 30;
const secondsToFrame = (p: VideoProject, seconds: number) => Math.max(0, Math.round(seconds * fpsOf(p)));

/** Apply a project change as one AI version (and one undo step). */
async function aiChange(label: string, next: (current: VideoProject) => VideoProject | null) {
    let changed = false;
    const { versionError } = await VideoVersionService.aroundAiChange(label, project, () => {
        const updated = next(project());
        if (updated && updated !== project()) { store().setProject(updated); changed = true; }
    });
    return { changed, versionNote: versionError ? ` (Version history could not be saved: ${versionError})` : '' };
}

const rebuildCaptionsIfPresent = (before: VideoProject, after: VideoProject): VideoProject =>
    before.clips.some(clip => clip.captionOfClipId) ? applyCaptions(after, uuidv4).project : after;

export const VideoEditingTools: Record<string, AnyToolFunction> = {
    transcribe_video_project: wrapTool('transcribe_video_project', async () => {
        const pending = speechClips(project().clips).filter(clip => !clip.transcript || clip.transcript.sourceUri !== clip.src);
        if (pending.length === 0) return toolSuccess({ transcribed: 0 }, 'Every clip with speech already has a transcript.');
        const sources = [...new Set(pending.map(clip => clip.src!))];
        for (const src of sources) {
            const transcript = await transcribeClipMedia(src);
            const current = project();
            store().setProject({ ...current, clips: current.clips.map(clip => (clip.src === src ? { ...clip, transcript } : clip)) });
        }
        return toolSuccess({ transcribed: sources.length }, `Transcribed ${sources.length} recording${sources.length === 1 ? '' : 's'}. Call get_video_transcript to read it.`);
    }),

    get_video_transcript: wrapTool('get_video_transcript', async () => {
        const p = project();
        const fps = fpsOf(p);
        const words = timelineWords(p).map(word => ({ key: wordKey(word.clipId, word.wordIndex), text: word.text, start: +(word.start / fps).toFixed(2), end: +(word.end / fps).toFixed(2) }));
        if (words.length === 0) return toolError('The timeline has no transcript yet. Call transcribe_video_project first.', 'NO_TRANSCRIPT');
        return toolSuccess({ words }, `${words.length} words on the timeline. Use each word's key with cut_video_words.`);
    }),

    cut_video_words: wrapTool('cut_video_words', async (args: { keys: string[]; reason?: string }) => {
        if (!Array.isArray(args.keys) || args.keys.length === 0) return toolError('keys must list the words to cut.', 'INVALID_INPUT');
        const before = project();
        const { clipIds, ranges } = transcriptSelectionToCuts(before, args.keys);
        if (ranges.length === 0) return toolError('None of those word keys are on the timeline.', 'WORDS_NOT_FOUND');
        const removedSeconds = ranges.reduce((sum, r) => sum + (r.end - r.start), 0) / fpsOf(before);
        const { versionNote } = await aiChange(args.reason?.slice(0, 120) || 'AI cut words', current =>
            rebuildCaptionsIfPresent(current, cutTimelineRanges(current, clipIds, ranges, uuidv4).project));
        return toolSuccess({ cuts: ranges.length, removedSeconds: +removedSeconds.toFixed(2) }, `Cut ${ranges.length} part${ranges.length === 1 ? '' : 's'} (${removedSeconds.toFixed(1)} s) and closed the gaps.${versionNote}`);
    }),

    cut_video_ranges: wrapTool('cut_video_ranges', async (args: { ranges: Array<{ startSeconds: number; endSeconds: number }>; clipId?: string; reason?: string }) => {
        const before = project();
        const frames: FrameRange[] = (args.ranges ?? []).map(r => ({ start: secondsToFrame(before, r.startSeconds), end: secondsToFrame(before, r.endSeconds) })).filter(r => r.end > r.start);
        if (frames.length === 0) return toolError('ranges must include at least one span with endSeconds after startSeconds.', 'INVALID_INPUT');
        const targets = args.clipId ? [args.clipId] : speechClips(before.clips).map(clip => clip.id);
        if (targets.length === 0) return toolError('There is no clip to cut.', 'VIDEO_CLIP_NOT_FOUND');
        const { versionNote } = await aiChange(args.reason?.slice(0, 120) || 'AI cut time ranges', current => {
            let next = current;
            // Later ranges first so earlier positions stay valid.
            for (const range of [...frames].sort((a, b) => b.start - a.start)) next = cutTimelineRanges(next, targets, [range], uuidv4).project;
            return rebuildCaptionsIfPresent(current, next);
        });
        return toolSuccess({ cuts: frames.length }, `Cut ${frames.length} range${frames.length === 1 ? '' : 's'} and closed the gaps.${versionNote}`);
    }),

    remove_video_silences: wrapTool('remove_video_silences', async (args: { minSilenceSeconds?: number; paddingSeconds?: number }) => {
        const before = project();
        const clips = speechClips(before.clips);
        if (clips.length === 0) return toolError('No clips with sound to check.', 'VIDEO_CLIP_NOT_FOUND');
        const proposals = await proposeSilenceCuts(clips, fpsOf(before), Math.min(10, Math.max(0.05, args.minSilenceSeconds ?? 0.5)), Math.min(1, Math.max(0, args.paddingSeconds ?? 0.02)));
        if (proposals.length === 0) return toolSuccess({ removed: 0 }, 'No pauses longer than the minimum were found.');
        const seconds = proposals.reduce((sum, p) => sum + (p.range.end - p.range.start), 0) / fpsOf(before);
        const { versionNote } = await aiChange('AI removed silences', current => {
            let next = current;
            const startOf = (id: string) => next.clips.find(clip => clip.id === id)?.startFrame ?? 0;
            for (const clipId of [...new Set(proposals.map(p => p.clipId))].sort((a, b) => startOf(b) - startOf(a))) {
                next = cutTimelineRanges(next, [clipId], proposals.filter(p => p.clipId === clipId).map(p => p.range), uuidv4).project;
            }
            return rebuildCaptionsIfPresent(current, next);
        });
        return toolSuccess({ removed: proposals.length, removedSeconds: +seconds.toFixed(2) }, `Removed ${proposals.length} pauses (${seconds.toFixed(1)} s).${versionNote}`);
    }),

    add_video_captions: wrapTool('add_video_captions', async (args: { uppercase?: boolean; accentColor?: string; maxWordsPerCaption?: number; remove?: boolean }) => {
        if (args.remove) {
            const { versionNote } = await aiChange('AI removed captions', current => removeCaptions(current));
            return toolSuccess({ removed: true }, `Captions removed.${versionNote}`);
        }
        if (timelineWords(project()).length === 0) return toolError('Transcribe the timeline first (transcribe_video_project).', 'NO_TRANSCRIPT');
        let count = 0;
        const { versionNote } = await aiChange('AI added captions', current => {
            const result = applyCaptions(current, uuidv4, { uppercase: args.uppercase, maxWordsPerCaption: args.maxWordsPerCaption, style: args.accentColor ? { accentColor: args.accentColor } : undefined });
            count = result.count;
            return result.project;
        });
        return toolSuccess({ captions: count }, `Added ${count} captions with spoken-word highlight.${versionNote}`);
    }),

    export_video_subtitles: wrapTool('export_video_subtitles', async (args: { format?: 'srt' | 'vtt' }) => {
        const p = project();
        const text = args.format === 'vtt' ? toVtt(p) : toSrt(p);
        if (!text.replace('WEBVTT', '').trim()) return toolError('There is no transcript to export.', 'NO_TRANSCRIPT');
        return toolSuccess({ format: args.format ?? 'srt', text }, 'Subtitles generated from the timeline transcript.');
    }),

    add_video_effect: wrapTool('add_video_effect', async (args: {
        kind: IndiiEffectKind; startSeconds: number; durationSeconds: number;
        x?: number; y?: number; width?: number; height?: number;
        level?: number; focusX?: number; focusY?: number; color?: string;
        fromX?: number; fromY?: number; toX?: number; toY?: number;
    }) => {
        if (!['blur', 'highlight', 'box', 'arrow', 'zoom'].includes(args.kind)) return toolError('kind must be blur, highlight, box, arrow, or zoom.', 'INVALID_INPUT');
        const p = project();
        const start = secondsToFrame(p, args.startSeconds);
        const duration = Math.max(1, secondsToFrame(p, args.durationSeconds));
        const target = args.kind === 'zoom' ? visualClipAt(p, start) : undefined;
        if (args.kind === 'zoom' && !target) return toolError('No video or image is on the timeline at that time to zoom into.', 'VIDEO_CLIP_NOT_FOUND');
        const unit = (value: number | undefined) => (value === undefined ? undefined : Math.max(0, Math.min(1, value)));
        const overrides: Partial<VideoClip> = {};
        for (const key of ['x', 'y', 'width', 'height'] as const) if (args[key] !== undefined) overrides[key] = unit(args[key]);
        const effect = args.kind === 'zoom'
            ? { kind: 'zoom' as const, zoom: { level: Math.max(1.1, Math.min(4, args.level ?? 1.8)), focusX: unit(args.focusX) ?? 0.5, focusY: unit(args.focusY) ?? 0.5, easeSeconds: 0.45, targetClipId: target!.id } }
            : args.kind === 'arrow'
                ? { kind: 'arrow' as const, color: args.color, arrow: { fromX: unit(args.fromX) ?? 0.25, fromY: unit(args.fromY) ?? 0.25, toX: unit(args.toX) ?? 0.45, toY: unit(args.toY) ?? 0.45 } }
                : { kind: args.kind, color: args.color };
        let id = '';
        const { versionNote } = await aiChange(`AI added ${args.kind}`, current => {
            const result = addEffectClip(current, args.kind, start, duration, uuidv4, { ...overrides, effect });
            id = result.clip.id;
            return result.project;
        });
        return toolSuccess({ clipId: id }, `Added a ${args.kind} from ${args.startSeconds}s for ${args.durationSeconds}s.${versionNote}`);
    }),

    add_video_title: wrapTool('add_video_title', async (args: { text: string; style?: 'title' | 'lower-third' | 'callout'; startSeconds: number; durationSeconds: number; accentColor?: string }) => {
        if (!args.text?.trim()) return toolError('text is required.', 'INVALID_INPUT');
        const p = project();
        const style = args.style ?? 'title';
        const vertical = p.height > p.width;
        const layout = style === 'title'
            ? { x: 0.08, y: 0.34, width: 0.84, height: 0.32, fontSize: Math.round(p.height * (vertical ? 0.06 : 0.09)), textAlign: 'center' as const }
            : style === 'lower-third'
                ? { x: 0.05, y: vertical ? 0.7 : 0.74, width: vertical ? 0.9 : 0.55, height: 0.12, fontSize: Math.round(p.height * 0.042), textAlign: 'left' as const }
                : { x: 0.6, y: 0.12, width: 0.34, height: 0.14, fontSize: Math.round(p.height * 0.036), textAlign: 'center' as const };
        let id = '';
        const { versionNote } = await aiChange(`AI added ${style}`, current => {
            const { project: withTrack, track } = ensureTrack(current, 'text', 'Titles', uuidv4);
            const start = secondsToFrame(current, args.startSeconds);
            const duration = Math.max(1, secondsToFrame(current, args.durationSeconds));
            const clip: VideoClip = {
                id: uuidv4(), type: 'text', name: args.text.slice(0, 40), text: args.text.slice(0, 300), trackId: track.id,
                startFrame: start, durationInFrames: duration, ...layout,
                fontFamily: style === 'title' ? 'Archivo Black' : 'Montserrat', fontWeight: '700', textColor: '#ffffff',
                textBackground: style === 'title' ? undefined : { color: args.accentColor ?? 'rgba(0,0,0,0.6)', padding: 12, radius: 10 },
                textShadow: style === 'title' ? { color: 'rgba(0,0,0,0.6)', blur: 12, offsetY: 4 } : undefined,
                entrance: style === 'title' ? { type: 'waterfall' } : { type: 'inverse-zoom' },
                transitionOut: { type: 'fade', duration: Math.min(15, Math.floor(duration / 3)) },
            };
            id = clip.id;
            return { ...withTrack, clips: [...withTrack.clips, clip], durationInFrames: Math.max(withTrack.durationInFrames, start + duration) };
        });
        return toolSuccess({ clipId: id }, `Added a ${style} "${args.text.slice(0, 60)}".${versionNote}`);
    }),
};

const seconds = { type: 'NUMBER' };
const unit = { type: 'NUMBER', description: 'Fraction of the canvas, 0–1.' };

/** Gemini function declarations for the tools above. */
export const VIDEO_EDITING_TOOL_DECLARATIONS = [
    { name: 'transcribe_video_project', description: 'Transcribe every clip with speech on the active timeline (word-level, with times). Needed before reading or cutting by words or adding captions.', parameters: { type: 'OBJECT', properties: {}, required: [] } },
    { name: 'get_video_transcript', description: 'Read the timeline transcript: every word with its key and start/end seconds on the timeline. Use it to find mistakes, false starts, repeated takes and filler words.', parameters: { type: 'OBJECT', properties: {}, required: [] } },
    { name: 'cut_video_words', description: 'Cut the given transcript words (by key from get_video_transcript) out of the video and close the gaps. Recorded camera, screen and mic stay in sync. Use it to remove mistakes, false starts and filler words.', parameters: { type: 'OBJECT', properties: { keys: { type: 'ARRAY', items: { type: 'STRING' } }, reason: { type: 'STRING', description: 'Short label for version history.' } }, required: ['keys'] } },
    { name: 'cut_video_ranges', description: 'Cut time ranges (timeline seconds) out of the speech clips (or one clipId) and close the gaps.', parameters: { type: 'OBJECT', properties: { ranges: { type: 'ARRAY', items: { type: 'OBJECT', properties: { startSeconds: seconds, endSeconds: seconds }, required: ['startSeconds', 'endSeconds'] } }, clipId: { type: 'STRING' }, reason: { type: 'STRING' } }, required: ['ranges'] } },
    { name: 'remove_video_silences', description: 'Find and remove pauses longer than minSilenceSeconds (default 0.5) from clips with sound, keeping paddingSeconds (default 0.02) around speech.', parameters: { type: 'OBJECT', properties: { minSilenceSeconds: seconds, paddingSeconds: seconds }, required: [] } },
    { name: 'add_video_captions', description: 'Add captions from the transcript with the spoken word highlighted (replaces existing captions). Set remove=true to remove captions.', parameters: { type: 'OBJECT', properties: { uppercase: { type: 'BOOLEAN' }, accentColor: { type: 'STRING' }, maxWordsPerCaption: { type: 'NUMBER' }, remove: { type: 'BOOLEAN' } }, required: [] } },
    { name: 'export_video_subtitles', description: 'Return SRT (default) or VTT subtitles for the timeline.', parameters: { type: 'OBJECT', properties: { format: { type: 'STRING', enum: ['srt', 'vtt'] } }, required: [] } },
    { name: 'add_video_effect', description: 'Add a zoom (into the video at that time, toward focusX/focusY), blur (hide sensitive info in a region), highlight (dim everything outside a region), box, or arrow (fromX/fromY to toX/toY).', parameters: { type: 'OBJECT', properties: { kind: { type: 'STRING', enum: ['zoom', 'blur', 'highlight', 'box', 'arrow'] }, startSeconds: seconds, durationSeconds: seconds, x: unit, y: unit, width: unit, height: unit, level: { type: 'NUMBER', description: 'Zoom level 1.1–4.' }, focusX: unit, focusY: unit, color: { type: 'STRING' }, fromX: unit, fromY: unit, toX: unit, toY: unit }, required: ['kind', 'startSeconds', 'durationSeconds'] } },
    { name: 'add_video_title', description: 'Add an animated title, lower third, or callout text graphic.', parameters: { type: 'OBJECT', properties: { text: { type: 'STRING' }, style: { type: 'STRING', enum: ['title', 'lower-third', 'callout'] }, startSeconds: seconds, durationSeconds: seconds, accentColor: { type: 'STRING' } }, required: ['text', 'startSeconds', 'durationSeconds'] } },
];

export const VIDEO_EDITING_TOOL_NAMES = VIDEO_EDITING_TOOL_DECLARATIONS.map(declaration => declaration.name);
