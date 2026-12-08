import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import {
    VIDEO_AD_PASS_THRESHOLD,
    VIDEO_AD_MAX_OUTPUT_TOKENS,
    normalizeRubricScore,
    scoreKeyframesWithGemini,
    evaluateVariantWithAutoRedo,
    mergeScorecardReportResults,
    captureHtmlKeyframes,
} from './score-ads-gemini.mjs';

test('normalizeRubricScore clamps dimension scores, enforces >= 9.0 pass gate, and bounds refinementPatch', () => {
    const normalized = normalizeRubricScore({
        firstTwoSecondHook: 11.4,
        mobileLegibility: -1.2,
        safeZoneIntegrity: 8.6,
        audioVisualPacing: 8.8,
        brandAlignment: 8.9,
        overallScore: 8.74,
        overallPass: true,
        gapsFound: 'CTA slightly near bottom chrome.',
        refinementPatch: {
            fontScaleMultiplier: 1.8,
            extraSafeMarginPct: 0.25,
            headlineOverride: '  DROP FRIDAY  ',
            ctaOverride: '  STREAM NOW  ',
        },
    });

    assert.equal(normalized.firstTwoSecondHook, 10);
    assert.equal(normalized.mobileLegibility, 0);
    assert.equal(normalized.overallScore, 8.7);
    assert.equal(normalized.overallPass, false);
    assert.deepEqual(normalized.refinementPatch, {
        fontScaleMultiplier: 1.25,
        extraSafeMarginPct: 0.1,
        headlineOverride: 'DROP FRIDAY',
        ctaOverride: 'STREAM NOW',
    });

    const passing = normalizeRubricScore({
        firstTwoSecondHook: 9.5,
        mobileLegibility: 9.4,
        safeZoneIntegrity: 9.6,
        audioVisualPacing: 9.2,
        brandAlignment: 9.3,
        overallScore: 9.4,
        overallPass: false,
        gapsFound: 'None',
    });
    assert.equal(passing.overallScore >= VIDEO_AD_PASS_THRESHOLD, true);
    assert.equal(passing.overallPass, true);
});

