/**
 * Recorder and media-processing IPC for the Video Studio (ISSUE-1837,
 * ISSUE-1841, ISSUE-1843).
 *
 * - recorder:list-sources / recorder:select-source — the user picks a screen
 *   or window in the Studio; getDisplayMedia then captures exactly that source
 *   (with computer sound via loopback when asked). Nothing is captured until
 *   the renderer starts a recording, and only the trusted Studio renderer may
 *   request it.
 * - recorder:cursor-start / recorder:cursor-stop — pointer samples while
 *   recording a full screen, as fractions of that display.
 * - media:enhance-audio — FFmpeg voice chain on a WAV the renderer decoded.
 */
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import log from 'electron-log';
import { desktopCapturer, ipcMain, screen, webContents as WebContents, type Session } from 'electron';
import ffmpegStatic from 'ffmpeg-static';
import { z } from 'zod';

import { validateSender } from '../utils/ipc-security';

interface SelectedSource { id: string; displayId?: string; captureAudio: boolean }

let selected: SelectedSource | null = null;
let cursorTimer: ReturnType<typeof setInterval> | null = null;
let cursorSamples: Array<{ tMs: number; x: number; y: number }> = [];
let cursorStartedAt = 0;
let cursorDisplay: Electron.Rectangle | null = null;

const MAX_CURSOR_SAMPLES = 30 * 60 * 120; // two hours at 30 Hz
const MAX_ENHANCE_BYTES = 400 * 1024 * 1024;

const ffmpegBinary = (): string =>
    ((ffmpegStatic as unknown as string) || 'ffmpeg').replace('app.asar', 'app.asar.unpacked');

const SelectSchema = z.object({
    id: z.string().min(1).max(200),
    captureAudio: z.boolean(),
}).strict();

const EnhanceSchema = z.object({
    wav: z.instanceof(ArrayBuffer).or(z.instanceof(Uint8Array)),
    mode: z.enum(['minimal', 'extended']),
    noiseReduction: z.number().min(0).max(1),
}).strict();

/** Same chain as the renderer's `ffmpegEnhanceFilter` (kept in sync by test). */
export function enhanceFilter(mode: 'minimal' | 'extended', noiseReduction: number): string {
    const nr = Math.round(6 + Math.max(0, Math.min(1, noiseReduction)) * 30);
    const parts = ['highpass=f=80'];
    if (noiseReduction > 0) parts.push(`afftdn=nr=${nr}:nf=-30:tn=1`);
    if (mode === 'extended') {
        parts.push('equalizer=f=3000:t=q:w=1:g=3', 'acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=2');
    }
    parts.push('loudnorm=I=-16:TP=-1.5:LRA=11');
    return parts.join(',');
}

