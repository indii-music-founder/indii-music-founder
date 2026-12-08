/**
 * Camera background remove / blur / replace (ISSUE-1842).
 *
 * Person segmentation runs on device with the MediaPipe Selfie model vendored
 * at /models/human/selfie.{json,bin} (MIT, via @vladmandic/human — no CDN).
 * The clip plays once in real time through a canvas that composites the
 * person over the chosen background; the canvas is recorded to WebM, uploaded,
 * and becomes the clip's media. The original stays in `backgroundEffect.
 * originalSrc`, so turning the effect off restores it exactly.
 *
 * "Remove" records with an alpha channel (VP8 alpha), so whatever is behind
 * the clip on the timeline shows through.
 */
import type { IndiiBackgroundEffect } from '@indii/shared';
import { uploadEditorMedia } from '@/modules/creative/video/services/EditorMediaUpload';

const MODEL_BASE = '/models/human/';

type Tensor = { dispose: () => void; data: () => Promise<Int32Array | Float32Array>; shape: number[] };
interface HumanSegmenter {
    load: () => Promise<void>;
    segmentation: (input: HTMLCanvasElement, config?: Record<string, unknown>) => Promise<Tensor | null>;
}

let segmenterPromise: Promise<HumanSegmenter> | null = null;

async function getSegmenter(): Promise<HumanSegmenter> {
    if (segmenterPromise) return segmenterPromise;
    segmenterPromise = (async () => {
        const { default: Human } = await import('@vladmandic/human');
        const Ctor = Human as unknown as new (config: Record<string, unknown>) => HumanSegmenter;
        const human = new Ctor({
            modelBasePath: MODEL_BASE,
            backend: 'webgl',
            debug: false,
            face: { enabled: false },
            body: { enabled: false },
            hand: { enabled: false },
            object: { enabled: false },
            gesture: { enabled: false },
            segmentation: { enabled: true, modelPath: 'selfie.json', mode: 'alpha', ratio: 0.5 },
        });
        await human.load();
        return human;
    })().catch(error => {
        segmenterPromise = null;
        throw error;
    });
    return segmenterPromise;
}

export interface BackgroundOptions {
    mode: IndiiBackgroundEffect['mode'];
    blurPx?: number;
    replaceColor?: string;
    replaceImageSrc?: string;
}

const pickMime = (alpha: boolean): string => {
    const candidates = alpha
        ? ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm']
        : ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
    const found = candidates.find(type => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(type));
    if (!found) throw new Error('This device cannot record WebM video.');
    return found;
};

const loadImage = (src: string): Promise<HTMLImageElement> => new Promise((resolve, reject) => {
    const image = new Image();
    image.crossOrigin = 'anonymous';
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('The replacement image could not be loaded.'));
    image.src = src;
});

/**
 * Process the whole media file (not just the trimmed part) so trims keep working.
 * `onProgress` receives 0..1 of playback.
 */