test('evaluateVariantWithAutoRedo approves >= 9.0 immediately, refines 8.6 -> 9.4, and restores snapshot on regression', async () => {
    // 1) Immediate pass
    const passImmediate = await evaluateVariantWithAutoRedo({
        variantId: 'cut_9x16_15s',
        captureKeyframes: async () => [{ checkpointSec: 0.5, base64: 'frame0' }],
        scoreKeyframes: async () =>
            normalizeRubricScore({
                firstTwoSecondHook: 9.4,
                mobileLegibility: 9.3,
                safeZoneIntegrity: 9.5,
                audioVisualPacing: 9.1,
                brandAlignment: 9.2,
                overallScore: 9.3,
                overallPass: true,
                gapsFound: 'None',
            }),
        recompileVariant: async () => {
            throw new Error('Should not recompile when attempt 0 passes');
        },
        takeSnapshot: () => ({ html: 'a' }),
        restoreSnapshot: () => {
            throw new Error('Should not restore when attempt 0 passes');
        },
    });

    assert.equal(passImmediate.approved, true);
    assert.equal(passImmediate.attemptsUsed, 0);
    assert.equal(passImmediate.discardedForRegression, false);
    assert.equal(passImmediate.bestScore.overallScore, 9.3);

    // 2) Auto-refinement 8.4 -> 8.8 -> 9.4 merges Jev initialPatch + attempt patches cumulatively
    let callCount = 0;
    const patchesSeen = [];
    const refinedPass = await evaluateVariantWithAutoRedo({
        variantId: 'cut_1x1_15s',
        initialPatch: { headlineOverride: 'SHORT JEV HOOK' },
        captureKeyframes: async () => [{ checkpointSec: 0.5, base64: `frame-${callCount}` }],
        scoreKeyframes: async () => {
            callCount += 1;
            if (callCount === 1) {
                return normalizeRubricScore({
                    firstTwoSecondHook: 8.8,
                    mobileLegibility: 8.2,
                    safeZoneIntegrity: 8.5,
                    audioVisualPacing: 8.9,
                    brandAlignment: 8.6,
                    overallScore: 8.4,
                    overallPass: false,
                    gapsFound: 'Headline crowds top margin.',
                    refinementPatch: { extraSafeMarginPct: 0.04 },
                });
            }
            if (callCount === 2) {
                return normalizeRubricScore({
                    firstTwoSecondHook: 9.0,
                    mobileLegibility: 8.7,
                    safeZoneIntegrity: 8.9,
                    audioVisualPacing: 8.9,
                    brandAlignment: 8.8,
                    overallScore: 8.8,
                    overallPass: false,
                    gapsFound: 'Slightly tighten font scale.',
                    refinementPatch: { fontScaleMultiplier: 0.9 },
                });
            }
            return normalizeRubricScore({
                firstTwoSecondHook: 9.5,
                mobileLegibility: 9.4,
                safeZoneIntegrity: 9.6,
                audioVisualPacing: 9.3,
                brandAlignment: 9.4,
                overallScore: 9.4,
                overallPass: true,
                gapsFound: 'None',
            });
        },
        recompileVariant: async (cumulativePatch) => {
            patchesSeen.push(cumulativePatch);
        },
        takeSnapshot: () => ({ html: `snap-${callCount}` }),
        restoreSnapshot: () => {
            throw new Error('Should not rollback on improving refinement');
        },
    });

    assert.equal(refinedPass.approved, true);
    assert.equal(refinedPass.attemptsUsed, 2);
    assert.equal(patchesSeen.length, 2);
    assert.deepEqual(patchesSeen[0], {
        headlineOverride: 'SHORT JEV HOOK',
        extraSafeMarginPct: 0.04,
    });
    assert.deepEqual(patchesSeen[1], {
        headlineOverride: 'SHORT JEV HOOK',
        extraSafeMarginPct: 0.04,
        fontScaleMultiplier: 0.9,
    });
    assert.equal(refinedPass.bestScore.overallScore, 9.4);

    // 2b) mergeScorecardReportResults preserves sibling variants on --variant single-cut run
    const mergedReport = mergeScorecardReportResults(
        [{ variantId: 'v1' }, { variantId: 'v2' }, { variantId: 'v3' }],
        new Map([
            ['v1', { variantId: 'v1', approved: true, bestScore: { overallScore: 9.2 } }],
            ['v2', { variantId: 'v2', approved: false, bestScore: { overallScore: 8.3 } }],
            ['v3', { variantId: 'v3', approved: true, bestScore: { overallScore: 9.1 } }],
        ]),
        new Map([['v2', { variantId: 'v2', approved: true, bestScore: { overallScore: 9.4 } }]]),
    );
    assert.equal(mergedReport.length, 3);
    assert.deepEqual(
        mergedReport.map((r) => [r.variantId, r.bestScore.overallScore]),
        [
            ['v1', 9.2],
            ['v2', 9.4],
            ['v3', 9.1],
        ],
    );

    // 3) Regression rollback 8.7 -> 8.1
    let regressionRound = 0;
    let restoredSnapshot = null;
    const regressed = await evaluateVariantWithAutoRedo({
        variantId: 'cut_4x5_15s',
        captureKeyframes: async () => [{ checkpointSec: 0.5, base64: `reg-${regressionRound}` }],
        scoreKeyframes: async () => {
            regressionRound += 1;
            const scoreVal = regressionRound === 1 ? 8.7 : 8.1;
            return normalizeRubricScore({
                firstTwoSecondHook: scoreVal,
                mobileLegibility: scoreVal,
                safeZoneIntegrity: scoreVal,
                audioVisualPacing: scoreVal,
                brandAlignment: scoreVal,
                overallScore: scoreVal,
                overallPass: false,
                gapsFound: regressionRound === 1 ? 'Needs margin adjustment' : 'Got worse',
                refinementPatch: { extraSafeMarginPct: 0.05 },
            });
        },
        recompileVariant: async () => {},
        takeSnapshot: () => ({ round: regressionRound }),
        restoreSnapshot: (snap) => {
            restoredSnapshot = snap;
        },
    });

    assert.equal(regressed.approved, false);
    assert.equal(regressed.discardedForRegression, true);
    assert.equal(regressed.bestScore.overallScore, 8.7);
    assert.deepEqual(restoredSnapshot, { round: 0 });
});

