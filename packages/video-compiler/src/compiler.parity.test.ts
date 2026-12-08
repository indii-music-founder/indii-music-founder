/**
 * ISSUE-1838/1840/1841/1843/1845 — compiler output for effect clips, color
 * adjustment, spoken-word captions, cursor rings and enhanced audio.
 * Pure string assertions: no browser, no media.
 */
import { describe, expect, it } from 'vitest';

import type { IndiiVideoClip, IndiiVideoProject } from '@indii/shared';
import { colorAdjustToCss, compileProjectToHyperFrames, effectiveAudioSrc } from './compiler.js';

const project = (clips: IndiiVideoClip[], extraTracks: IndiiVideoProject['tracks'] = []): IndiiVideoProject => ({
    id: 'parity', name: 'Parity', fps: 30, width: 1920, height: 1080, durationInFrames: 300,
    tracks: [
        { id: 'v', name: 'Video', type: 'video' },
        { id: 'fx', name: 'Effects', type: 'effect' },
        { id: 'cap', name: 'Captions', type: 'text' },
        ...extraTracks,
    ],
    clips,
});

const video = (overrides: Partial<IndiiVideoClip> = {}): IndiiVideoClip => ({
    id: 'cam', type: 'video', name: 'Camera', src: 'https://example.test/cam.mp4', trackId: 'v',
    startFrame: 0, durationInFrames: 300, sourceInUs: 0, sourceOutUs: 10_000_000, hasAudio: true,
    ...overrides,
});

const effect = (overrides: Partial<IndiiVideoClip>): IndiiVideoClip => ({
    id: 'fx1', type: 'effect', name: 'Effect', trackId: 'fx', startFrame: 30, durationInFrames: 60,
    x: 0.1, y: 0.2, width: 0.3, height: 0.25,
    ...overrides,
});

describe('effect clips', () => {
    it('renders a blur region with backdrop-filter inside a timed clip section', () => {
        const { html } = compileProjectToHyperFrames(project([video(), effect({ effect: { kind: 'blur', blurPx: 22 } })]));
        expect(html).toMatch(/id="el-fx1-clip"[^>]*class="clip"[^>]*data-start="1"[^>]*data-duration="2"/);
        expect(html).toContain('backdrop-filter:blur(22px)');
    });

    it('emits effects after media so blur and dimming sit on top', () => {
        const { html } = compileProjectToHyperFrames(project([effect({ effect: { kind: 'highlight' } }), video()]));
        expect(html.indexOf('el-cam-box')).toBeLessThan(html.indexOf('el-fx1-clip'));
        expect(html).toContain('box-shadow:0 0 0 9999px rgba(0,0,0,0.55)');
    });

    it('draws arrows in canvas pixels and rejects unsafe colors', () => {
        const { html } = compileProjectToHyperFrames(project([video(), effect({
            effect: { kind: 'arrow', color: 'red;background:url(x)', arrow: { fromX: 0.1, fromY: 0.1, toX: 0.5, toY: 0.5 } },
        })]));
        expect(html).toContain('<line x1="192.0" y1="108.0" x2="960.0" y2="540.0"');
        expect(html).not.toContain('url(x)');
        expect(html).toContain('stroke="#F5B13D"');
    });

    it('zooms the media of the clip under it toward the local focus point and back', () => {
        const { html } = compileProjectToHyperFrames(project([video(), effect({
            effect: { kind: 'zoom', zoom: { level: 2, focusX: 0.75, focusY: 0.25, easeSeconds: 0.5 } },
        })]));
        expect(html).toContain('tl.set("#el-cam-media", {"transformOrigin":"75.0% 25.0%"}, 1);');
        expect(html).toContain('tl.fromTo("#el-cam-media", { scale: 1 }, {"scale":2,"duration":0.5');
        expect(html).toContain('tl.to("#el-cam-media", {"scale":1,"duration":0.5,"ease":"power2.inOut"}, 2.5);');
        // The zoomed clip's frame clips the enlarged media.
        expect(html).toMatch(/id="el-cam-box"[^>]*overflow:hidden/);
        // Zoom has no element of its own.
        expect(html).not.toContain('id="el-fx1-clip"');
    });

    it('fails closed when an effect clip has no settings', () => {
        expect(() => compileProjectToHyperFrames(project([video(), effect({})]))).toThrow(/no effect settings/);
    });
});

