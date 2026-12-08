import { describe, expect, it } from 'vitest';

import type { VideoClip, VideoProject } from '@/modules/creative/video/store/videoEditorTypes';
import { cutTimelineRanges, frameAtSourceUs, normalizeRanges } from '@/modules/creative/video/editing/timelineCuts';
import { detectSilences, silencesToFrameRanges } from '@/modules/creative/video/editing/silenceDetection';
import { applyCaptions, toSrt, toVtt, timelineWords } from '@/modules/creative/video/editing/captions';
import { addEffectClip, transcriptSelectionToCuts, wordKey } from '@/modules/creative/video/editing/effects';

const ids = () => { let n = 0; return () => `id${++n}`; };

const words = (list: Array<[string, number, number]>) =>
    list.map(([text, s, e]) => ({ text, startUs: s * 1_000_000, endUs: e * 1_000_000 }));

const baseProject = (clips: VideoClip[]): VideoProject => ({
    id: 'p', name: 'P', fps: 30, width: 1920, height: 1080, durationInFrames: 900,
    tracks: [
        { id: 'screen', name: 'Screen', type: 'video' },
        { id: 'cam', name: 'Camera', type: 'video' },
        { id: 'music', name: 'Music', type: 'audio' },
    ],
    clips,
});

const recorded = (id: string, trackId: string, extra: Partial<VideoClip> = {}): VideoClip => ({
    id, type: 'video', name: id, trackId, src: `https://x.test/${id}.webm`,
    startFrame: 0, durationInFrames: 300, sourceInUs: 0, sourceOutUs: 10_000_000, linkGroupId: 'take1', ...extra,
});

describe('normalizeRanges', () => {
    it('clamps, sorts and merges', () => {
        expect(normalizeRanges([{ start: 50, end: 70 }, { start: -5, end: 10 }, { start: 60, end: 90 }, { start: 400, end: 500 }], 0, 300))
            .toEqual([{ start: 0, end: 10 }, { start: 50, end: 90 }]);
    });
});

describe('cutTimelineRanges', () => {
    it('cuts linked camera and screen together, keeps source trims, and ripples each track', () => {
        const project = baseProject([
            recorded('screen1', 'screen'),
            recorded('cam1', 'cam'),
            recorded('screen2', 'screen', { startFrame: 300, linkGroupId: undefined }),
            { id: 'song', type: 'audio', name: 'song', trackId: 'music', src: 'x', startFrame: 0, durationInFrames: 900 },
        ]);
        const result = cutTimelineRanges(project, ['cam1'], [{ start: 30, end: 60 }], ids());
        const screenPieces = result.project.clips.filter(c => c.trackId === 'screen').sort((a, b) => a.startFrame - b.startFrame);
        expect(screenPieces.map(c => [c.startFrame, c.durationInFrames, c.sourceInUs, c.sourceOutUs])).toEqual([
            [0, 30, 0, 1_000_000],
            [30, 240, 2_000_000, 10_000_000],
            [270, 300, undefined, undefined], // following clip slid left by 30 frames
        ].map(([s, d, a, b]) => [s, d, a ?? 0, b ?? 10_000_000]));
        const camPieces = result.project.clips.filter(c => c.trackId === 'cam');
        expect(camPieces).toHaveLength(2);
        expect(camPieces[0]!.id).toBe('cam1');
        // Music on its own track does not move.
        expect(result.project.clips.find(c => c.id === 'song')!.startFrame).toBe(0);
        expect(result.removedFrames).toBe(30);
    });

    it('respects playback rate and moves keyframes with their media', () => {
        const project = baseProject([recorded('a', 'screen', {
            linkGroupId: undefined, playbackRate: 2, durationInFrames: 150,
            keyframes: { opacity: [{ frame: 10, value: 1 }, { frame: 100, value: 0 }] },
        })]);
        const { project: next } = cutTimelineRanges(project, ['a'], [{ start: 0, end: 30 }], ids());
        const piece = next.clips[0]!;
        expect(piece.sourceInUs).toBe(2_000_000); // 30 frames at 2× = 2 s of source
        expect(piece.durationInFrames).toBe(120);
        expect(piece.keyframes?.opacity).toEqual([{ frame: 70, value: 0 }]);
    });

    it('drops captions made from cut clips', () => {
        const project = baseProject([
            recorded('a', 'screen', { linkGroupId: undefined }),
            { id: 'c', type: 'text', name: 'cap', trackId: 'cam', startFrame: 0, durationInFrames: 30, captionOfClipId: 'a' },
        ]);
        const result = cutTimelineRanges(project, ['a'], [{ start: 10, end: 20 }], ids());
        expect(result.project.clips.some(c => c.id === 'c')).toBe(false);
        expect(result.captionsDroppedFor).toEqual(['a']);
    });
});