test('captureHtmlKeyframes renders a real HTML frame with Playwright and extracts valid PNG base64 buffers', async () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'indii-kf-test-'));
    const htmlPath = path.join(tmpDir, 'index.html');
    const outKeyframeDir = path.join(tmpDir, 'keyframes');
    const sampleVidPath = path.join(tmpDir, 'two-tone.mp4');
    const { execFileSync } = await import('node:child_process');
    // 0.0s..0.2s bright green, 0.2s..0.4s bright red (total duration ~0.4s)
    execFileSync(
        'ffmpeg',
        [
            '-y',
            '-f', 'lavfi', '-i', 'color=c=#00ff00:s=64x64:r=20:d=0.2',
            '-f', 'lavfi', '-i', 'color=c=#ff0000:s=64x64:r=20:d=0.2',
            '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0[v]',
            '-map', '[v]', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast',
            sampleVidPath,
        ],
        { stdio: 'ignore' },
    );

    fs.writeFileSync(
        htmlPath,
        `<!doctype html>
<html>
<body style="margin:0;background:#0b0d12;color:#ffe135;display:flex;align-items:center;justify-content:center;height:100vh;font-family:sans-serif;">
  <div id="el-v1-box" style="position:absolute;inset:0;background:#102030;"><video id="el-v1-media" data-start="0" data-duration="0.2"></video></div>
  <div id="el-v2-box" style="position:absolute;inset:0;background:#301020;"><video id="el-v2-media" src="./two-tone.mp4" muted playsinline preload="auto" data-start="0.2" data-duration="2.0" style="width:100%;height:100%;object-fit:cover;"></video></div>
  <h1 id="title" style="position:relative;z-index:2;">INDII TEST HOOK</h1>
</body>
</html>`,
        'utf8',
    );

    try {
        // At 0.1s v1-box is active; at 0.25s v2-box is at clipOffset=0.05s (green);
        // at 0.65s clipOffset=0.45s > 0.4s duration: modulo wrap would rewind to 0.05s (green),
        // whereas clamping to end-of-source holds the final red frame (0.35s)!
        const frames = await captureHtmlKeyframes({
            htmlPath,
            width: 160,
            height: 120,
            checkpointsSec: [0.1, 0.25, 0.65],
            outKeyframeDir,
        });

        assert.equal(frames.length, 3);
        for (const frame of frames) {
            assert.equal(frame.mimeType, 'image/png');
            assert.equal(frame.base64.startsWith('iVBORw0KGgo'), true);
            assert.ok(frame.base64.length > 200);
            assert.ok(frame.savedPath && fs.existsSync(frame.savedPath));
        }
        assert.notEqual(frames[0].base64, frames[1].base64, 'Expected <video data-start/data-duration> wrapper switch between 0.1s and 0.25s');
        assert.notEqual(frames[1].base64, frames[2].base64, 'Expected non-looping <video> past source duration (0.65s) to hold red end frame rather than wrapping to green start frame');
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});

