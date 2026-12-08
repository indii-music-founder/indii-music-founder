import { beforeEach, describe, expect, it, vi } from 'vitest';

const handlers = new Map<string, (...args: unknown[]) => unknown>();
const sources = [
    { id: 'screen:1:0', name: 'Entire screen', display_id: '1', thumbnail: { isEmpty: () => true, toDataURL: () => '' } },
    { id: 'window:42:0', name: 'Notes', display_id: '', thumbnail: { isEmpty: () => true, toDataURL: () => '' } },
];

vi.mock('electron', () => ({
    ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => handlers.set(channel, fn) },
    desktopCapturer: { getSources: vi.fn(async () => sources) },
    screen: {
        getAllDisplays: () => [{ id: 1, bounds: { x: 0, y: 0, width: 1000, height: 500 } }],
        getPrimaryDisplay: () => ({ id: 1, bounds: { x: 0, y: 0, width: 1000, height: 500 } }),
        getCursorScreenPoint: () => ({ x: 250, y: 125 }),
    },
    webContents: { fromFrame: (frame: unknown) => frame },
}));
vi.mock('electron-log', () => ({ default: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock('ffmpeg-static', () => ({ default: '/bin/ffmpeg' }));
vi.mock('../utils/ipc-security', () => ({ validateSender: vi.fn() }));

import { configureDisplayCapture, enhanceFilter, registerRecorderHandlers } from './recorder';

const event = {};

describe('recorder IPC', () => {
    beforeEach(() => {
        handlers.clear();
        registerRecorderHandlers();
    });

    it('lists screens and windows with their kind', async () => {
        const list = await handlers.get('recorder:list-sources')!(event) as Array<{ id: string; kind: string }>;
        expect(list.map(s => [s.id, s.kind])).toEqual([['screen:1:0', 'screen'], ['window:42:0', 'window']]);
    });

    it('captures only the chosen source, only for a trusted renderer, with loopback when asked', async () => {
        let handler!: (request: { frame: unknown; audioRequested: boolean }, callback: (value: unknown) => void) => void;
        const session = { setDisplayMediaRequestHandler: (fn: typeof handler) => { handler = fn; } };
        const trusted = { id: 'studio' };
        configureDisplayCapture(session as never, contents => (contents as unknown) === trusted);

        const ask = (frame: unknown, audioRequested: boolean) => new Promise(resolve => handler({ frame, audioRequested }, resolve));
        await handlers.get('recorder:select-source')!(event, { id: 'screen:1:0', captureAudio: true });

        expect(await ask({ id: 'other' }, true)).toEqual({});
        expect(await ask(trusted, true)).toEqual({ video: sources[0], audio: 'loopback' });
        expect(await ask(trusted, false)).toEqual({ video: sources[0] });
        await expect(handlers.get('recorder:select-source')!(event, { id: 'screen:9:0', captureAudio: false })).rejects.toThrow(/no longer available/);
    });

    it('records the pointer as fractions of the captured display', async () => {
        vi.useFakeTimers();
        await handlers.get('recorder:select-source')!(event, { id: 'screen:1:0', captureAudio: false });
        expect(await handlers.get('recorder:cursor-start')!(event)).toEqual({ tracking: true });
        vi.advanceTimersByTime(100);
        const { samples } = await handlers.get('recorder:cursor-stop')!(event) as { samples: Array<{ x: number; y: number }> };
        vi.useRealTimers();
        expect(samples.length).toBeGreaterThanOrEqual(2);
        expect(samples[0]).toMatchObject({ x: 0.25, y: 0.25 });
    });

    it('does not track the pointer for a single window', async () => {
        await handlers.get('recorder:select-source')!(event, { id: 'window:42:0', captureAudio: false });
        expect(await handlers.get('recorder:cursor-start')!(event)).toEqual({ tracking: false });
    });

    it('builds the voice chain for each mode', () => {
        expect(enhanceFilter('minimal', 0)).toBe('highpass=f=80,loudnorm=I=-16:TP=-1.5:LRA=11');
        expect(enhanceFilter('extended', 1)).toBe('highpass=f=80,afftdn=nr=36:nf=-30:tn=1,equalizer=f=3000:t=q:w=1:g=3,acompressor=threshold=-20dB:ratio=3:attack=5:release=80:makeup=2,loudnorm=I=-16:TP=-1.5:LRA=11');
    });
});
