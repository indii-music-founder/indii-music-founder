/**
 * Multi-Shape Ad Matrix Compiler — @indii/video-compiler
 *
 * Deterministically compiles one creative brief + canonical visual/audio assets
 * into platform-native IndiiVideoProject definitions across every major ad shape
 * (9:16 Reels/TikTok/Shorts, 1:1 Square Feed, 4:5 Meta/IG Feed, 16:9 YouTube/Web)
 * and duration (6s Bumper, 15s Hook Ad, 30s Story Ad), with enforced mobile
 * safe zones and iterative refinement patches for the >= 9/10 autorater loop.
 */

import type { IndiiVideoClip, IndiiVideoProject } from '@indii/shared';

export type AdAspectShape = '9:16' | '1:1' | '4:5' | '16:9';
export type AdDurationSec = 6 | 15 | 30;
export type AdReframeMode = 'cover' | 'contain-card';
export type AdResolutionTier = '720p' | '1080p' | '4k' | '8k';

export const AD_RESOLUTION_SCALE: Record<AdResolutionTier, number> = {
    '720p': 2 / 3,
    '1080p': 1,
    '4k': 2,
    '8k': 4,
};

export interface AdShapeSafeZone {
    shape: AdAspectShape;
    width: number;
    height: number;
    channelLabel: string;
    safeTopPct: number;
    safeBottomPct: number;
    safeLeftPct: number;
    safeRightPct: number;
    baseHeadlineFontSize: number;
    baseCtaFontSize: number;
}

export const AD_SHAPE_SPECS: Record<AdAspectShape, AdShapeSafeZone> = {
    '9:16': {
        shape: '9:16',
        width: 1080,
        height: 1920,
        channelLabel: 'Reels / TikTok / YouTube Shorts',
        safeTopPct: 0.14,
        safeBottomPct: 0.24, // Clears TikTok/Reels bottom caption & audio ticker
        safeLeftPct: 0.08,
        safeRightPct: 0.16, // Clears TikTok/Reels right-side action buttons
        baseHeadlineFontSize: 64,
        baseCtaFontSize: 34,
    },
    '1:1': {
        shape: '1:1',
        width: 1080,
        height: 1080,
        channelLabel: 'Instagram / X / Meta Square Feed',
        safeTopPct: 0.10,
        safeBottomPct: 0.12,
        safeLeftPct: 0.08,
        safeRightPct: 0.08,
        baseHeadlineFontSize: 52,
        baseCtaFontSize: 30,
    },
    '4:5': {
        shape: '4:5',
        width: 1080,
        height: 1350,
        channelLabel: 'Meta / Instagram Vertical Feed',
        safeTopPct: 0.11,
        safeBottomPct: 0.14,
        safeLeftPct: 0.08,
        safeRightPct: 0.08,
        baseHeadlineFontSize: 58,
        baseCtaFontSize: 32,
    },
    '16:9': {
        shape: '16:9',
        width: 1920,
        height: 1080,
        channelLabel: 'YouTube In-Stream / Web Hero',
        safeTopPct: 0.10,
        safeBottomPct: 0.14,
        safeLeftPct: 0.08,
        safeRightPct: 0.08,
        baseHeadlineFontSize: 60,
        baseCtaFontSize: 32,
    },
};

export interface AdRefinementPatch {
    fontScaleMultiplier?: number;
    extraSafeMarginPct?: number;
    headlineOverride?: string;
    ctaOverride?: string;
    reframeMode?: AdReframeMode;
    focalPointX?: number;
    focalPointY?: number;
}

export interface AdMatrixBrief {
    campaignId: string;
    title: string;
    brandOrArtistName: string;
    hookHeadline: string;
    subHeadline?: string;
    ctaText: string;
    accentColor?: string;
    backgroundColor?: string;
    /** Portrait/vertical or shared single-source footage URL or gs:// URI */
    verticalFootageUrl: string;
    /** Optional landscape footage URL for 16:9 (falls back to verticalFootageUrl if omitted) */
    landscapeFootageUrl?: string;
    /**
     * How source video is framed across vertical (9:16, 4:5), square (1:1), and horizontal (16:9):
     * - `'cover'` (default): full-bleed crop with optional `focalPointX`/`focalPointY` pan (`object-position`).
     * - `'contain-card'`: full-bleed on 16:9 and uncropped 16:9 showcase card between hook & CTA on 9:16, 4:5, 1:1.
     */
    reframeMode?: AdReframeMode;
    /** Normalized [0..1] horizontal crop focal point when `reframeMode === 'cover'` */
    focalPointX?: number;
    /** Normalized [0..1] vertical crop focal point when `reframeMode === 'cover'` */
    focalPointY?: number;
    /** Source video width/height aspect ratio for `contain-card` framing (defaults to 16/9) */
    sourceAspectRatio?: number;
    /** Output resolution tier ('1080p' default, '4k' 2x supersampled, '8k' 4x master, '720p' preview) */
    resolutionTier?: AdResolutionTier;
    /** Synchronized audio hook URL */
    audioHookUrl?: string;
    shapes?: AdAspectShape[];
    durations?: AdDurationSec[];
    bpm?: number;
}