test('scoreKeyframesWithGemini sends maxOutputTokens: 4096 on Vertex AI and parses fenced JSON past thought parts', async () => {
    assert.equal(VIDEO_AD_MAX_OUTPUT_TOKENS, 4096);
    const originalFetch = globalThis.fetch;
    let capturedUrl = '';
    let capturedBody = null;

    globalThis.fetch = async (url, init) => {
        capturedUrl = String(url);
        capturedBody = JSON.parse(String(init?.body ?? '{}'));
        return new Response(
            JSON.stringify({
                candidates: [
                    {
                        content: {
                            parts: [
                                { thought: true, text: 'Internal reasoning...' },
                                {
                                    text: '```json\n{"firstTwoSecondHook":9.6,"mobileLegibility":9.3,"safeZoneIntegrity":9.5,"audioVisualPacing":9.2,"brandAlignment":9.4,"overallScore":9.4,"overallPass":true,"gapsFound":"None"}\n```',
                                },
                            ],
                        },
                    },
                ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
    };

    try {
        const result = await scoreKeyframesWithGemini({
            vertexProject: 'indii-music-founder',
            vertexLocation: 'global',
            vertexAccessToken: 'MOCK_KEY_DO_NOT_USE',
            model: 'gemini-4-neon',
            prompt: 'Evaluate cut',
            frames: [{ checkpointSec: 0.5, mimeType: 'image/png', base64: 'iVBORw0KGgo=' }],
        });

        assert.equal(
            capturedUrl,
            'https://aiplatform.googleapis.com/v1/projects/indii-music-founder/locations/global/publishers/google/models/gemini-4-neon:generateContent',
        );
        assert.equal(capturedBody.generationConfig.maxOutputTokens, 4096);
        assert.equal(capturedBody.generationConfig.temperature, 1.0);
        assert.equal(result.overallScore, 9.4);
        assert.equal(result.overallPass, true);

        // Permanent 4xx Vertex failure must fail immediately with 0 retries
        let forbiddenCalls = 0;
        globalThis.fetch = async () => {
            forbiddenCalls += 1;
            return new Response('{"error":{"code":403,"message":"Permission denied"}}', {
                status: 403,
                headers: { 'Content-Type': 'application/json' },
            });
        };
        await assert.rejects(
            () =>
                scoreKeyframesWithGemini({
                    vertexProject: 'indii-music-founder',
                    vertexLocation: 'global',
                    vertexAccessToken: 'MOCK_KEY_DO_NOT_USE',
                    model: 'gemini-4-neon',
                    prompt: 'Evaluate cut',
                    frames: [{ checkpointSec: 0.5, mimeType: 'image/png', base64: 'iVBORw0KGgo=' }],
                }),
            /request failed \(403\)/,
        );
        assert.equal(forbiddenCalls, 1, 'Expected permanent HTTP 403 to throw on first attempt without backoff');
    } finally {
        globalThis.fetch = originalFetch;
    }
});

test('single-source video cuts cleanly into vertical (9:16/4:5), square (1:1), and horizontal (16:9) in both cover+focalPoint and contain-card modes', async () => {
    const { compileAdMatrixProjects, compileAdMatrixVariant, compileProjectToHyperFrames } = await import(
        '../packages/video-compiler/dist/index.js'
    );

    // 1) contain-card mode: 16:9 walkthrough stays full-bleed on 16:9 and uncropped 16:9 card on 9:16/4:5/1:1
    const cardVariants = compileAdMatrixProjects({
        campaignId: 'single_src_card',
        title: 'Studio Walkthrough',
        brandOrArtistName: 'indii.music',
        hookHeadline: 'Turn 1 track into a music video + 4 ad cuts.',
        ctaText: 'Launch free at indii.music',
        verticalFootageUrl: 'https://cdn.indii.music/walkthrough-16x9.mp4',
        reframeMode: 'contain-card',
        shapes: ['9:16', '1:1', '4:5', '16:9'],
        durations: [15],
    });
    assert.equal(cardVariants.length, 4);

    for (const v of cardVariants) {
        const footage = v.project.clips.find((c) => c.id.endsWith('_footage'));
        const hook = v.project.clips.find((c) => c.id.endsWith('_hook'));
        const cta = v.project.clips.find((c) => c.id.endsWith('_cta'));
        assert.equal(footage.src, 'https://cdn.indii.music/walkthrough-16x9.mp4');
        const html = compileProjectToHyperFrames(v.project).html;
        if (v.shape === '16:9') {
            assert.equal(footage.width, 1);
            assert.equal(footage.height, 1);
            assert.ok(html.includes('object-fit:cover;'));
        } else {
            assert.ok(footage.width < 1 && footage.height < 0.5);
            const cardPixelAspect = (footage.width * v.project.width) / (footage.height * v.project.height);
            assert.ok(
                Math.abs(cardPixelAspect - 16 / 9) < 0.005,
                `Expected exact 16:9 card on ${v.shape}, got ${cardPixelAspect.toFixed(4)}`,
            );
            assert.ok(html.includes('object-fit:contain;'));
            // Zero vertical overlap between hook -> footage card -> CTA
            assert.ok(hook.y + hook.height <= footage.y + 0.015);
            assert.ok(footage.y + footage.height <= cta.y + 0.005);
        }
        for (const match of html.matchAll(/(?:left|top|width|height):([0-9.]+)%/g)) {
            assert.ok(Number(match[1]) <= 100, `Expected <=100% in ${v.shape}, got ${match[0]}`);
        }
    }

    // 2) cover mode + focalPoint pan (`object-position`)
    const pannedVertical = compileAdMatrixVariant(
        {
            campaignId: 'single_src_pan',
            title: 'Live Performance',
            brandOrArtistName: 'Nova',
            hookHeadline: 'Out now everywhere',
            ctaText: 'Stream now',
            verticalFootageUrl: 'https://cdn.indii.music/performance-16x9.mp4',
            reframeMode: 'cover',
            focalPointX: 0.35,
            focalPointY: 0.4,
        },
        '9:16',
        15,
    );
    const pannedHtml = compileProjectToHyperFrames(pannedVertical.project).html;
    assert.ok(pannedHtml.includes('object-position:35.0% 40.0%;'));
});

test('8K (7680x4320 HEVC) -> 4K (3840x2160 & 2160x3840 vertical) -> 1080p Lanczos downscale ladder executes cleanly with real FFmpeg', async () => {
    const { execSync, execFileSync } = await import('node:child_process');
    const {
        compileAdMatrixProjects,
        compileFfmpegCommand,
        compileDownscaleCommand,
        compileDownscaleLadderCommands,
        resolveVideoCodecForDimensions,
    } = await import('../packages/video-compiler/dist/index.js');

    // 1) AdMatrixBrief 8K tier scales all 4 shapes 4x (including pill padding & radius) with normalized [0..1] layouts
    const variants8k = compileAdMatrixProjects({
        campaignId: 'master_8k',
        title: '8K Master Drop',
        brandOrArtistName: 'indii.music',
        hookHeadline: '8K Master -> 4K + Vertical Social Cuts',
        ctaText: 'Launch free at indii.music',
        verticalFootageUrl: 'https://cdn.indii.music/master-8k.mp4',
        resolutionTier: '8k',
        shapes: ['16:9', '9:16', '4:5', '1:1'],
        durations: [15],
    });
    const byShape = Object.fromEntries(variants8k.map((v) => [v.shape, v.project]));
    assert.deepEqual({ w: byShape['16:9'].width, h: byShape['16:9'].height }, { w: 7680, h: 4320 });
    assert.deepEqual({ w: byShape['9:16'].width, h: byShape['9:16'].height }, { w: 4320, h: 7680 });
    assert.deepEqual({ w: byShape['4:5'].width, h: byShape['4:5'].height }, { w: 4320, h: 5400 });
    assert.deepEqual({ w: byShape['1:1'].width, h: byShape['1:1'].height }, { w: 4320, h: 4320 });
    const hook8k = byShape['16:9'].clips.find((c) => c.id.endsWith('_hook'));
    assert.deepEqual(hook8k.textBackground, { color: 'rgba(11,13,18,0.84)', padding: 88, radius: 64 });

    // 2) Codec auto-selection: >4096px uses libx265 + hvc1; <=4096px uses libx264 + flags=lanczos
    assert.equal(resolveVideoCodecForDimensions(7680, 4320).codec, 'libx265');
    assert.equal(resolveVideoCodecForDimensions(3840, 2160).codec, 'libx264');
    const ast8kCmd = compileFfmpegCommand(
        {
            version: '1.0.0',
            fps: 30,
            dimensions: { width: 7680, height: 4320 },
            tracks: [
                {
                    id: 'v1',
                    type: 'video',
                    muted: false,
                    clips: [
                        {
                            id: 'c1',
                            assetId: '/in.mp4',
                            speed: 1,
                            sourceRange: { start: { ticks: 0, timebase: 30 }, duration: { ticks: 30, timebase: 30 } },
                            timelineRange: { start: { ticks: 0, timebase: 30 }, duration: { ticks: 30, timebase: 30 } },
                        },
                    ],
                },
            ],
        },
        '/out_8k.mp4',
    );
    assert.ok(ast8kCmd.includes('-c:v libx265 -tag:v hvc1'));
    assert.ok(ast8kCmd.includes('flags=lanczos'));

    // 3) Real FFmpeg execution: generate real 8K (7680x4320) HEVC master -> downscale to 4K 16:9, 4K 9:16 vertical, and 1080p 16:9
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'indii-8k-ladder-'));
    const master8kPath = path.join(tmpDir, 'master_8k.mp4');
    try {
        execSync(
            `ffmpeg -y -f lavfi -i color=c=#0B0D12:s=7680x4320:r=24:d=0.25 -f lavfi -i sine=frequency=440:duration=0.25 -c:v libx265 -tag:v hvc1 -pix_fmt yuv420p -preset ultrafast -crf 28 -c:a aac -b:a 128k "${master8kPath}"`,
            { stdio: 'ignore' },
        );

        const plans = compileDownscaleLadderCommands(master8kPath, tmpDir, {
            tiers: ['4k', '1080p'],
            shapes: ['16:9', '9:16'],
            focalPointX: 0.35,
            preset: 'ultrafast',
        });
        assert.equal(plans.length, 4);

        for (const plan of plans) {
            execFileSync('ffmpeg', plan.args, { stdio: 'ignore' });
            const probed = execFileSync(
                'ffprobe',
                ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=codec_name,width,height', '-of', 'csv=p=0', plan.outputFilePath],
                { encoding: 'utf8' },
            ).trim();
            assert.equal(probed, `h264,${plan.width},${plan.height}`);
        }

        // 4) Shell-metacharacter path safety ($1, double quotes, single quotes, spaces) via shell plan.command
        const trickyOut = path.join(tmpDir, `cut $1 "quote" 'single'.mp4`);
        const trickyPlan = compileDownscaleCommand(master8kPath, trickyOut, {
            targetTier: '720p',
            targetShape: '16:9',
            preset: 'ultrafast',
        });
        execSync(trickyPlan.command, { stdio: 'ignore' });
        assert.equal(fs.existsSync(trickyOut), true);
        assert.throws(() =>
            compileDownscaleCommand(master8kPath, trickyOut, {
                targetTier: '720p',
                preset: 'medium; rm -rf /',
            }),
        );
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
});
