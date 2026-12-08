import { describe, expect, it, vi } from 'vitest';

vi.mock('@/services/firebase', () => ({ auth: { currentUser: null }, db: {}, storage: {}, functions: {} }));

import { ffmpegEnhanceFilter } from '@/modules/creative/video/services/AudioEnhanceService';
import { encodeWavBuffer, resampleMono } from '@/modules/creative/video/services/EditorMediaUpload';
import { tightenWordEdges } from '@/modules/creative/video/services/TranscriptionService';
import { scriptScenes } from '@/modules/creative/video/recorder/script';
import { placeTakeOnTimeline } from '@/modules/creative/video/editing/takes';
import type { VideoProject } from '@/modules/creative/video/store/videoEditorTypes';

describe('voice enhancement chain', () => {
    it('matches the desktop handler’s FFmpeg chain', () => {
        expect(ffmpegEnhanceFilter('minimal', 0)).toBe('highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11');
        expect(ffmpegEnhanceFilter('extended', 1)).toBe('highpass=f=80,afftdn=nr=36:nf=-30:tn=1,equalizer=f=3000:t=q:w=1:g=3,acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=2,loudnorm=I=-16:TP=-1.5:LRA=11');
    });
});

describe('audio helpers', () => {
    it('writes a valid 16-bit mono WAV header', () => {
        const view = new DataView(encodeWavBuffer(new Float32Array([0, 1, -1]), 16000));
        expect(String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))).toBe('RIFF');
        expect(view.getUint32(24, true)).toBe(16000);
        expect(view.getInt16(46, true)).toBe(32767);
        expect(view.getInt16(48, true)).toBe(-32768);
    });

    it('resamples by rate', () => {
        expect(resampleMono(new Float32Array(48000), 48000, 16000).length).toBe(16000);
    });

    it('moves word edges into nearby silence without crossing neighbors', () => {
        const rate = 16000;
        const samples = new Float32Array(rate); // 1 s
        for (let i = Math.round(0.3 * rate); i < Math.round(0.6 * rate); i += 1) samples[i] = 0.5; // speech 0.3–0.6 s
        const [word] = tightenWordEdges([{ text: 'hi', startUs: 250_000, endUs: 700_000 }], samples, rate);
        expect(word!.startUs).toBeLessThanOrEqual(300_000);
        expect(word!.endUs).toBeGreaterThanOrEqual(600_000);
        expect(word!.endUs).toBeGreaterThan(word!.startUs);
    });
});

describe('recorder', () => {
    it('splits a script into named scenes', () => {
        expect(scriptScenes('Intro:\nHello there\n\nNow the demo\n\nOutro:\nBye')).toEqual([
            { title: 'Intro', text: 'Hello there' },
            { title: 'Scene 2', text: 'Now the demo' },
            { title: 'Outro', text: 'Bye' },
        ]);
    });

    it('places a take as linked screen + picture-in-picture camera after existing recordings', () => {
        const project: VideoProject = { id: 'p', name: 'P', fps: 30, width: 1920, height: 1080, durationInFrames: 300, tracks: [], clips: [] };
        let n = 0;
        const take = {
            id: 't1', scene: 'Intro', takeIndex: 2, createdAt: '', durationSeconds: 4,
            screen: { url: 'https://x/s.webm', storageUri: 'gs://b/s.webm', width: 1920, height: 1080, hasAudio: true, cursorTrack: [{ tUs: 0, x: 0.5, y: 0.5 }] },
            camera: { url: 'https://x/c.webm', storageUri: 'gs://b/c.webm', width: 1280, height: 720, hasAudio: true },
        };
        const first = placeTakeOnTimeline({ ...project, takes: [take] }, take, () => `id${++n}`);
        const [screen, camera] = first.project.clips;
        expect(screen).toMatchObject({ type: 'video', startFrame: 0, durationInFrames: 120, sourceOutUs: 4_000_000, cursorStyle: { enabled: false } });
        expect(camera!.linkGroupId).toBe(screen!.linkGroupId);
        expect(camera!.x).toBeGreaterThan(0.7);
        expect(camera!.width).toBeCloseTo(0.24);
        expect(first.project.takes![0]!.linkGroupId).toBe(screen!.linkGroupId);
        const second = placeTakeOnTimeline(first.project, { ...take, id: 't2' }, () => `id${++n}`);
        expect(second.project.clips.at(-1)!.startFrame).toBe(120);
        expect(second.project.tracks.filter(t => t.name === 'Screen')).toHaveLength(1);
    });
});
