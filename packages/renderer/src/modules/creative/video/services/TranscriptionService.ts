/**
 * Word-level transcription for timeline clips (ISSUE-1838).
 *
 * The clip's own audio is decoded on device, resampled to 16 kHz mono, split
 * into five-minute chunks, uploaded to the owner's transcript folder and sent
 * to the `transcribeEditorAudio` callable, which returns words with times.
 * Word edges are then tightened against the real audio level (the quietest
 * 10 ms within 150 ms of each edge) so cuts land in gaps, not mid-word.
 * Times are stored in the clip's SOURCE time, so they survive trims and cuts.
 */
import { httpsCallable } from 'firebase/functions';

import type { IndiiClipTranscript, IndiiTranscriptWord } from '@indii/shared';
import { functions } from '@/services/firebase';
import { decodeMonoAudio } from '@/modules/creative/video/editing/silenceDetection';
import { encodeWav, resampleMono, uploadEditorMedia } from '@/modules/creative/video/services/EditorMediaUpload';

const TARGET_RATE = 16_000;
const CHUNK_SECONDS = 300;
const MAX_SECONDS = 45 * 60;

interface CallableWord { w: string; s: number; e: number }
interface CallableResponse { words: CallableWord[]; language?: string; model: string }

export interface TranscribeProgress {
    stage: 'decoding' | 'uploading' | 'transcribing' | 'aligning';
    chunk: number;
    chunks: number;
}

/** Move each word edge to the quietest 10 ms nearby (±150 ms), never crossing neighbors. */
export function tightenWordEdges(words: IndiiTranscriptWord[], samples: Float32Array, sampleRate: number): IndiiTranscriptWord[] {
    const frame = Math.max(1, Math.round(sampleRate * 0.01));
    const energyAt = (us: number): number => {
        const center = Math.round((us / 1_000_000) * sampleRate);
        let sum = 0;
        for (let i = Math.max(0, center - frame / 2); i < Math.min(samples.length, center + frame / 2); i += 1) sum += samples[i]! * samples[i]!;
        return sum;
    };
    const quietest = (us: number, lo: number, hi: number): number => {
        let best = us;
        let bestEnergy = energyAt(us);
        for (let t = Math.max(lo, us - 150_000); t <= Math.min(hi, us + 150_000); t += 10_000) {
            const e = energyAt(t);
            if (e < bestEnergy) { best = t; bestEnergy = e; }
        }
        return best;
    };
    return words.map((word, index) => {
        const prevEnd = index > 0 ? words[index - 1]!.endUs : 0;
        const nextStart = words[index + 1]?.startUs ?? Number.MAX_SAFE_INTEGER;
        const startUs = quietest(word.startUs, prevEnd, word.endUs - 20_000);
        const endUs = Math.max(startUs + 20_000, quietest(word.endUs, startUs + 20_000, nextStart));
        return { ...word, startUs, endUs };
    });
}

export async function transcribeClipMedia(
    src: string,
    onProgress?: (progress: TranscribeProgress) => void,
    signal?: AbortSignal,
): Promise<IndiiClipTranscript> {
    onProgress?.({ stage: 'decoding', chunk: 0, chunks: 1 });
    const decoded = await decodeMonoAudio(src, signal);
    const durationSeconds = decoded.samples.length / decoded.sampleRate;
    if (durationSeconds > MAX_SECONDS) {
        throw new Error(`Clips up to ${MAX_SECONDS / 60} minutes can be transcribed; this one is ${Math.round(durationSeconds / 60)} minutes. Split it first.`);
    }
    const samples = resampleMono(decoded.samples, decoded.sampleRate, TARGET_RATE);
    const chunkLength = CHUNK_SECONDS * TARGET_RATE;
    const chunks = Math.max(1, Math.ceil(samples.length / chunkLength));
    const call = httpsCallable<{ storagePath: string; durationSeconds: number }, CallableResponse>(functions, 'transcribeEditorAudio', { timeout: 300_000 });

    const words: IndiiTranscriptWord[] = [];
    let model = '';
    let language: string | undefined;
    for (let index = 0; index < chunks; index += 1) {
        if (signal?.aborted) throw new Error('Transcription stopped.');
        const slice = samples.subarray(index * chunkLength, Math.min(samples.length, (index + 1) * chunkLength));
        const offsetUs = Math.round(index * CHUNK_SECONDS * 1_000_000);
        onProgress?.({ stage: 'uploading', chunk: index + 1, chunks });
        const uploaded = await uploadEditorMedia(encodeWav(slice, TARGET_RATE), 'transcripts');
        onProgress?.({ stage: 'transcribing', chunk: index + 1, chunks });
        const { data } = await call({ storagePath: uploaded.path, durationSeconds: slice.length / TARGET_RATE });
        model = data.model;
        language = language ?? data.language;
        for (const word of data.words) {
            const startUs = offsetUs + Math.round(word.s * 1_000_000);
            const endUs = offsetUs + Math.round(word.e * 1_000_000);
            if (word.w.trim() && endUs > startUs) words.push({ text: word.w.trim(), startUs, endUs });
        }
    }
    onProgress?.({ stage: 'aligning', chunk: chunks, chunks });
    words.sort((a, b) => a.startUs - b.startUs);
    return {
        words: tightenWordEdges(words, samples, TARGET_RATE),
        model,
        language,
        createdAt: new Date().toISOString(),
        sourceUri: src,
    };
}
