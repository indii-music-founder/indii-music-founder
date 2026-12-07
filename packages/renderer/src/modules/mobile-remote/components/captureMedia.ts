/** Media helpers for Mobile Remote capture: the recorder's audio type, its file extension, and saving a capture. */

/**
 * ISSUE-987: candidates in priority order — WebKit/Safari commonly can't
 * produce webm at all, so hardcoding `audio/webm` mislabels whatever bytes
 * the browser actually emitted. `undefined` (last resort) lets the browser
 * pick its own default rather than forcing an unsupported type.
 */
const AUDIO_MIME_CANDIDATES = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/ogg;codecs=opus',
    'audio/ogg',
    'audio/mp4',
];

const AUDIO_MIME_EXTENSIONS: Record<string, string> = {
    'audio/webm': 'webm',
    'audio/ogg': 'ogg',
    'audio/mp4': 'm4a',
    'audio/mpeg': 'mp3',
    'audio/wav': 'wav',
};

export const pickSupportedAudioMimeType = (): string | undefined => {
    if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
        return undefined;
    }
    return AUDIO_MIME_CANDIDATES.find(type => MediaRecorder.isTypeSupported(type));
};

/** Derive the real filename extension from the recorder's actual (possibly codec-qualified) mimeType, instead of always writing `.webm`. */
export const audioExtensionForMimeType = (mimeType: string): string => {
    const base = mimeType.split(';')[0]?.trim().toLowerCase() ?? '';
    return AUDIO_MIME_EXTENSIONS[base] ?? 'webm';
};

export function downloadCapturedMedia(source: Blob, filename: string): void {
    const url = URL.createObjectURL(source);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    // Let the browser start the download before releasing this temporary URL.
    setTimeout(() => URL.revokeObjectURL(url), 0);
}