export interface CompiledAdMatrixVariant {
    variantId: string;
    shape: AdAspectShape;
    durationSeconds: AdDurationSec;
    channelLabel: string;
    safeZone: AdShapeSafeZone;
    project: IndiiVideoProject;
}

/**
 * Compiles one variant of the ad matrix for a specific shape and duration,
 * optionally applying a corrective refinement patch from `VideoAdAutorater`.
 */
export function compileAdMatrixVariant(
    brief: AdMatrixBrief,
    shape: AdAspectShape,
    durationSeconds: AdDurationSec,
    patch?: AdRefinementPatch,
): CompiledAdMatrixVariant {
    const fps = 30;
    const baseSpec = AD_SHAPE_SPECS[shape];
    const resScale = AD_RESOLUTION_SCALE[brief.resolutionTier ?? '1080p'];
    const px = (basePx: number): number => Math.max(1, Math.round(basePx * resScale));
    const spec: AdShapeSafeZone = resScale === 1
        ? baseSpec
        : {
            ...baseSpec,
            width: Math.round(baseSpec.width * resScale),
            height: Math.round(baseSpec.height * resScale),
            baseHeadlineFontSize: Math.round(baseSpec.baseHeadlineFontSize * resScale),
            baseCtaFontSize: Math.round(baseSpec.baseCtaFontSize * resScale),
        };
    const durationInFrames = durationSeconds * fps;
    const extraMargin = Math.max(0, Math.min(0.10, patch?.extraSafeMarginPct ?? 0));
    const fontScale = Math.max(0.75, Math.min(1.25, patch?.fontScaleMultiplier ?? 1.0));
    const effectiveReframeMode: AdReframeMode = patch?.reframeMode ?? brief.reframeMode ?? 'cover';
    const isCardReframe = effectiveReframeMode === 'contain-card' && shape !== '16:9';
    const focalX = patch?.focalPointX ?? brief.focalPointX;
    const focalY = patch?.focalPointY ?? brief.focalPointY;
    const clampedFocalX = focalX !== undefined && Number.isFinite(focalX) ? Math.max(0, Math.min(1, focalX)) : undefined;
    const clampedFocalY = focalY !== undefined && Number.isFinite(focalY) ? Math.max(0, Math.min(1, focalY)) : undefined;

    // IndiiVideoClip x/y/width/height are normalized [0..1] fractions of canvas dimensions.
    const safeLeftFrac = Math.min(0.30, spec.safeLeftPct + extraMargin);
    const safeRightFrac = Math.min(0.30, spec.safeRightPct + extraMargin);
    const safeWidthFrac = Math.max(0.40, 1 - safeLeftFrac - safeRightFrac);

    const hasSubHeadline = Boolean(brief.subHeadline?.trim()) && durationSeconds >= 15;
    const srcAspect =
        brief.sourceAspectRatio !== undefined && Number.isFinite(brief.sourceAspectRatio) && brief.sourceAspectRatio > 0
            ? brief.sourceAspectRatio
            : 16 / 9;

    const cardWidthFrac = shape === '9:16' ? 0.80 : shape === '4:5' ? 0.80 : 0.72;
    const maxCardHeightFrac = shape === '9:16' ? 0.30 : shape === '4:5' ? 0.38 : 0.41;
    const cardHeightFrac = Math.min(
        maxCardHeightFrac,
        Number(((cardWidthFrac * spec.width) / (srcAspect * spec.height)).toFixed(4)),
    );
    const cardXFrac = shape === '9:16' ? safeLeftFrac : (1 - cardWidthFrac) / 2;

    const brandYFrac = isCardReframe
        ? (shape === '9:16' ? spec.safeTopPct + extraMargin * 0.5 : shape === '4:5' ? 0.09 + extraMargin * 0.5 : 0.07 + extraMargin * 0.5)
        : spec.safeTopPct + extraMargin;
    const headlineYFrac = brandYFrac + (isCardReframe ? 0.04 : 0.06);
    const headlineHeightFrac = isCardReframe
        ? (shape === '9:16' ? 0.165 : shape === '4:5' ? 0.165 : 0.16)
        : (shape === '16:9' ? 0.28 : 0.26);
    const cardYFrac = headlineYFrac + headlineHeightFrac + 0.015;
    const ctaHeightFrac = isCardReframe ? (shape === '9:16' ? 0.085 : 0.095) : 0.12;
    const minCardCtaGap = hasSubHeadline ? 0.07 : 0.025;
    const ctaYFrac = isCardReframe
        ? Math.max(
            cardYFrac + cardHeightFrac + minCardCtaGap,
            shape === '9:16' ? 0.675 : shape === '4:5' ? 0.76 : 0.775,
        )
        : Math.max(
            headlineYFrac + headlineHeightFrac + 0.18,
            1 - spec.safeBottomPct - extraMargin - ctaHeightFrac,
        );
    const baseHeadlinePx = isCardReframe
        ? Math.round((shape === '1:1' ? 46 : shape === '4:5' ? 52 : 56) * resScale)
        : spec.baseHeadlineFontSize;

    const headlineText = (patch?.headlineOverride ?? brief.hookHeadline).trim();
    const ctaText = (patch?.ctaOverride ?? brief.ctaText).trim();
    const accent = brief.accentColor || '#FFE135';
    const footageSrc = shape === '16:9'
        ? (brief.landscapeFootageUrl || brief.verticalFootageUrl)
        : brief.verticalFootageUrl;

    const variantId = `${brief.campaignId}_${shape.replace(':', 'x')}_${durationSeconds}s`;

    // Hook headline and CTA pill stay anchored from frame 0 so 0–2s hook & mobile conversion CTA are always clear
    const headlineDuration = durationInFrames;
    const ctaStart = 0;

    const clips: IndiiVideoClip[] = [
        {
            id: `${variantId}_footage`,
            type: 'video',
            src: footageSrc,
            ...(footageSrc.startsWith('gs://') ? { canonicalSourceUri: footageSrc } : {}),
            startFrame: 0,
            durationInFrames,
            trackId: 'video-bg',
            name: `${brief.title} Footage (${shape})`,
            x: isCardReframe ? cardXFrac : 0,
            y: isCardReframe ? cardYFrac : 0,
            width: isCardReframe ? cardWidthFrac : 1,
            height: isCardReframe ? cardHeightFrac : 1,
            ...(isCardReframe
                ? ({ borderRadius: px(20), objectFit: 'contain' } as Partial<IndiiVideoClip>)
                : { filter: { type: 'brightness', intensity: 28 } }),
            ...(clampedFocalX !== undefined ? { anchorX: clampedFocalX } : {}),
            ...(clampedFocalY !== undefined ? { anchorY: clampedFocalY } : {}),
            hasAudio: false,
        },
        {
            id: `${variantId}_brand`,
            type: 'text',
            text: brief.brandOrArtistName.toUpperCase(),
            startFrame: 0,
            durationInFrames,
            trackId: 'overlay-brand',
            name: 'Brand / Artist Tag',
            x: safeLeftFrac,
            y: brandYFrac,
            width: safeWidthFrac,
            height: 0.05,
            textColor: accent,
            fontSize: Math.round(24 * resScale * fontScale),
            fontWeight: '800',
            textAlign: 'left',
            fontFamily: 'Space Mono',
            letterSpacing: 0.12,
            ...(isCardReframe ? {} : { textBackground: { color: 'rgba(11,13,18,0.88)', padding: px(10), radius: px(8) } }),
            textShadow: { color: 'rgba(0,0,0,0.9)', blur: px(12), offsetX: 0, offsetY: px(2) },
        },
        {
            id: `${variantId}_hook`,
            type: 'text',
            text: headlineText,
            startFrame: 0,
            durationInFrames: Math.max(fps * 2, headlineDuration),
            trackId: 'overlay-hook',
            name: '0-2s Hook Headline',
            x: safeLeftFrac,
            y: headlineYFrac,
            width: safeWidthFrac,
            height: headlineHeightFrac,
            textColor: '#FFFFFF',
            fontSize: Math.round(baseHeadlinePx * fontScale),
            fontWeight: '900',
            textAlign: 'left',
            fontFamily: 'Archivo Black',
            ...(isCardReframe ? {} : { textBackground: { color: 'rgba(11,13,18,0.84)', padding: px(22), radius: px(16) } }),
            textShadow: { color: 'rgba(0,0,0,0.92)', blur: px(22), offsetX: 0, offsetY: px(4) },
            entrance: { type: 'waterfall', staggerSeconds: 0.03 },
        },
        {
            id: `${variantId}_cta`,
            type: 'text',
            text: ctaText,
            startFrame: ctaStart,
            durationInFrames: Math.max(fps * 2, durationInFrames - ctaStart),
            trackId: 'overlay-cta',
            name: 'CTA End-Card',
            x: safeLeftFrac,
            y: ctaYFrac,
            width: safeWidthFrac,
            height: ctaHeightFrac,
            textColor: '#0A0A0A',
            fontSize: Math.round(spec.baseCtaFontSize * fontScale),
            fontWeight: '800',
            textAlign: 'center',
            fontFamily: 'Space Mono',
            textBackground: { color: accent, padding: px(18), radius: px(14) },
            transitionIn: { type: 'fade', duration: 8 },
        },
    ];

    if (hasSubHeadline && brief.subHeadline) {
        const subStart = Math.round(fps * 0.8);
        const subDuration = Math.max(fps * 2, durationInFrames - subStart);
        const subHeightFrac = isCardReframe ? 0.055 : 0.12;
        const subYFrac = isCardReframe
            ? cardYFrac + cardHeightFrac + 0.008
            : Math.min(ctaYFrac - subHeightFrac - 0.02, headlineYFrac + headlineHeightFrac + 0.02);
        const subFontPx = isCardReframe
            ? Math.round((shape === '1:1' ? 24 : 26) * resScale * fontScale)
            : Math.round(baseHeadlinePx * 0.56 * fontScale);
        clips.push({
            id: `${variantId}_sub`,
            type: 'text',
            text: brief.subHeadline.trim(),
            startFrame: subStart,
            durationInFrames: subDuration,
            trackId: 'overlay-hook',
            name: 'Mid-Cut & End-Card Value Proof',
            x: safeLeftFrac,
            y: subYFrac,
            width: safeWidthFrac,
            height: subHeightFrac,
            textColor: '#E4E4E7',
            fontSize: subFontPx,
            fontWeight: '700',
            textAlign: isCardReframe ? 'center' : 'left',
            fontFamily: 'Space Mono',
            ...(isCardReframe ? {} : { textBackground: { color: 'rgba(11,13,18,0.84)', padding: px(14), radius: px(12) } }),
            textShadow: { color: 'rgba(0,0,0,0.92)', blur: px(18), offsetX: 0, offsetY: px(3) },
            transitionIn: { type: 'fade', duration: 8 },
        });
    }

    if (brief.audioHookUrl) {
        clips.push({
            id: `${variantId}_audio`,
            type: 'audio',
            src: brief.audioHookUrl,
            startFrame: 0,
            durationInFrames,
            trackId: 'audio-hook',
            name: `${brief.title} Audio Hook`,
            volume: 1,
            audioFade: { inSeconds: 0.1, outSeconds: 0.45 },
        });
    }

    const project: IndiiVideoProject = {
        id: variantId,
        name: `${brief.title} [${shape} · ${durationSeconds}s]`,
        fps,
        durationInFrames,
        width: spec.width,
        height: spec.height,
        background: {
            kind: 'radial-glow',
            color: brief.backgroundColor || '#0B0D12',
            accent,
            glowOpacity: 0.26,
            glowPosition: 'center',
        },
        tracks: [
            { id: 'video-bg', name: 'Footage', type: 'video' },
            { id: 'overlay-brand', name: 'Brand Tag', type: 'text' },
            { id: 'overlay-hook', name: 'Hook Copy', type: 'text' },
            { id: 'overlay-cta', name: 'CTA End-Card', type: 'text' },
            ...(brief.audioHookUrl ? [{ id: 'audio-hook', name: 'Audio Hook', type: 'audio' as const }] : []),
        ],
        clips,
    };

    return {
        variantId,
        shape,
        durationSeconds,
        channelLabel: spec.channelLabel,
        safeZone: spec,
        project,
    };
}

/**
 * Compiles the full multi-shape ad matrix (defaults to all 4 shapes x 15s).
 */
export function compileAdMatrixProjects(brief: AdMatrixBrief): CompiledAdMatrixVariant[] {
    const shapes: AdAspectShape[] = brief.shapes && brief.shapes.length > 0
        ? brief.shapes
        : ['9:16', '1:1', '4:5', '16:9'];
    const durations: AdDurationSec[] = brief.durations && brief.durations.length > 0
        ? brief.durations
        : [15];

    const variants: CompiledAdMatrixVariant[] = [];
    for (const shape of shapes) {
        for (const duration of durations) {
            variants.push(compileAdMatrixVariant(brief, shape, duration));
        }
    }
    return variants;
}
