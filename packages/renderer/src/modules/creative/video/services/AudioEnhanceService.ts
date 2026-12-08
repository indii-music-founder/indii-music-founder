/**
 * Enhance voice and remove noise (ISSUE-1843).
 *
 * The clip's audio is decoded on device and processed into a new audio file
 * that preview and render play instead of the original (`audioEnhance.
 * processedAudioSrc`). Turning enhancement off, or changing the clip's media,
 * falls back to the original automatically.
 *
 * Desktop: FFmpeg — high-pass, FFT denoise (afftdn, strength from the
 *   slider), compression and EBU R128 loudness normalization to -16 LUFS.
 * Web: Web Audio — high-pass, presence EQ, compression, a downward expander
 *   for noise between phrases, and level normalization. Lighter than FFmpeg's
 *   spectral denoise; the UI names the engine that was used.
 */
import type { IndiiAudioEnhance } from '@indii/shared';
import { decodeMonoAudio } from '@/modules/creative/video/editing/silenceDetection';
import { encodeWav, uploadEditorMedia } from '@/modules/creative/video/services/EditorMediaUpload';

export type EnhanceMode = Exclude<IndiiAudioEnhance['mode'], 'off'>;

export interface EnhanceResult {
    audioEnhance: IndiiAudioEnhance;
    engine: 'ffmpeg' | 'web-audio';
}

interface DesktopMediaBridge {
    enhanceAudio?: (input: { wav: ArrayBuffer; mode: EnhanceMode; noiseReduction: number }) => Promise<{ data: ArrayBuffer; contentType: string }>;
}

const desktopBridge = (): DesktopMediaBridge | undefined =>
    (window as unknown as { electronAPI?: { media?: DesktopMediaBridge } }).electronAPI?.media;

/** FFmpeg filter chain for a mode; exported for the main-process handler and tests. */
export function ffmpegEnhanceFilter(mode: EnhanceMode, noiseReduction: number): string {
    const nr = Math.round(6 + Math.max(0, Math.min(1, noiseReduction)) * 30); // afftdn nr: 6–36 dB
    const parts = ['highpass=f=80'];
    if (noiseReduction > 0) parts.push(`afftdn=nr=${nr}:nf=-30:tn=1`);
    if (mode === 'extended') {
        parts.push('equalizer=f=3000:t=q:w=1:g=3', 'acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=2');
    }
    parts.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    return parts.join(',');
}

async function processWithWebAudio(samples: Float32Array, sampleRate: number, mode: EnhanceMode, noiseReduction: number): Promise<Float32Array> {
    const context = new OfflineAudioContext(1, samples.length, sampleRate);
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    const highpass = context.createBiquadFilter();
    highpass.type = 'highpass';
    highpass.frequency.value = 80;
    let node: AudioNode = highpass;
    source.connect(highpass);
    if (mode === 'extended') {
        const presence = context.createBiquadFilter();
        presence.type = 'peaking';
        presence.frequency.value = 3000;
        presence.gain.value = 3;
        const compressor = context.createDynamicsCompressor();
        compressor.threshold.value = -20;
        compressor.ratio.value = 3;
        compressor.attack.value = 0.005;
        compressor.release.value = 0.08;
        node.connect(presence);
        presence.connect(compressor);
        node = compressor;
    }
    node.connect(context.destination);
    source.start();
    const rendered = (await context.startRendering()).getChannelData(0);
    const out = new Float32Array(rendered);

    // Downward expander: attenuate 10 ms windows below the noise floor + margin.
    if (noiseReduction > 0) {
        const win = Math.round(sampleRate * 0.01);
        const levels: number[] = [];
        for (let i = 0; i < out.length; i += win) {
            let sum = 0;
            for (let j = i; j < Math.min(out.length, i + win); j += 1) sum += out[j]! * out[j]!;
            levels.push(Math.sqrt(sum / win));
        }
        const sorted = [...levels].sort((a, b) => a - b);
        const floor = sorted[Math.floor(sorted.length * 0.15)] ?? 0;
        const gate = floor * (2 + noiseReduction * 4);
        const reduction = 1 - Math.min(0.95, noiseReduction);
        let gain = 1;
        levels.forEach((level, index) => {
            const target = level < gate ? reduction : 1;
            for (let j = index * win; j < Math.min(out.length, (index + 1) * win); j += 1) {
                gain += (target - gain) * 0.02; // smooth to avoid clicks
                out[j] = out[j]! * gain;
            }
        });
    }

    // Normalize RMS of voiced audio toward about -18 dBFS, peak-limited at -1 dBFS.
    let sum = 0;
    let peak = 0;
    for (const v of out) { sum += v * v; peak = Math.max(peak, Math.abs(v)); }
    const rms = Math.sqrt(sum / Math.max(1, out.length));
    if (rms > 0) {
        const gain = Math.min(10 ** (-18 / 20) / rms, peak > 0 ? 0.89 / peak : 1);
        for (let i = 0; i < out.length; i += 1) out[i] = out[i]! * gain;
    }
    return out;
}

export async function enhanceClipAudio(src: string, mode: EnhanceMode, noiseReduction: number, signal?: AbortSignal): Promise<EnhanceResult> {
    const decoded = await decodeMonoAudio(src, signal);
    const strength = Math.max(0, Math.min(1, noiseReduction));
    const bridge = desktopBridge();
    let blob: Blob;
    let engine: EnhanceResult['engine'];
    if (bridge?.enhanceAudio) {
        const wav = await encodeWav(decoded.samples, decoded.sampleRate).arrayBuffer();
        const processed = await bridge.enhanceAudio({ wav, mode, noiseReduction: strength });
        blob = new Blob([processed.data], { type: processed.contentType });
        engine = 'ffmpeg';
    } else {
        // Web path: 32 kHz keeps a 25-minute clip under the 100 MB audio upload limit.
        const rate = Math.min(decoded.sampleRate, 32_000);
        const { resampleMono } = await import('@/modules/creative/video/services/EditorMediaUpload');
        const samples = resampleMono(decoded.samples, decoded.sampleRate, rate);
        blob = encodeWav(await processWithWebAudio(samples, rate, mode, strength), rate);
        engine = 'web-audio';
    }
    if (signal?.aborted) throw new Error('Enhancement stopped.');
    const uploaded = await uploadEditorMedia(blob, 'enhanced-audio');
    return {
        engine,
        audioEnhance: { mode, noiseReduction: strength, processedAudioSrc: uploaded.url, processedFromSrc: src },
    };
}
