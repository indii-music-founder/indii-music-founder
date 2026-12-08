#!/usr/bin/env node
/**
 * Playwright Keyframe Capture & Gemini 4 Neon (/10) Multimodal Scorer
 * for the indii Autonomous Marketing & Ad Factory (Track 2).
 *
 * Usage:
 *   node marketing-factory/score-ads-gemini.mjs <campaignId> --capture-only
 *   GEMINI_API_KEY=... node marketing-factory/score-ads-gemini.mjs <campaignId>
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';
import { GoogleGenAI } from '@google/genai';
import {
    compileAdMatrixVariant,
    compileProjectToHyperFrames,
} from '../packages/video-compiler/dist/index.js';
import { EMBEDDED_FONT_FACE_ASSETS } from '../packages/video-compiler/dist/fontAssets.generated.js';
import { copyGsapSidecar, factoryDir, hydrateBriefMediaUrls } from './lib/factoryPaths.mjs';

export const VIDEO_AD_PASS_THRESHOLD = 9.0;
export const MAX_CORRECTION_ATTEMPTS = 2;
export const DEFAULT_RUBRIC_MODEL = 'gemini-4-neon';
export const VIDEO_AD_MAX_OUTPUT_TOKENS = 4096;
export const DEFAULT_VERTEX_PROJECT = 'indii-music-founder';
export const DEFAULT_VERTEX_LOCATION = 'global';

function getGcloudAccessToken() {
    try {
        return execFileSync('gcloud', ['auth', 'print-access-token'], {
            encoding: 'utf8',
            stdio: ['ignore', 'pipe', 'ignore'],
        }).trim();
    } catch {
        return '';
    }
}

function parseRubricJsonText(rawText) {
    const trimmed = String(rawText ?? '').trim();
    const cleaned = trimmed.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    return JSON.parse(cleaned);
}

function clampScore(value) {
    const num = typeof value === 'number' && Number.isFinite(value) ? value : 0;
    return Math.round(Math.max(0, Math.min(10, num)) * 10) / 10;
}

function sanitizeRefinementPatch(rawPatch) {
    if (!rawPatch || typeof rawPatch !== 'object') {
        return undefined;
    }
    const patch = {};
    if (typeof rawPatch.fontScaleMultiplier === 'number' && Number.isFinite(rawPatch.fontScaleMultiplier)) {
        patch.fontScaleMultiplier =
            Math.round(Math.max(0.75, Math.min(1.25, rawPatch.fontScaleMultiplier)) * 100) / 100;
    }
    if (typeof rawPatch.extraSafeMarginPct === 'number' && Number.isFinite(rawPatch.extraSafeMarginPct)) {
        patch.extraSafeMarginPct =
            Math.round(Math.max(0, Math.min(0.1, rawPatch.extraSafeMarginPct)) * 1000) / 1000;
    }
    if (typeof rawPatch.headlineOverride === 'string' && rawPatch.headlineOverride.trim()) {
        patch.headlineOverride = rawPatch.headlineOverride.trim().slice(0, 160);
    }
    if (typeof rawPatch.ctaOverride === 'string' && rawPatch.ctaOverride.trim()) {
        patch.ctaOverride = rawPatch.ctaOverride.trim().slice(0, 80);
    }
    if (rawPatch.reframeMode === 'cover' || rawPatch.reframeMode === 'contain-card') {
        patch.reframeMode = rawPatch.reframeMode;
    }
    if (typeof rawPatch.focalPointX === 'number' && Number.isFinite(rawPatch.focalPointX)) {
        patch.focalPointX = Math.round(Math.max(0, Math.min(1, rawPatch.focalPointX)) * 100) / 100;
    }
    if (typeof rawPatch.focalPointY === 'number' && Number.isFinite(rawPatch.focalPointY)) {
        patch.focalPointY = Math.round(Math.max(0, Math.min(1, rawPatch.focalPointY)) * 100) / 100;
    }
    return Object.keys(patch).length > 0 ? patch : undefined;
}

/**
 * Clamp and enforce threshold invariants on a raw Gemini /10 ad scorecard.
 */
