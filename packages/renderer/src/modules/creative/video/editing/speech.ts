/** Which clips carry the timeline's speech, and silence proposals across them (ISSUE-1839). */
import type { VideoClip } from '@/modules/creative/video/store/videoEditorTypes';
import { decodeMonoAudio, detectSilences, silencesToFrameRanges } from '@/modules/creative/video/editing/silenceDetection';
import type { FrameRange } from '@/modules/creative/video/editing/timelineCuts';

export interface SilenceProposal { clipId: string; range: FrameRange; keep: boolean }

/** Clips whose audio speaks for the timeline: audio-bearing video and audio, one per recording. */
export function speechClips(clips: VideoClip[]): VideoClip[] {
    const seen = new Set<string>();
    return clips.filter(clip => {
        if (!clip.src || (clip.type !== 'audio' && !(clip.type === 'video' && clip.hasAudio !== false))) return false;
        if (clip.captionOfClipId) return false;
        if (clip.linkGroupId) {
            // Prefer the microphone/camera audio of a recording.
            if (seen.has(clip.linkGroupId)) return false;
            seen.add(clip.linkGroupId);
        }
        return true;
    });
}

/** Detect silences across the given clips; returns timeline ranges per clip. */
export async function proposeSilenceCuts(clips: VideoClip[], fps: number, minSilenceSeconds: number, paddingSeconds: number, onClip?: (index: number) => void): Promise<SilenceProposal[]> {
    const out: SilenceProposal[] = [];
    const decoded = new Map<string, Awaited<ReturnType<typeof decodeMonoAudio>>>();
    for (const [index, clip] of clips.entries()) {
        onClip?.(index);
        const src = clip.src!;
        const audio = decoded.get(src) ?? await decodeMonoAudio(src);
        decoded.set(src, audio);
        const { ranges } = detectSilences(audio.samples, audio.sampleRate, { minSilenceSeconds, paddingSeconds });
        for (const range of silencesToFrameRanges(clip, ranges, fps)) out.push({ clipId: clip.id, range, keep: false });
    }
    return out;
}
