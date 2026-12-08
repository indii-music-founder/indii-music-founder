/**
 * Uploads media the editor itself produces — recorded takes, enhanced audio,
 * background-processed camera video, transcription audio — to the owner's
 * Storage paths that the rules already allow:
 *   video  → videos/{uid}/editor/...   (≤ 500 MB, video/*)
 *   audio  → creative/{uid}/editor/... (≤ 100 MB, audio/*)
 * Returns a playable download URL and the gs:// identity.
 */
import { getDownloadURL, ref, uploadBytesResumable } from 'firebase/storage';
import { v4 as uuidv4 } from 'uuid';

import { auth, storage } from '@/services/firebase';

export interface UploadedEditorMedia {
    url: string;
    storageUri: string;
    path: string;
    contentType: string;
    size: number;
}

const extensionFor = (contentType: string): string => {
    if (contentType.includes('webm')) return 'webm';
    if (contentType.includes('mp4')) return 'mp4';
    if (contentType.includes('wav')) return 'wav';
    if (contentType.includes('mpeg')) return 'mp3';
    if (contentType.includes('ogg')) return 'ogg';
    return 'bin';
};

export async function uploadEditorMedia(
    blob: Blob,
    folder: 'recordings' | 'enhanced-audio' | 'background' | 'transcripts',
    onProgress?: (fraction: number) => void,
): Promise<UploadedEditorMedia> {
    const user = auth.currentUser;
    if (!user || user.isAnonymous) throw new Error('Sign in to save media from the editor.');
    const contentType = (blob.type || 'application/octet-stream').split(';')[0]!;
    const isVideo = contentType.startsWith('video/');
    const isAudio = contentType.startsWith('audio/');
    if (!isVideo && !isAudio) throw new Error(`Unsupported media type ${contentType}.`);
    const limitMb = isVideo ? 500 : 100;
    if (blob.size > limitMb * 1024 * 1024) throw new Error(`This file is over the ${limitMb} MB upload limit.`);
    const root = isVideo ? `videos/${user.uid}` : `creative/${user.uid}`;
    const path = `${root}/editor/${folder}/${Date.now()}-${uuidv4()}.${extensionFor(contentType)}`;
    const storageRef = ref(storage, path);
    const task = uploadBytesResumable(storageRef, blob, {
        contentType,
        cacheControl: 'private, max-age=31536000, immutable',
    });
    await new Promise<void>((resolve, reject) => {
        task.on('state_changed',
            snapshot => onProgress?.(snapshot.totalBytes ? snapshot.bytesTransferred / snapshot.totalBytes : 0),
            reject,
            () => resolve());
    });
    const url = await getDownloadURL(storageRef);
    return { url, storageUri: `gs://${storageRef.bucket}/${path}`, path, contentType, size: blob.size };
}

/** 16-bit PCM WAV encoder for mono samples. */
export function encodeWav(samples: Float32Array, sampleRate: number): Blob {
    return new Blob([encodeWavBuffer(samples, sampleRate)], { type: 'audio/wav' });
}

/** The WAV bytes themselves. */
export function encodeWavBuffer(samples: Float32Array, sampleRate: number): ArrayBuffer {
    const buffer = new ArrayBuffer(44 + samples.length * 2);
    const view = new DataView(buffer);
    const write = (offset: number, text: string) => { for (let i = 0; i < text.length; i += 1) view.setUint8(offset + i, text.charCodeAt(i)); };
    write(0, 'RIFF');
    view.setUint32(4, 36 + samples.length * 2, true);
    write(8, 'WAVE');
    write(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    write(36, 'data');
    view.setUint32(40, samples.length * 2, true);
    for (let i = 0; i < samples.length; i += 1) {
        const s = Math.max(-1, Math.min(1, samples[i]!));
        view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    }
    return buffer;
}

/** Linear resample of mono PCM (adequate for speech at 16 kHz). */
export function resampleMono(samples: Float32Array, fromRate: number, toRate: number): Float32Array {
    if (fromRate === toRate) return samples;
    const ratio = fromRate / toRate;
    const out = new Float32Array(Math.floor(samples.length / ratio));
    for (let i = 0; i < out.length; i += 1) {
        const position = i * ratio;
        const index = Math.floor(position);
        const fraction = position - index;
        const a = samples[index] ?? 0;
        const b = samples[index + 1] ?? a;
        out[i] = a + (b - a) * fraction;
    }
    return out;
}