export function normalizeRubricScore(raw) {
    const overallScore = clampScore(raw?.overallScore);
    const overallPass = overallScore >= VIDEO_AD_PASS_THRESHOLD;
    const refinementPatch = sanitizeRefinementPatch(raw?.refinementPatch);

    return {
        firstTwoSecondHook: clampScore(raw?.firstTwoSecondHook),
        mobileLegibility: clampScore(raw?.mobileLegibility),
        safeZoneIntegrity: clampScore(raw?.safeZoneIntegrity),
        audioVisualPacing: clampScore(raw?.audioVisualPacing),
        brandAlignment: clampScore(raw?.brandAlignment),
        overallScore,
        overallPass,
        gapsFound:
            typeof raw?.gapsFound === 'string' && raw.gapsFound.trim()
                ? raw.gapsFound.trim()
                : overallPass
                    ? 'None'
                    : 'Below pass threshold',
        ...(refinementPatch ? { refinementPatch } : {}),
    };
}

/**
 * Build the Level 5 multimodal rubric prompt for a rendered ad variant.
 */
export function buildRubricPrompt({ variantId, shape, durationSeconds, briefSummary, brandKit }) {
    const lines = [
        `You are a strict Performance Creative Director evaluating a ${durationSeconds}s ${shape} video ad cut (${variantId}).`,
        `CAMPAIGN BRIEF: ${briefSummary}`,
        'Inspect the ordered keyframes captured from headless Chromium (opening 0-2s hook, mid-body, CTA end-card).',
        'Return strict JSON with keys:',
        '{"firstTwoSecondHook":number,"mobileLegibility":number,"safeZoneIntegrity":number,"audioVisualPacing":number,"brandAlignment":number,"overallScore":number,"overallPass":boolean,"gapsFound":string,"refinementPatch":{"fontScaleMultiplier"?:number,"extraSafeMarginPct"?:number,"headlineOverride"?:string,"ctaOverride"?:string,"reframeMode"?:"cover"|"contain-card","focalPointX"?:number,"focalPointY"?:number}}.',
        `Score each dimension 0-10 (decimals allowed). Set overallPass=true ONLY if overallScore >= ${VIDEO_AD_PASS_THRESHOLD.toFixed(1)} with zero safe-zone clipping or mobile legibility issues. Keep gapsFound concise (<200 chars).`,
    ];
    if (brandKit) {
        lines.push(`BRAND KIT: ${JSON.stringify(brandKit)}`);
    }
    return lines.join('\n');
}

/**
 * Render an HTML composition in headless Chromium via Playwright at exact
 * target ad dimensions, seek animation timelines, and capture PNG keyframes.
 */