const runFfmpeg = (args: string[], timeoutMs = 10 * 60 * 1000): Promise<void> => new Promise((resolve, reject) => {
    const child = spawn(ffmpegBinary(), args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('Audio processing timed out.')); }, timeoutMs);
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-8000); });
    child.on('error', error => { clearTimeout(timer); reject(error); });
    child.on('close', code => {
        clearTimeout(timer);
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg exited ${code}: ${stderr.trim().slice(-600)}`));
    });
});

/**
 * Route getDisplayMedia to the source the user chose in the Studio. Called for
 * every session the Studio renderer uses (configureSecurity).
 */
export function configureDisplayCapture(session: Session, isTrusted: (contents: Electron.WebContents | null) => boolean): void {
    session.setDisplayMediaRequestHandler((request, callback) => {
        const contents = request.frame ? WebContents.fromFrame(request.frame) ?? null : null;
        if (!isTrusted(contents) || !selected) {
            log.warn('[Recorder] Display capture refused: no trusted request or no chosen source.');
            callback({});
            return;
        }
        const choice = selected;
        void desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } })
            .then(sources => {
                const source = sources.find(candidate => candidate.id === choice.id);
                if (!source) { callback({}); return; }
                callback(choice.captureAudio && request.audioRequested ? { video: source, audio: 'loopback' } : { video: source });
            })
            .catch(error => {
                log.error('[Recorder] Could not list capture sources:', error);
                callback({});
            });
    });
}

export function registerRecorderHandlers(): void {
    ipcMain.handle('recorder:list-sources', async event => {
        validateSender(event);
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: false });
        return sources.map(source => ({
            id: source.id,
            name: source.name,
            kind: source.id.startsWith('screen:') ? 'screen' : 'window',
            displayId: source.display_id || undefined,
            thumbnail: source.thumbnail.isEmpty() ? null : source.thumbnail.toDataURL(),
        }));
    });

    ipcMain.handle('recorder:select-source', async (event, raw: unknown) => {
        validateSender(event);
        const input = SelectSchema.parse(raw);
        const sources = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        const source = sources.find(candidate => candidate.id === input.id);
        if (!source) throw new Error('That screen or window is no longer available.');
        selected = { id: source.id, displayId: source.display_id || undefined, captureAudio: input.captureAudio };
        return { ok: true };
    });

    ipcMain.handle('recorder:cursor-start', async event => {
        validateSender(event);
        if (cursorTimer) clearInterval(cursorTimer);
        cursorSamples = [];
        cursorDisplay = null;
        if (selected?.id.startsWith('screen:')) {
            const displays = screen.getAllDisplays();
            cursorDisplay = (displays.find(display => String(display.id) === selected?.displayId) ?? screen.getPrimaryDisplay()).bounds;
        }
        if (!cursorDisplay) return { tracking: false };
        cursorStartedAt = Date.now();
        cursorTimer = setInterval(() => {
            if (!cursorDisplay || cursorSamples.length >= MAX_CURSOR_SAMPLES) return;
            const point = screen.getCursorScreenPoint();
            cursorSamples.push({
                tMs: Date.now() - cursorStartedAt,
                x: (point.x - cursorDisplay.x) / cursorDisplay.width,
                y: (point.y - cursorDisplay.y) / cursorDisplay.height,
            });
        }, 33);
        return { tracking: true };
    });

    ipcMain.handle('recorder:cursor-stop', async event => {
        validateSender(event);
        if (cursorTimer) clearInterval(cursorTimer);
        cursorTimer = null;
        const samples = cursorSamples;
        cursorSamples = [];
        return { samples };
    });

    // MediaRecorder WebM has no seek index or duration; a stream-copy remux adds both
    // so trims and seeks in preview and render are exact (ISSUE-1837).
    ipcMain.handle('media:finalize-recording', async (event, raw: unknown) => {
        validateSender(event);
        const input = z.object({ data: z.instanceof(ArrayBuffer).or(z.instanceof(Uint8Array)) }).strict().parse(raw);
        const bytes = input.data instanceof Uint8Array ? input.data : new Uint8Array(input.data);
        if (bytes.byteLength > MAX_ENHANCE_BYTES) throw new Error('This recording is too large to finalize in one pass.');
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'indii-take-'));
        const inputPath = path.join(dir, 'in.webm');
        const outputPath = path.join(dir, 'out.webm');
        try {
            await fs.writeFile(inputPath, bytes);
            await runFfmpeg(['-hide_banner', '-y', '-i', inputPath, '-c', 'copy', outputPath]);
            const out = await fs.readFile(outputPath);
            return { data: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength), contentType: 'video/webm' };
        } finally {
            await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
    });

    ipcMain.handle('media:enhance-audio', async (event, raw: unknown) => {
        validateSender(event);
        const input = EnhanceSchema.parse(raw);
        const bytes = input.wav instanceof Uint8Array ? input.wav : new Uint8Array(input.wav);
        if (bytes.byteLength > MAX_ENHANCE_BYTES) throw new Error('This audio is too long to process in one pass.');
        const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'indii-enhance-'));
        const inputPath = path.join(dir, 'in.wav');
        const outputPath = path.join(dir, 'out.m4a');
        try {
            await fs.writeFile(inputPath, bytes);
            await runFfmpeg(['-hide_banner', '-y', '-i', inputPath, '-af', enhanceFilter(input.mode, input.noiseReduction), '-ar', '48000', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', outputPath]);
            const out = await fs.readFile(outputPath);
            return { data: out.buffer.slice(out.byteOffset, out.byteOffset + out.byteLength), contentType: 'audio/mp4' };
        } finally {
            await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
        }
    });
}
