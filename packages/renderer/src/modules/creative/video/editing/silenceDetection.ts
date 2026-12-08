/**
 * Silence detection for Remove silences (ISSUE-1839).
 *
 * Runs on the clip's real decoded audio in the browser. Level is measured in
 * 20 ms RMS windows; the silence threshold adapts to the recording (quietest
 * tenth of windows + 10 dB, kept between -60 and -30 dBFS) unless a fixed
 * threshold is given. Pauses shorter than `minSilenceSeconds` are kept, and
 * `paddingSeconds` of each pause is kept on both sides so words are not
 * clipped.
 */
import type { VideoClip } from '@/modules/creative/video/store/videoEditorTypes';
import { frameAtSourceUs, type FrameRange } from '@/modules/creative/video/editing/timelineCuts';

export interface SilenceOptions {
    /** Only pauses longer than this are removed. 0.05–10 s, default 0.5. */
    minSilenceSeconds?: number;
    /** Audio kept on each side of a pause. 0–1 s, default 0.02. */
    paddingSeconds?: number;
    /** Fixed threshold in dBFS; omit for the adaptive threshold. */
    thresholdDb?: number;
}

export interface SilenceRange {
    startSeconds: number;
    endSeconds: number;
}

export interface SilenceAnalysis {
    ranges: SilenceRange[];
    thresholdDb: number;
    windowSeconds: number;
}

const WINDOW_SECONDS = 0.02;

const toDb = (rms: number): number => (rms <= 1e-9 ? -120 : 20 * Math.log10(rms));

const percentile = (sorted: number[], p: number): number =>
    sorted.length === 0 ? -120 : sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))))]!;

export function clampSilenceOptions(options: SilenceOptions = {}): Required<Omit<SilenceOptions, 'thresholdDb'>> & Pick<SilenceOptions, 'thresholdDb'> {
    const min = options.minSilenceSeconds ?? 0.5;
    const pad = options.paddingSeconds ?? 0.02;
    return {
        minSilenceSeconds: Math.min(10, Math.max(0.05, Number.isFinite(min) ? min : 0.5)),
        paddingSeconds: Math.min(1, Math.max(0, Number.isFinite(pad) ? pad : 0.02)),
        thresholdDb: options.thresholdDb,
    };
}

/** Find removable pauses in mono PCM samples. Times are seconds from the start of the samples. */
export function detectSilences(samples: Float32Array, sampleRate: number, options: SilenceOptions = {}): SilenceAnalysis {
    const { minSilenceSeconds, paddingSeconds, thresholdDb: fixed } = clampSilenceOptions(options);
    const windowSize = Math.max(1, Math.round(sampleRate * WINDOW_SECONDS));
    const levels: number[] = [];
    for (let offset = 0; offset < samples.length; offset += windowSize) {
        const end = Math.min(samples.length, offset + windowSize);
        let sum = 0;
        for (let i = offset; i < end; i += 1) sum += samples[i]! * samples[i]!;
        levels.push(toDb(Math.sqrt(sum / Math.max(1, end - offset))));
    }
    const sorted = [...levels].sort((a, b) => a - b);
    const thresholdDb = fixed ?? Math.min(-30, Math.max(-60, percentile(sorted, 0.1) + 10));

    const ranges: SilenceRange[] = [];
    let runStart: number | null = null;
    const flush = (endIndex: number) => {
        if (runStart === null) return;
        const startSeconds = runStart * WINDOW_SECONDS;
        const endSeconds = Math.min(samples.length / sampleRate, endIndex * WINDOW_SECONDS);
        if (endSeconds - startSeconds >= minSilenceSeconds) {
            const padded = { startSeconds: startSeconds + paddingSeconds, endSeconds: endSeconds - paddingSeconds };
            if (padded.endSeconds - padded.startSeconds > WINDOW_SECONDS) ranges.push(padded);
        }
        runStart = null;
    };
    levels.forEach((level, index) => {
        if (level < thresholdDb) {
            if (runStart === null) runStart = index;
        } else {
            flush(index);
        }
    });
    flush(levels.length);
    return { ranges, thresholdDb, windowSeconds: WINDOW_SECONDS };
}

/** Decode a clip's media to mono PCM. Throws with the real decoder error. */
export async function decodeMonoAudio(src: string, signal?: AbortSignal): Promise<{ samples: Float32Array; sampleRate: number }> {
    const response = await fetch(src, { signal });
    if (!response.ok) throw new Error(`Could not load the clip's media (HTTP ${response.status}).`);
    const bytes = await response.arrayBuffer();
    const AudioCtx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) throw new Error('This browser cannot decode audio.');
    const context = new AudioCtx();
    try {
        const buffer = await context.decodeAudioData(bytes);
        const mono = new Float32Array(buffer.length);
        for (let channel = 0; channel < buffer.numberOfChannels; channel += 1) {
            const data = buffer.getChannelData(channel);
            for (let i = 0; i < data.length; i += 1) mono[i]! += data[i]! / buffer.numberOfChannels;
        }
        return { samples: mono, sampleRate: buffer.sampleRate };
    } catch (error) {
        throw new Error(`This clip's audio could not be decoded: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
        void context.close();
    }
}

/** Map silences (seconds of the source file) to timeline frame ranges inside the clip's trimmed window. */
export function silencesToFrameRanges(clip: VideoClip, ranges: SilenceRange[], fps: number): FrameRange[] {
    const out: FrameRange[] = [];
    const inUs = clip.sourceInUs ?? 0;
    const rate = Math.min(4, Math.max(0.25, clip.playbackRate ?? 1));
    const outUs = clip.sourceOutUs ?? inUs + Math.round((clip.durationInFrames * rate * 1_000_000) / fps);
    for (const range of ranges) {
        const startUs = Math.max(inUs, Math.round(range.startSeconds * 1_000_000));
        const endUs = Math.min(outUs, Math.round(range.endSeconds * 1_000_000));
        if (endUs <= startUs) continue;
        const start = frameAtSourceUs(clip, startUs, fps);
        const end = frameAtSourceUs(clip, endUs, fps);
        if (start === null || end === null) continue;
        const rounded = { start: Math.ceil(start), end: Math.floor(end) };
        if (rounded.end > rounded.start) out.push(rounded);
    }
    return out;
}