export async function captureHtmlKeyframes({
    htmlPath,
    width,
    height,
    checkpointsSec = [0.5, 1.5],
    outKeyframeDir,
    format = 'png',
    quality = 82,
}) {
    if (!fs.existsSync(htmlPath)) {
        throw new Error(`Composition HTML not found: ${htmlPath}`);
    }
    if (outKeyframeDir) {
        fs.mkdirSync(outKeyframeDir, { recursive: true });
    }

    const browser = await chromium.launch({ headless: true });
    try {
        const context = await browser.newContext({
            viewport: { width, height },
            deviceScaleFactor: 1,
        });
        const page = await context.newPage();
        await page.goto(pathToFileURL(path.resolve(htmlPath)).href, {
            waitUntil: 'load',
        });
        await page.evaluate(async () => {
            if (document.fonts?.ready) {
                await document.fonts.ready;
            }
            const videos = Array.from(document.querySelectorAll('video'));
            await Promise.all(
                videos.map(
                    (v) =>
                        new Promise((resolve) => {
                            if (v.readyState >= 2 || v.error) return resolve();
                            const done = () => resolve();
                            v.addEventListener('loadeddata', done, { once: true });
                            v.addEventListener('error', done, { once: true });
                            setTimeout(done, 1500);
                        }),
                ),
            );
        });

        const frames = [];
        for (let i = 0; i < checkpointsSec.length; i += 1) {
            const sec = checkpointsSec[i];
            await page.evaluate(async (targetSec) => {
                const win = window;
                // 1. Enforce HyperFrames clip [data-start, data-start + data-duration) visibility window
                for (const el of document.querySelectorAll('.clip[data-start][data-duration]')) {
                    const start = Number(el.getAttribute('data-start') || '0');
                    const dur = Number(el.getAttribute('data-duration') || '0');
                    const active = targetSec >= start && targetSec < start + dur;
                    el.style.display = active ? '' : 'none';
                }
                const videos = Array.from(document.querySelectorAll('video'));
                const activeVideos = [];
                for (const v of videos) {
                    if (v.hasAttribute('data-start') && v.hasAttribute('data-duration')) {
                        const start = Number(v.getAttribute('data-start') || '0');
                        const dur = Number(v.getAttribute('data-duration') || '0');
                        const active = targetSec >= start && targetSec < start + dur;
                        const wrapper = v.closest('[id$="-box"]') || v;
                        wrapper.style.display = active ? '' : 'none';
                        if (active) activeVideos.push({ v, start });
                    } else {
                        activeVideos.push({ v, start: 0 });
                    }
                }
                // 2. Seek registered HyperFrames GSAP timelines
                const timelines = win.__timelines ? Object.values(win.__timelines) : [];
                if (timelines.length > 0) {
                    for (const tl of timelines) {
                        if (tl && typeof tl.pause === 'function') {
                            tl.pause(targetSec, false);
                        }
                    }
                } else if (win.gsap?.globalTimeline && typeof win.gsap.globalTimeline.pause === 'function') {
                    win.gsap.globalTimeline.pause(targetSec);
                } else if (typeof win.__hfSeek === 'function') {
                    win.__hfSeek(targetSec);
                }
                // 3. Seek active HTML5 <video> elements to clip-relative timestamp
                await Promise.all(
                    activeVideos.map(
                        ({ v, start }) =>
                            new Promise((resolve) => {
                                if (!v.duration || !Number.isFinite(v.duration) || v.error) return resolve();
                                const mediaStart = Number(v.getAttribute('data-media-start') || '0');
                                const rate = Number(v.getAttribute('data-playback-rate') || '1') || 1;
                                const clipOffset = Math.max(0, (targetSec - start) * rate) + mediaStart;
                                const maxSeek = Math.max(0, v.duration - 0.05);
                                const target = (v.loop || v.hasAttribute('loop'))
                                    ? Math.min(clipOffset % v.duration, maxSeek)
                                    : Math.min(clipOffset, maxSeek);
                                if (Math.abs(v.currentTime - target) < 0.02) return resolve();
                                const done = () => resolve();
                                v.addEventListener('seeked', done, { once: true });
                                v.addEventListener('error', done, { once: true });
                                setTimeout(done, 800);
                                try {
                                    v.currentTime = target;
                                } catch {
                                    resolve();
                                }
                            }),
                    ),
                );
                await new Promise((resolve) =>
                    requestAnimationFrame(() => requestAnimationFrame(resolve)),
                );
            }, sec);

            const isJpeg = format === 'jpeg';
            const buffer = await page.screenshot(
                isJpeg ? { type: 'jpeg', quality } : { type: 'png' },
            );
            const base64 = buffer.toString('base64');
            const ext = isJpeg ? 'jpg' : 'png';
            let savedPath;
            if (outKeyframeDir) {
                const fileName = `frame-${String(i + 1).padStart(2, '0')}-${String(sec).replace('.', '_')}s.${ext}`;
                savedPath = path.join(outKeyframeDir, fileName);
                fs.writeFileSync(savedPath, buffer);
            }
            frames.push({
                checkpointSec: sec,
                mimeType: isJpeg ? 'image/jpeg' : 'image/png',
                base64,
                ...(savedPath ? { savedPath } : {}),
            });
        }
        return frames;
    } finally {
        await browser.close();
    }
}