describe('silence detection', () => {
    const tone = (seconds: number, rate: number) => Float32Array.from({ length: seconds * rate }, (_, i) => 0.5 * Math.sin(i / 3));
    const quiet = (seconds: number, rate: number) => new Float32Array(seconds * rate).fill(0.0005);
    const join = (...parts: Float32Array[]) => { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };

    it('finds pauses longer than the minimum, padded on both sides', () => {
        const rate = 8000;
        const samples = join(tone(1, rate), quiet(1, rate), tone(1, rate), quiet(0.25 as number, rate), tone(1, rate));
        const { ranges } = detectSilences(samples, rate, { minSilenceSeconds: 0.5, paddingSeconds: 0.05 });
        expect(ranges).toHaveLength(1);
        expect(ranges[0]!.startSeconds).toBeCloseTo(1.05, 1);
        expect(ranges[0]!.endSeconds).toBeCloseTo(1.95, 1);
    });

    it('maps file seconds into the trimmed clip window', () => {
        const clip = recorded('a', 'screen', { startFrame: 60, sourceInUs: 2_000_000, sourceOutUs: 8_000_000, durationInFrames: 180 });
        expect(silencesToFrameRanges(clip, [{ startSeconds: 1, endSeconds: 3 }, { startSeconds: 4, endSeconds: 5 }], 30))
            .toEqual([{ start: 60, end: 90 }, { start: 120, end: 150 }]);
    });
});

describe('captions and subtitles', () => {
    const project = baseProject([recorded('a', 'screen', {
        linkGroupId: undefined,
        transcript: {
            model: 'test', createdAt: '2026-12-07T00:00:00Z', sourceUri: 'gs://b/a.webm',
            words: words([['Hello', 0, 0.4], ['there.', 0.4, 0.9], ['This', 2, 2.3], ['is', 2.3, 2.5], ['indii', 2.5, 3]]),
        },
    })]);

    it('maps transcript words onto the timeline', () => {
        expect(timelineWords(project).map(w => [w.text, w.start, w.end])).toEqual([
            ['Hello', 0, 12], ['there.', 12, 27], ['This', 60, 69], ['is', 69, 75], ['indii', 75, 90],
        ]);
        expect(frameAtSourceUs(project.clips[0]!, 20_000_000, 30)).toBeNull();
    });

    it('builds caption clips on a Captions track with spoken-word timing', () => {
        const { project: next, count } = applyCaptions(project, ids());
        expect(count).toBe(2);
        const captions = next.clips.filter(c => c.captionOfClipId === 'a');
        expect(captions[0]!.text).toBe('Hello there.');
        expect(captions[1]!.captionWords).toEqual([
            { text: 'This', startFrame: 0, endFrame: 9 }, { text: 'is', startFrame: 9, endFrame: 15 }, { text: 'indii', startFrame: 15, endFrame: 30 },
        ]);
        expect(next.tracks.some(t => t.name === 'Captions')).toBe(true);
        // Re-applying replaces instead of stacking.
        expect(applyCaptions(next, ids()).project.clips.filter(c => c.captionOfClipId).length).toBe(2);
    });

    it('writes SRT and VTT', () => {
        expect(toSrt(project)).toBe('1\n00:00:00,000 --> 00:00:00,900\nHello there.\n\n2\n00:00:02,000 --> 00:00:03,000\nThis is indii\n');
        expect(toVtt(project).startsWith('WEBVTT\n\n00:00:00.000 --> 00:00:00.900\nHello there.')).toBe(true);
    });

    it('turns selected words into a cut that takes the following pause', () => {
        const cuts = transcriptSelectionToCuts(project, [wordKey('a', 1)]);
        expect(cuts).toEqual({ clipIds: ['a'], ranges: [{ start: 12, end: 60 }] });
        const result = cutTimelineRanges(project, cuts.clipIds, cuts.ranges, ids());
        expect(timelineWords(result.project).map(w => [w.text, w.start])).toEqual([['Hello', 0], ['This', 12], ['is', 21], ['indii', 27]]);
    });
});

describe('effect clips', () => {
    it('adds an Effects track once and places the effect', () => {
        const next = ids();
        const first = addEffectClip(baseProject([]), 'blur', 30, 60, next);
        const second = addEffectClip(first.project, 'zoom', 90, 45, next, { effect: { kind: 'zoom', zoom: { level: 2, focusX: 0.2, focusY: 0.3 } } });
        expect(second.project.tracks.filter(t => t.type === 'effect')).toHaveLength(1);
        expect(second.clip.effect).toEqual({ kind: 'zoom', zoom: { level: 2, focusX: 0.2, focusY: 0.3 } });
        expect(first.clip).toMatchObject({ startFrame: 30, durationInFrames: 60, effect: { kind: 'blur', blurPx: 18 } });
    });
});