describe('color adjustment', () => {
    it('maps -1..1 adjustments to CSS filters and clamps out-of-range values', () => {
        expect(colorAdjustToCss({ brightness: 0.5, contrast: -0.5, saturation: 5 })).toBe('brightness(1.300) contrast(0.700) saturate(2.000)');
        expect(colorAdjustToCss({})).toBe('');
        const { html } = compileProjectToHyperFrames(project([video({ colorAdjust: { saturation: -1 } })]));
        expect(html).toContain('filter:saturate(0.000)');
    });
});

describe('spoken-word captions', () => {
    it('renders one span per word and highlights each word at its spoken frame', () => {
        const caption: IndiiVideoClip = {
            id: 'cap1', type: 'text', name: 'Caption', trackId: 'cap', startFrame: 60, durationInFrames: 60,
            text: 'hello world', textColor: '#ffffff',
            captionWords: [{ text: 'hello', startFrame: 0, endFrame: 15 }, { text: 'world', startFrame: 15, endFrame: 45 }],
            captionStyle: { accentColor: '#ff0000', futureColor: '#999999' },
        };
        const { html } = compileProjectToHyperFrames(project([video(), caption]));
        expect(html).toContain('id="el-cap1-cw0"');
        expect(html).toContain('>world</span>');
        expect(html).toContain('tl.set("#el-cap1-cw1", {"color":"#999999","backgroundColor":"transparent"}, 2);');
        expect(html).toContain('tl.set("#el-cap1-cw1", {"color":"#ff0000"}, 2.5);');
        expect(html).toContain('tl.set("#el-cap1-cw1", {"color":"#ffffff","backgroundColor":"transparent"}, 3.5);');
    });
});

describe('cursor ring', () => {
    it('follows recorded samples mapped from source time to the timeline', () => {
        const clip = video({
            sourceInUs: 1_000_000, sourceOutUs: 11_000_000,
            cursorStyle: { enabled: true, size: 54 },
            cursorTrack: [
                { tUs: 500_000, x: 0, y: 0 }, // before the trimmed window: dropped
                { tUs: 1_000_000, x: 0.1, y: 0.2 },
                { tUs: 1_050_000, x: 0.15, y: 0.2 }, // under 100 ms after the last kept sample: dropped
                { tUs: 2_000_000, x: 0.5, y: 0.5 },
            ],
        });
        const { html } = compileProjectToHyperFrames(project([clip]));
        expect(html).toContain('id="el-cam-cursor"');
        expect(html).toContain('tl.set("#el-cam-cursor", {"left":"10.00%","top":"20.00%"}, 0);');
        expect(html).toContain('tl.to("#el-cam-cursor", {"left":"50.00%","top":"50.00%","duration":1,"ease":"none"}, 0);');
        expect(html).not.toContain('"left":"15.00%"');
    });

    it('is off unless enabled', () => {
        const { html } = compileProjectToHyperFrames(project([video({ cursorTrack: [{ tUs: 0, x: 0.5, y: 0.5 }] })]));
        expect(html).not.toContain('-cursor');
    });
});

describe('enhanced audio', () => {
    it('uses the processed audio only while it was made from the current media', () => {
        const fresh = video({ audioEnhance: { mode: 'extended', processedAudioSrc: 'https://example.test/clean.wav', processedFromSrc: 'https://example.test/cam.mp4' } });
        expect(effectiveAudioSrc(fresh)).toBe('https://example.test/clean.wav');
        const { html } = compileProjectToHyperFrames(project([fresh]));
        expect(html).toMatch(/<audio id="el-cam-audio"[^>]*src="https:\/\/example.test\/clean.wav"/);

        const stale = video({ audioEnhance: { mode: 'extended', processedAudioSrc: 'https://example.test/clean.wav', processedFromSrc: 'https://example.test/old.mp4' } });
        expect(effectiveAudioSrc(stale)).toBe('https://example.test/cam.mp4');
        const off = video({ audioEnhance: { mode: 'off', processedAudioSrc: 'https://example.test/clean.wav', processedFromSrc: 'https://example.test/cam.mp4' } });
        expect(effectiveAudioSrc(off)).toBe('https://example.test/cam.mp4');
    });
});