/**
 * Evaluate captured keyframes via @google/genai (API key) or Vertex AI (`gcloud` Bearer token)
 * using `gemini-4-neon` by default.
 */
export async function scoreKeyframesWithGemini({
    apiKey,
    vertexProject,
    vertexLocation = DEFAULT_VERTEX_LOCATION,
    vertexAccessToken,
    model = process.env.INDII_RUBRIC_MODEL || DEFAULT_RUBRIC_MODEL,
    prompt,
    frames,
}) {
    const parts = [
        { text: prompt },
        ...frames.map((frame) => ({
            inlineData: {
                mimeType: frame.mimeType || 'image/png',
                data: frame.base64,
            },
        })),
    ];

    if (apiKey) {
        const ai = new GoogleGenAI({ apiKey });
        const response = await ai.models.generateContent({
            model,
            contents: [{ role: 'user', parts }],
            config: {
                responseMimeType: 'application/json',
                temperature: 1.0,
                maxOutputTokens: VIDEO_AD_MAX_OUTPUT_TOKENS,
            },
        });
        return normalizeRubricScore(parseRubricJsonText(response.text ?? ''));
    }

    const token = vertexAccessToken || getGcloudAccessToken();
    const project = vertexProject || process.env.GOOGLE_CLOUD_PROJECT || DEFAULT_VERTEX_PROJECT;
    const location = vertexLocation || process.env.GOOGLE_CLOUD_LOCATION || DEFAULT_VERTEX_LOCATION;
    if (!token) {
        throw new Error(
            'GEMINI_API_KEY / GOOGLE_API_KEY or an active gcloud Vertex AI access token is required for live Gemini rubric scoring.',
        );
    }

    const host = location === 'global' ? 'aiplatform.googleapis.com' : `${location}-aiplatform.googleapis.com`;
    const endpoint = `https://${host}/v1/projects/${encodeURIComponent(project)}/locations/${encodeURIComponent(location)}/publishers/google/models/${encodeURIComponent(model)}:generateContent`;

    const backoffMs = [8_000, 16_000, 32_000, 50_000, 65_000];
    let lastErr;
    for (let retry = 0; retry <= backoffMs.length; retry += 1) {
        if (retry > 0) {
            const delay = backoffMs[retry - 1] + Math.floor(Math.random() * 2_000);
            await new Promise((r) => setTimeout(r, delay));
        }
        const activeToken = retry === 0 ? token : (getGcloudAccessToken() || token);
        try {
            const res = await fetch(endpoint, {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${activeToken}`,
                    'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                    contents: [{ role: 'user', parts }],
                    generationConfig: {
                        responseMimeType: 'application/json',
                        temperature: 1.0,
                        maxOutputTokens: VIDEO_AD_MAX_OUTPUT_TOKENS,
                        thinkingConfig: { thinkingLevel: 'LOW' },
                    },
                }),
                signal: AbortSignal.timeout(120_000),
            });

            if (!res.ok) {
                const errBody = await res.text();
                const retryableStatus = res.status === 408 || res.status === 429 || res.status >= 500;
                if (retryableStatus && retry < backoffMs.length) {
                    lastErr = new Error(`Vertex AI (${model}) HTTP ${res.status}: ${errBody.slice(0, 200)}`);
                    continue;
                }
                throw Object.assign(
                    new Error(`Vertex AI (${model}) request failed (${res.status}): ${errBody.slice(0, 300)}`),
                    { retryable: false },
                );
            }

            const payload = await res.json();
            const candidateParts = payload?.candidates?.[0]?.content?.parts ?? [];
            const textPart =
                candidateParts.find((p) => typeof p?.text === 'string' && !p?.thought) ??
                candidateParts.find((p) => typeof p?.text === 'string');
            return normalizeRubricScore(parseRubricJsonText(textPart?.text ?? ''));
        } catch (err) {
            if (err?.retryable === false || err instanceof SyntaxError || retry >= backoffMs.length) {
                throw err;
            }
            lastErr = err;
            continue;
        }
    }
    throw lastErr;
}

/**
 * Run bounded auto-redo (<= MAX_CORRECTION_ATTEMPTS) with regression rollback.
 */
export async function evaluateVariantWithAutoRedo({
    variantId,
    initialPatch,
    captureKeyframes,
    scoreKeyframes,
    recompileVariant,
    takeSnapshot,
    restoreSnapshot,
}) {
    const history = [];
    const appliedPatches = [];
    let cumulativePatch = initialPatch && typeof initialPatch === 'object' ? { ...initialPatch } : {};
    let bestScore = null;
    let bestSnapshot = null;
    let previousScore = null;
    let discardedForRegression = false;

    for (let attempt = 0; attempt <= MAX_CORRECTION_ATTEMPTS; attempt += 1) {
        const snapshot = takeSnapshot();
        const frames = await captureKeyframes(attempt);
        const score = await scoreKeyframes(frames, attempt);

        history.push({
            attempt,
            overallScore: score.overallScore,
            overallPass: score.overallPass,
            gapsFound: score.gapsFound,
        });

        if (!bestScore || score.overallScore >= bestScore.overallScore) {
            bestScore = score;
            bestSnapshot = snapshot;
        }

        if (score.overallPass) {
            return {
                variantId,
                approved: true,
                discardedForRegression: false,
                attemptsUsed: appliedPatches.length,
                bestScore: score,
                appliedPatches,
                history,
            };
        }

        if (previousScore !== null && score.overallScore < previousScore) {
            discardedForRegression = true;
            if (bestSnapshot !== null) {
                restoreSnapshot(bestSnapshot);
            }
            break;
        }
        previousScore = score.overallScore;

        if (attempt >= MAX_CORRECTION_ATTEMPTS) {
            break;
        }

        const patch = score.refinementPatch ?? {
            fontScaleMultiplier: 0.9,
            extraSafeMarginPct: 0.04,
        };
        appliedPatches.push(patch);
        cumulativePatch = { ...cumulativePatch, ...patch };
        await recompileVariant(cumulativePatch, attempt + 1, patch);
    }

    return {
        variantId,
        approved: false,
        discardedForRegression,
        attemptsUsed: appliedPatches.length,
        bestScore,
        appliedPatches,
        history,
    };
}

/**
 * Merge newly evaluated variant scorecards with any previously persisted results
 * in canonical manifest order so `--variant <id>` never clobbers sibling variants.
 */
export function mergeScorecardReportResults(manifestVariants, priorById, freshById) {
    const merged = [];
    const seen = new Set();
    for (const v of manifestVariants) {
        const entry = freshById.get(v.variantId) ?? priorById.get(v.variantId);
        if (entry) {
            merged.push(entry);
            seen.add(v.variantId);
        }
    }
    for (const [id, entry] of priorById.entries()) {
        if (!seen.has(id) && entry) {
            merged.push(entry);
        }
    }
    return merged;
}

async function runCli() {
    const args = process.argv.slice(2);
    const captureOnly = args.includes('--capture-only');
    const campaignId = args.find((a) => !a.startsWith('--')) || 'indii-launch-01';

    const outDir = path.join(factoryDir, 'out', campaignId);
    const manifestPath = path.join(outDir, 'scorecard-manifest.json');
    const briefPath = path.join(factoryDir, 'campaigns', `${campaignId}.json`);

    if (!fs.existsSync(manifestPath)) {
        console.error(`Manifest not found: ${manifestPath}. Run run-ad-factory.mjs first.`);
        process.exit(1);
    }

    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const rawBrief = fs.existsSync(briefPath)
        ? JSON.parse(fs.readFileSync(briefPath, 'utf8'))
        : {
              campaignId: manifest.campaignId,
              title: manifest.title,
              brandOrArtistName: manifest.brandOrArtistName,
              hookHeadline: manifest.title,
              ctaText: 'Learn more',
              verticalFootageUrl: '',
          };
    const brief = hydrateBriefMediaUrls(rawBrief);

    if (captureOnly) {
        const captured = [];
        for (const variant of manifest.variants) {
            const keyframeDir = path.join(outDir, variant.variantId, 'keyframes');
            const frames = await captureHtmlKeyframes({
                htmlPath: variant.htmlPath,
                width: variant.dimensions.width,
                height: variant.dimensions.height,
                checkpointsSec: variant.scoringCheckpointsSec,
                outKeyframeDir: keyframeDir,
            });
            captured.push({
                variantId: variant.variantId,
                shape: variant.shape,
                durationSeconds: variant.durationSeconds,
                keyframes: frames.map((f) => ({
                    checkpointSec: f.checkpointSec,
                    savedPath: f.savedPath,
                    byteLength: Buffer.from(f.base64, 'base64').length,
                })),
            });
        }
        const captureReportPath = path.join(outDir, 'keyframe-capture-report.json');
        fs.writeFileSync(
            captureReportPath,
            JSON.stringify(
                {
                    campaignId,
                    mode: 'capture-only',
                    variantCount: captured.length,
                    variants: captured,
                    capturedAtIso: new Date().toISOString(),
                },
                null,
                2,
            ),
            'utf8',
        );
        console.log(`Captured PNG keyframes for ${captured.length} variants -> ${captureReportPath}`);
        return;
    }

    const apiKey = args.includes('--vertex') ? '' : (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '');
    const vertexProject = process.env.GOOGLE_CLOUD_PROJECT || DEFAULT_VERTEX_PROJECT;
    const vertexLocation = process.env.GOOGLE_CLOUD_LOCATION || DEFAULT_VERTEX_LOCATION;
    const vertexAccessToken = apiKey ? '' : getGcloudAccessToken();
    if (!apiKey && !vertexAccessToken) {
        console.error(
            'Missing GEMINI_API_KEY / GOOGLE_API_KEY and no active gcloud Vertex AI token found. Authenticate via gcloud or set GEMINI_API_KEY, or pass --capture-only for Playwright PNG capture.',
        );
        process.exit(1);
    }

    const variantFilterIdx = args.indexOf('--variant');
    const variantFilter = variantFilterIdx >= 0 ? args[variantFilterIdx + 1] : '';
    const resumeMode = args.includes('--resume');
    const targetVariants = variantFilter
        ? manifest.variants.filter((v) => v.variantId === variantFilter)
        : manifest.variants;
    if (targetVariants.length === 0) {
        console.error(`No matching variant found for --variant ${variantFilter}`);
        process.exit(1);
    }

    const reportPath = path.join(outDir, 'gemini-scorecard-report.json');
    const priorById = new Map();
    if ((resumeMode || Boolean(variantFilter)) && fs.existsSync(reportPath)) {
        try {
            const prev = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
            for (const r of prev.results ?? []) {
                if (r?.variantId) priorById.set(r.variantId, r);
            }
        } catch {
            // Ignore unreadable prior report
        }
    }

    const jevReportPath = path.join(outDir, 'jev-evaluation-report.json');
    const jevPatchById = new Map();
    if (fs.existsSync(jevReportPath)) {
        try {
            const jevPrev = JSON.parse(fs.readFileSync(jevReportPath, 'utf8'));
            for (const item of jevPrev.results ?? []) {
                if (item?.variantId && item?.improved && item?.appliedPatch) {
                    jevPatchById.set(item.variantId, item.appliedPatch);
                }
            }
        } catch {
            // Ignore unreadable Jev report
        }
    }

    const model = process.env.INDII_RUBRIC_MODEL || manifest.rubricModel || DEFAULT_RUBRIC_MODEL;
    const results = new Array(targetVariants.length);
    const freshById = new Map();
    const concurrency = Number(process.env.INDII_RUBRIC_CONCURRENCY || 1);
    let nextIdx = 0;

    const persistReport = () => {
        const merged = mergeScorecardReportResults(manifest.variants, priorById, freshById);
        fs.writeFileSync(
            reportPath,
            JSON.stringify(
                {
                    campaignId,
                    rubricModel: model,
                    passThreshold: VIDEO_AD_PASS_THRESHOLD,
                    approvedCount: merged.filter((r) => r.approved).length,
                    totalVariants: merged.length,
                    results: merged,
                    evaluatedAtIso: new Date().toISOString(),
                },
                null,
                2,
            ),
            'utf8',
        );
    };

    const runWorker = async () => {
        while (nextIdx < targetVariants.length) {
            const idx = nextIdx;
            nextIdx += 1;
            const variant = targetVariants[idx];
            if (resumeMode && priorById.has(variant.variantId)) {
                const cached = priorById.get(variant.variantId);
                results[idx] = cached;
                freshById.set(variant.variantId, cached);
                console.log(
                    `[${idx + 1}/${targetVariants.length}] ${variant.variantId}: ${cached.bestScore?.overallScore}/10 (RESUMED)`,
                );
                continue;
            }
            const keyframeDir = path.join(outDir, variant.variantId, 'keyframes');
            const result = await evaluateVariantWithAutoRedo({
                variantId: variant.variantId,
                initialPatch: jevPatchById.get(variant.variantId),
                captureKeyframes: (attempt) =>
                    captureHtmlKeyframes({
                        htmlPath: variant.htmlPath,
                        width: variant.dimensions.width,
                        height: variant.dimensions.height,
                        checkpointsSec: variant.scoringCheckpointsSec,
                        outKeyframeDir: path.join(keyframeDir, `attempt-${attempt}`),
                        format: 'jpeg',
                        quality: 80,
                    }),
                scoreKeyframes: (frames) =>
                    scoreKeyframesWithGemini({
                        apiKey,
                        vertexProject,
                        vertexLocation,
                        vertexAccessToken: apiKey ? '' : getGcloudAccessToken(),
                        model,
                        prompt: buildRubricPrompt({
                            variantId: variant.variantId,
                            shape: variant.shape,
                            durationSeconds: variant.durationSeconds,
                            briefSummary: `${brief.title}: ${brief.hookHeadline} (${brief.ctaText})`,
                            brandKit: manifest.brandKit,
                        }),
                        frames,
                    }),
                recompileVariant: async (cumulativePatch) => {
                    const refined = compileAdMatrixVariant(
                        brief,
                        variant.shape,
                        variant.durationSeconds,
                        cumulativePatch,
                    );
                    const compiled = compileProjectToHyperFrames(refined.project, {
                        fontAssets: EMBEDDED_FONT_FACE_ASSETS,
                    });
                    fs.writeFileSync(variant.htmlPath, compiled.html, 'utf8');
                    fs.writeFileSync(variant.projectPath, JSON.stringify(refined.project, null, 2), 'utf8');
                    copyGsapSidecar(variant.htmlPath);
                },
                takeSnapshot: () => ({
                    html: fs.readFileSync(variant.htmlPath, 'utf8'),
                    project: fs.readFileSync(variant.projectPath, 'utf8'),
                }),
                restoreSnapshot: (snapshot) => {
                    fs.writeFileSync(variant.htmlPath, snapshot.html, 'utf8');
                    fs.writeFileSync(variant.projectPath, snapshot.project, 'utf8');
                },
            });
            results[idx] = result;
            freshById.set(variant.variantId, result);
            persistReport();
            console.log(
                `[${idx + 1}/${targetVariants.length}] ${variant.variantId}: ${result.bestScore?.overallScore}/10 ` +
                    `(${result.approved ? 'APPROVED' : 'HELD BACK'}, attempts=${result.attemptsUsed})`,
            );
        }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, targetVariants.length) }, () => runWorker()));
    persistReport();
    console.log(
        `Gemini (${model}) evaluated ${results.length} variants (${results.filter((r) => r.approved).length}/${results.length} approved) -> ${reportPath}`,
    );
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    runCli().catch((err) => {
        console.error(err);
        process.exit(1);
    });
}