export async function applyBackgroundEffect(
    src: string,
    options: BackgroundOptions,
    onProgress?: (fraction: number) => void,
    signal?: AbortSignal,
): Promise<{ processedSrc: string; storageUri: string }> {
    const segmenter = await getSegmenter();
    const video = document.createElement('video');
    video.crossOrigin = 'anonymous';
    video.src = src;
    video.playsInline = true;
    await new Promise<void>((resolve, reject) => {
        video.onloadedmetadata = () => resolve();
        video.onerror = () => reject(new Error('The camera clip could not be loaded for processing.'));
    });
    const width = video.videoWidth;
    const height = video.videoHeight;
    if (!width || !height) throw new Error('The camera clip has no video frames.');

    const output = document.createElement('canvas');
    output.width = width;
    output.height = height;
    const out = output.getContext('2d', { alpha: true })!;
    const frame = document.createElement('canvas');
    frame.width = width;
    frame.height = height;
    const frameCtx = frame.getContext('2d', { willReadFrequently: true })!;
    const mask = document.createElement('canvas');
    mask.width = width;
    mask.height = height;
    const maskCtx = mask.getContext('2d')!;
    const person = document.createElement('canvas');
    person.width = width;
    person.height = height;
    const personCtx = person.getContext('2d')!;
    const replacement = options.mode === 'replace' && options.replaceImageSrc ? await loadImage(options.replaceImageSrc) : null;

    const stream = output.captureStream(30);
    // Keep the clip's own sound in the processed file.
    const audioContext = new AudioContext();
    const audioSource = audioContext.createMediaElementSource(video);
    const audioDest = audioContext.createMediaStreamDestination();
    audioSource.connect(audioDest);
    audioDest.stream.getAudioTracks().forEach(track => stream.addTrack(track));

    const recorder = new MediaRecorder(stream, { mimeType: pickMime(options.mode === 'remove'), videoBitsPerSecond: 8_000_000 });
    const chunks: Blob[] = [];
    recorder.ondataavailable = event => { if (event.data.size > 0) chunks.push(event.data); };
    const stopped = new Promise<void>(resolve => { recorder.onstop = () => resolve(); });

    let failed: Error | null = null;
    let running = true;
    const drawFrame = async () => {
        if (!running) return;
        try {
            frameCtx.drawImage(video, 0, 0, width, height);
            const alpha = await segmenter.segmentation(frame);
            if (alpha) {
                const [mh, mw] = alpha.shape;
                const values = await alpha.data();
                alpha.dispose();
                const image = maskCtx.createImageData(mw!, mh!);
                for (let i = 0; i < values.length; i += 1) {
                    image.data[i * 4 + 3] = values[i]!;
                }
                maskCtx.putImageData(image, 0, 0);
            }
            personCtx.globalCompositeOperation = 'source-over';
            personCtx.clearRect(0, 0, width, height);
            personCtx.drawImage(mask, 0, 0, width, height);
            personCtx.globalCompositeOperation = 'source-in';
            personCtx.drawImage(frame, 0, 0);

            out.clearRect(0, 0, width, height);
            if (options.mode === 'blur') {
                out.filter = `blur(${Math.max(2, Math.min(40, options.blurPx ?? 14))}px)`;
                out.drawImage(frame, 0, 0);
                out.filter = 'none';
            } else if (options.mode === 'replace') {
                if (replacement) {
                    const scale = Math.max(width / replacement.width, height / replacement.height);
                    const w = replacement.width * scale;
                    const h = replacement.height * scale;
                    out.drawImage(replacement, (width - w) / 2, (height - h) / 2, w, h);
                } else {
                    out.fillStyle = options.replaceColor ?? '#101014';
                    out.fillRect(0, 0, width, height);
                }
            }
            out.drawImage(person, 0, 0);
            if (video.duration) onProgress?.(video.currentTime / video.duration);
        } catch (error) {
            failed = error instanceof Error ? error : new Error(String(error));
            running = false;
            video.pause();
            if (recorder.state !== 'inactive') recorder.stop();
            return;
        }
        if (!video.ended && !signal?.aborted) {
            const withFrames = video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
            if (withFrames.requestVideoFrameCallback) withFrames.requestVideoFrameCallback(() => void drawFrame());
            else requestAnimationFrame(() => void drawFrame());
        }
    };

    video.onended = () => { running = false; if (recorder.state !== 'inactive') recorder.stop(); };
    signal?.addEventListener('abort', () => { running = false; video.pause(); if (recorder.state !== 'inactive') recorder.stop(); });
    recorder.start(1000);
    await video.play();
    void drawFrame();
    await stopped;
    void audioContext.close();
    if (failed) throw failed;
    if (signal?.aborted) throw new Error('Background processing stopped.');
    onProgress?.(1);

    const blob = new Blob(chunks, { type: recorder.mimeType.split(';')[0] || 'video/webm' });
    const uploaded = await uploadEditorMedia(blob, 'background');
    return { processedSrc: uploaded.url, storageUri: uploaded.storageUri };
}
