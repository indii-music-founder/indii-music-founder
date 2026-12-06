// Part 9 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { boundedConfidenceValue, judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import { DISTRIBUTION_BLOCKERS, type DistributionBlockerType, type DistributionBlockerVerdict, type DistributionPreFlightInput } from '@/config/typesafeJudgments/part08';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

/**
 * TypeSafe System One (Jev) distribution preflight guidance. Supplied fields
 * cannot establish that a release passed delivery review.
 */
export async function judgeDistributionBlocker(
    input: DistributionPreFlightInput
): Promise<DistributionBlockerVerdict> {
    let fallbackBlocker: DistributionBlockerType = 'REQUIRES_RELEASE_REVIEW';
    let fallbackScore = 5;
    let fallbackUrl = '#release-review';
    let fallbackBlurb = 'Provided preflight fields appear complete. Verify the release and delivery requirements before submission.';

    if (!input.hasFingerprint) {
        fallbackBlocker = 'MISSING_QC_FINGERPRINT';
        fallbackScore = 2;
        fallbackUrl = '#audio-qc';
        fallbackBlurb = 'Canonical audio fingerprint and LUFS QC validation required before submission.';
    } else if (!Number.isFinite(input.coverArtWidth) || !Number.isFinite(input.coverArtHeight) ||
        input.coverArtWidth < 3000 || input.coverArtHeight < 3000 || input.coverArtWidth !== input.coverArtHeight) {
        fallbackBlocker = 'NON_COMPLIANT_COVER_ART';
        fallbackScore = 2;
        fallbackUrl = '#cover-art';
        fallbackBlurb = 'Cover artwork must be at least 3000x3000px square format for DSP delivery.';
    } else if (!input.hasIsrc) {
        fallbackBlocker = 'UNREGISTERED_ISRC';
        fallbackScore = 3;
        fallbackUrl = '#isrc-assign';
        fallbackBlurb = 'Track lacks an allocated ISRC code for digital revenue tracking.';
    } else if (!input.hasSplitsDocumented) {
        fallbackBlocker = 'MISSING_COLLABORATOR_SPLITS';
        fallbackScore = 3;
        fallbackUrl = '#splits';
        fallbackBlurb = 'Collaborator splits must be confirmed to avoid downstream royalty dispute holds.';
    } else if (!Number.isSafeInteger(input.territoriesDeclaredCount) || input.territoriesDeclaredCount <= 0) {
        fallbackBlocker = 'TERRITORY_CONFLICT';
        fallbackScore = 3;
        fallbackUrl = '#territories';
        fallbackBlurb = 'At least one distribution territory must be declared.';
    }

    const isReady = false;

    if (!judgmentsAvailable("judgeDistributionBlocker")) {
        return {
            blocker: fallbackBlocker,
            isReady,
            readinessScore: fallbackScore,
            unblockActionUrl: fallbackUrl,
            guidanceBlurb: fallbackBlurb,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                title: input.releaseTitle,
                fingerprinted: input.hasFingerprint,
                artResolution: `${input.coverArtWidth}x${input.coverArtHeight}`,
                isrc: input.hasIsrc,
                splits: input.hasSplitsDocumented,
                territories: input.territoriesDeclaredCount,
            },
            questions: {
                blocker: {
                    type: 'choice' as const,
                    instructions:
                        'Identify a missing requirement from the supplied preflight fields: ' +
                        'MISSING_QC_FINGERPRINT, NON_COMPLIANT_COVER_ART, UNREGISTERED_ISRC, ' +
                        'MISSING_COLLABORATOR_SPLITS, TERRITORY_CONFLICT, or READY_FOR_DELIVERY.',
                    criteria: {
                        MISSING_QC_FINGERPRINT: 'Master audio recording is missing acoustic fingerprint or broadcast QC.',
                        NON_COMPLIANT_COVER_ART: 'Artwork is under 3000x3000px or non-square format.',
                        UNREGISTERED_ISRC: 'Missing official ISRC sound recording identifier.',
                        MISSING_COLLABORATOR_SPLITS: 'Collaborator ownership percentages are undocumented.',
                        TERRITORY_CONFLICT: 'No distribution territories have been declared.',
                        READY_FOR_DELIVERY: 'No missing requirement is apparent in the supplied fields; release review remains required.',
                    },
                },
                readiness_score: {
                    type: 'score' as const,
                    instructions: 'Rate completeness of the supplied preflight fields across the ordered criteria levels from incomplete (lowest level) to apparently complete (highest level). This is not delivery clearance.',
                    criteria: [
                        'Missing multiple critical broadcast prerequisites.',
                        'Major blocker present requiring immediate asset correction.',
                        'Minor metadata gaps resolvable in 1 click.',
                        'Substantially complete; awaiting final sign-off.',
                        'Supplied fields appear complete; release review is still required.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const bloAns = ans?.blocker as { choice?: unknown } | undefined;
        const reaAns = ans?.readiness_score as { score?: unknown } | number | undefined;

        const selectedBlocker = bloAns?.choice;
        const readinessScore = boundedJudgmentNumber(reaAns, 'score', 4);
        if (typeof selectedBlocker !== 'string' || !DISTRIBUTION_BLOCKERS.has(selectedBlocker) || readinessScore === null) {
            return {
                blocker: fallbackBlocker,
                isReady: false,
                readinessScore: fallbackScore,
                unblockActionUrl: fallbackUrl,
                guidanceBlurb: 'Distribution judgment requires review before submission.',
            };
        }
        const resolvedBlocker: DistributionBlockerType = fallbackBlocker === 'REQUIRES_RELEASE_REVIEW' && selectedBlocker !== 'READY_FOR_DELIVERY'
            ? selectedBlocker as DistributionBlockerType
            : fallbackBlocker;
        const resolvedScore = Math.min(readinessScore + 1, fallbackScore);

        const urlMap: Record<DistributionBlockerType, string> = {
            MISSING_QC_FINGERPRINT: '#audio-qc',
            NON_COMPLIANT_COVER_ART: '#cover-art',
            UNREGISTERED_ISRC: '#isrc-assign',
            MISSING_COLLABORATOR_SPLITS: '#splits',
            TERRITORY_CONFLICT: '#territories',
            REQUIRES_RELEASE_REVIEW: '#release-review',
            READY_FOR_DELIVERY: '#submit',
        };

        return {
            blocker: resolvedBlocker,
            isReady: false,
            readinessScore: Math.max(1, Math.min(5, Math.round(resolvedScore) || fallbackScore)),
            unblockActionUrl: urlMap[resolvedBlocker] || fallbackUrl,
            guidanceBlurb: resolvedBlocker === 'REQUIRES_RELEASE_REVIEW'
                ? `Preflight fields for "${input.releaseTitle}" appear complete; release review is still required.`
                : `Distribution hold: ${resolvedBlocker}. Review the missing requirement before submission.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'distribution blocker guidance judgment', "judgeDistributionBlocker");
        return {
            blocker: fallbackBlocker,
            isReady,
            readinessScore: fallbackScore,
            unblockActionUrl: fallbackUrl,
            guidanceBlurb: fallbackBlurb,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 56: DDEX genre & cultural subculture classification (Domain: Distribution & Ingestion)
// ---------------------------------------------------------------------------

export type DdexPrimaryGenre =
    | 'Electronic'
    | 'Hip-Hop/Rap'
    | 'Alternative Rock'
    | 'R&B/Soul'
    | 'Pop'
    | 'Rock'
    | 'Country'
    | 'Jazz'
    | 'Folk/Singer-Songwriter'
    | 'Dance'
    | 'Metal'
    | 'Ambient/Experimental';

export interface DdexClassificationInput {
    trackTitle: string;
    artistName?: string;
    sonicDescriptors?: string[];
    lyricsOrNotes?: string;
    tempoBpm?: number;
}

export interface DdexClassificationVerdict {
    ddexPrimaryGenre: DdexPrimaryGenre;
    subGenreCultural: string;
    moodTags: string[];
    editorialPlaylistTarget: string;
    confidence: number;
}

/**
 * TypeSafe System One (Jev) DDEX genre and cultural subculture classifier:
 * Ingests audio acoustic hints, BPM, and track title to output standardized DDEX
 * genres and cultural micro-genre tags for DSP curation (<100ms).
 */
export async function judgeDdexGenreAndSubculture(
    input: DdexClassificationInput
): Promise<DdexClassificationVerdict> {
    const text = `${input.trackTitle} ${input.artistName || ''} ${(input.sonicDescriptors || []).join(' ')} ${input.lyricsOrNotes || ''}`.toLowerCase();

    let fallbackPrimary: DdexPrimaryGenre = 'Alternative Rock';
    let fallbackCultural = 'Indie Bedroom Pop';
    let fallbackMoods = ['melodic', 'warm', 'introspective'];
    let fallbackPlaylist = 'Fresh Finds: Indie';

    if (text.includes('detroit') || text.includes('techno') || text.includes('electro') || text.includes('synth') || text.includes('808') || text.includes('club')) {
        fallbackPrimary = 'Electronic';
        fallbackCultural = 'Detroit Electro-Soul';
        fallbackMoods = ['nocturnal', 'driving', 'analog'];
        fallbackPlaylist = 'Fresh Finds: Electronic';
    } else if (text.includes('trap') || text.includes('drill') || text.includes('hip hop') || text.includes('rap') || text.includes('bars') || text.includes('freestyle')) {
        fallbackPrimary = 'Hip-Hop/Rap';
        fallbackCultural = 'Dark Ambient Trap';
        fallbackMoods = ['heavy', 'energetic', 'gritty'];
        fallbackPlaylist = 'State of Mind';
    } else if (text.includes('lofi') || text.includes('lo-fi') || text.includes('chill') || text.includes('study') || text.includes('relax')) {
        fallbackPrimary = 'Electronic';
        fallbackCultural = 'Midnight Lo-Fi Chill';
        fallbackMoods = ['calm', 'nostalgic', 'mellow'];
        fallbackPlaylist = 'Lofi Beats';
    } else if (text.includes('acoustic') || text.includes('folk') || text.includes('fingerpick') || text.includes('unplugged')) {
        fallbackPrimary = 'Folk/Singer-Songwriter';
        fallbackCultural = 'Modern Indie Folk';
        fallbackMoods = ['organic', 'intimate', 'raw'];
        fallbackPlaylist = 'Roots & Acoustic';
    } else if (text.includes('soul') || text.includes('r&b') || text.includes('rnb') || text.includes('vocal')) {
        fallbackPrimary = 'R&B/Soul';
        fallbackCultural = 'Neo-Soul Groove';
        fallbackMoods = ['sensual', 'smooth', 'heartfelt'];
        fallbackPlaylist = 'Are & Be';
    } else if (text.includes('summer') || text.includes('reverie') || text.includes('dream') || text.includes('shoegaze')) {
        fallbackPrimary = 'Alternative Rock';
        fallbackCultural = 'Dream Pop / Shoegaze';
        fallbackMoods = ['dreamy', 'lush', 'warm'];
        fallbackPlaylist = 'Undercurrents';
    }

    if (!judgmentsAvailable("judgeDdexGenreAndSubculture")) {
        return {
            ddexPrimaryGenre: fallbackPrimary,
            subGenreCultural: fallbackCultural,
            moodTags: fallbackMoods,
            editorialPlaylistTarget: fallbackPlaylist,
            confidence: 0.95,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                title: input.trackTitle.slice(0, 150),
                artist: (input.artistName || '').slice(0, 100),
                descriptors: (input.sonicDescriptors || []).slice(0, 5),
                notes: (input.lyricsOrNotes || '').slice(0, 500),
                bpm: input.tempoBpm || 120,
            },
            questions: {
                primary_genre: {
                    type: 'choice' as const,
                    instructions:
                        'Select the primary DDEX standard distribution genre for this track.',
                    criteria: {
                        Electronic: 'Electronic music, techno, electro, synthwave, house, EDM.',
                        'Hip-Hop/Rap': 'Hip-hop, rap, trap, drill, boom-bap.',
                        'Alternative Rock': 'Alternative, indie rock, shoegaze, dream pop.',
                        'R&B/Soul': 'Contemporary R&B, neo-soul, classic soul.',
                        Pop: 'Contemporary pop, electro-pop, bedroom pop.',
                        Rock: 'Rock, hard rock, garage rock, punk.',
                        Country: 'Country, americana, bluegrass.',
                        Jazz: 'Jazz, fusion, instrumental jazz.',
                        'Folk/Singer-Songwriter': 'Acoustic folk, singer-songwriter, organic.',
                        Dance: 'Club dance, progressive house, festival dance.',
                        Metal: 'Heavy metal, deathcore, post-hardcore.',
                        'Ambient/Experimental': 'Ambient soundscapes, drone, modern classical experimental.',
                    },
                },
                fit_score: {
                    type: 'score' as const,
                    instructions: 'Rate the editorial playlist curation alignment across the ordered criteria levels from poor (lowest level) to prime spotlight (highest level).',
                    criteria: [
                        'Niche, misaligned with major editorial curation.',
                        'Marginal playlist compatibility.',
                        'Solid placement matching tempo and genre expectations.',
                        'Strong playlist candidate with high listener retention.',
                        'Prime flagship editorial feature candidate.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedGenres: readonly DdexPrimaryGenre[] = [
            'Electronic', 'Hip-Hop/Rap', 'Alternative Rock', 'R&B/Soul', 'Pop', 'Rock',
            'Country', 'Jazz', 'Folk/Singer-Songwriter', 'Dance', 'Metal', 'Ambient/Experimental',
        ];
        const genAns = ans?.primary_genre;
        const fitAns = ans?.fit_score as { score?: unknown } | number | undefined;

        const resolvedGenre = whitelistedChoice(genAns, allowedGenres) ?? fallbackPrimary;
        const resolvedFit = oneIndexedScore(fitAns, 4);
        const choiceConf = boundedConfidenceValue(genAns);

        return {
            ddexPrimaryGenre: resolvedGenre,
            subGenreCultural: fallbackCultural,
            moodTags: fallbackMoods,
            editorialPlaylistTarget: `${fallbackPlaylist} (Tier ${resolvedFit}/5)`,
            confidence: choiceConf ?? 0.96,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'ddex genre classification judgment', "judgeDdexGenreAndSubculture");
        return {
            ddexPrimaryGenre: fallbackPrimary,
            subGenreCultural: fallbackCultural,
            moodTags: fallbackMoods,
            editorialPlaylistTarget: fallbackPlaylist,
            confidence: 0.95,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 57: Audio-Driven Fan Merch SKU Recommendation (Domain: E-Commerce)
// ---------------------------------------------------------------------------

export type MerchSkuRecommendation =
    | 'HEAVYWEIGHT_BOXY_TEE'
    | 'VINTAGE_WASH_HOODIE'
    | 'EMBROIDERED_DAD_CAP'
    | 'LIMITED_VINYL_RECORD'
    | 'CANVAS_TOTE_BAG'
    | 'TOUR_POSTER_PRINT';

export interface AudioMerchSkuInput {
    trackTitle: string;
    genre: string;
    culturalSubgenre?: string;
    energyLevel: 'low' | 'medium' | 'high' | 'peak';
    dominantAesthetic: string;
}

export interface AudioMerchSkuVerdict {
    recommendedSku: MerchSkuRecommendation;
    recommendedColorway: string;
    retailPriceUsd: number;
    estimatedMarginPercent: number;
    conversionPitch: string;
}

/**
 * TypeSafe System One (Jev) audio sentiment to POD merch SKU converter:
 * Dynamically predicts the highest-converting print-on-demand product SKU directly
 * matching the listener's audio immersion state (<100ms).
 */
export async function judgeAudioDrivenMerchSku(
    input: AudioMerchSkuInput
): Promise<AudioMerchSkuVerdict> {
    const genre = input.genre.toLowerCase();
    const aesthetic = input.dominantAesthetic.toLowerCase();

    let fallbackSku: MerchSkuRecommendation = 'HEAVYWEIGHT_BOXY_TEE';
    let fallbackColorway = 'Vintage Washed Black';
    let fallbackPrice = 38;
    let fallbackMargin = 62;
    let fallbackPitch = `Official heavyweight boxy tee inspired by the sonic world of "${input.trackTitle}".`;

    if (input.energyLevel === 'peak' || genre.includes('techno') || genre.includes('electronic') || aesthetic.includes('cyber')) {
        fallbackSku = 'HEAVYWEIGHT_BOXY_TEE';
        fallbackColorway = 'Pitch Black / Neon Cyan screen';
        fallbackPrice = 42;
        fallbackMargin = 65;
        fallbackPitch = `Club-ready heavyweight boxy tee engineered for nocturnal listening.`;
    } else if (input.energyLevel === 'low' || genre.includes('lofi') || genre.includes('ambient') || genre.includes('folk')) {
        fallbackSku = 'VINTAGE_WASH_HOODIE';
        fallbackColorway = 'Muted Charcoal / Faded Slate';
        fallbackPrice = 68;
        fallbackMargin = 58;
        fallbackPitch = `Ultra-soft fleece oversized hoodie curated for chilled late-night sessions.`;
    } else if (genre.includes('hip-hop') || genre.includes('trap')) {
        fallbackSku = 'EMBROIDERED_DAD_CAP';
        fallbackColorway = 'Stonewashed Black / Raised Embroidery';
        fallbackPrice = 32;
        fallbackMargin = 64;
        fallbackPitch = `Low-profile heavyweight dad cap featuring minimal embroidered iconography.`;
    } else if (aesthetic.includes('vinyl') || genre.includes('jazz') || genre.includes('soul')) {
        fallbackSku = 'LIMITED_VINYL_RECORD';
        fallbackColorway = 'Translucent Amber 180g Wax';
        fallbackPrice = 34;
        fallbackMargin = 60;
        fallbackPitch = `Limited-edition 180g heavyweight collector wax with archival jacket.`;
    }

    if (!judgmentsAvailable("judgeAudioDrivenMerchSku")) {
        return {
            recommendedSku: fallbackSku,
            recommendedColorway: fallbackColorway,
            retailPriceUsd: fallbackPrice,
            estimatedMarginPercent: fallbackMargin,
            conversionPitch: fallbackPitch,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                title: input.trackTitle.slice(0, 150),
                genre: input.genre,
                energy: input.energyLevel,
                aesthetic: input.dominantAesthetic,
            },
            questions: {
                recommended_sku: {
                    type: 'choice' as const,
                    instructions:
                        'Select the optimal fan merch product SKU that matches the song genre, aesthetic, and energy.',
                    criteria: {
                        HEAVYWEIGHT_BOXY_TEE: 'Streetwear heavyweight boxy t-shirt with screen print.',
                        VINTAGE_WASH_HOODIE: 'Oversized garment-dyed fleece hoodie.',
                        EMBROIDERED_DAD_CAP: 'Unstructured cotton twill strapback cap with raised embroidery.',
                        LIMITED_VINYL_RECORD: 'Physical 12-inch 180g lathe-cut or vinyl press record.',
                        CANVAS_TOTE_BAG: 'Heavyweight organic cotton tote bag for lifestyle/indie fans.',
                        TOUR_POSTER_PRINT: 'Archival museum-grade silkscreen concert tour poster.',
                    },
                },
                conversion_score: {
                    type: 'score' as const,
                    instructions: 'Score the purchase intent likelihood across the ordered criteria levels from unlikely impulse buy (lowest level) to immediate must-have merch (highest level).',
                    criteria: [
                        'Low emotional connection between audio and product.',
                        'Generic apparel; low conversion velocity.',
                        'Standard viable band merch offering.',
                        'Strong aesthetic alignment driving fan impulse buy.',
                        'Cult grail status; immediate sellout potential.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const skuAns = ans?.recommended_sku as { choice?: unknown } | undefined;
        const scAns = ans?.conversion_score as { score?: unknown } | number | undefined;

        const allowedSkus: readonly MerchSkuRecommendation[] = [
            'HEAVYWEIGHT_BOXY_TEE',
            'VINTAGE_WASH_HOODIE',
            'EMBROIDERED_DAD_CAP',
            'LIMITED_VINYL_RECORD',
            'CANVAS_TOTE_BAG',
            'TOUR_POSTER_PRINT',
        ];
        const resolvedSku = whitelistedChoice(skuAns, allowedSkus) ?? fallbackSku;
        const resolvedScore = oneIndexedScore(scAns, 4);

        return {
            recommendedSku: resolvedSku,
            recommendedColorway: fallbackColorway,
            retailPriceUsd: fallbackPrice,
            estimatedMarginPercent: fallbackMargin,
            conversionPitch: `${fallbackPitch} (Impulse intent: ${resolvedScore}/5)`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'fan to merch sku judgment', "judgeAudioDrivenMerchSku");
        return {
            recommendedSku: fallbackSku,
            recommendedColorway: fallbackColorway,
            retailPriceUsd: fallbackPrice,
            estimatedMarginPercent: fallbackMargin,
            conversionPitch: fallbackPitch,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 58: Ingestion Master Audio Loudness & Peak Normalization Compliance (Domain: Audio Engineering)
// ---------------------------------------------------------------------------

export type NormalizationTargetPlatform =
    | 'SPOTIFY'
    | 'APPLE_MUSIC'
    | 'YOUTUBE'
    | 'TIDAL'
    | 'CLUB_DJ';

export type NormalizationStatus =
    | 'PASSED_COMPLIANT'
    | 'NEEDS_ATTENUATION'
    | 'NEEDS_LIMITER_BOOST'
    | 'CLIPPING_HAZARD';

export interface MasterAudioNormalizationInput {
    trackTitle: string;
    integratedLufs: number; // e.g. -14.2
    truePeakDb: number; // e.g. -1.0
    dynamicRangeLu?: number; // e.g. 8.5
    targetPlatform?: NormalizationTargetPlatform;
}

export interface MasterAudioNormalizationVerdict {
    status: NormalizationStatus;
    targetPlatform: NormalizationTargetPlatform;
    targetLufs: number;
    gainOffsetDb: number;
    isClippingHazard: boolean;
    advisoryBlurb: string;
}

/**
 * TypeSafe System One (Jev) audio master normalization compliance gatekeeper:
 * Evaluates uploaded master recording against DSP broadcast loudness standards
 * (-14 LUFS Spotify, -16 LUFS Apple Music, -14 LUFS YouTube) in <100ms.
 */
export async function judgeAudioMasterNormalization(
    input: MasterAudioNormalizationInput
): Promise<MasterAudioNormalizationVerdict> {
    const platform = input.targetPlatform || 'SPOTIFY';
    const targetLufsMap: Record<NormalizationTargetPlatform, number> = {
        SPOTIFY: -14.0,
        APPLE_MUSIC: -16.0,
        YOUTUBE: -14.0,
        TIDAL: -14.0,
        CLUB_DJ: -9.0,
    };

    const targetLufs = targetLufsMap[platform];
    const gainOffsetDb = Math.round((targetLufs - input.integratedLufs) * 10) / 10;
    const isClipping = input.truePeakDb > -0.5;

    let fallbackStatus: NormalizationStatus = 'PASSED_COMPLIANT';
    let fallbackBlurb = `Master audio meets broadcast target of ${targetLufs} LUFS for ${platform}.`;

    if (isClipping) {
        fallbackStatus = 'CLIPPING_HAZARD';
        fallbackBlurb = `True peak reaches ${input.truePeakDb} dBTP (exceeds -0.5 dBTP safety ceiling). Intersample clipping will occur on lossy AAC/MP3 transcoding.`;
    } else if (input.integratedLufs > targetLufs + 2.0) {
        fallbackStatus = 'NEEDS_ATTENUATION';
        fallbackBlurb = `Master is ${Math.abs(gainOffsetDb)} dB louder than target (${input.integratedLufs} LUFS vs ${targetLufs} LUFS). DSP will apply downward gain reduction.`;
    } else if (input.integratedLufs < targetLufs - 3.0) {
        fallbackStatus = 'NEEDS_LIMITER_BOOST';
        fallbackBlurb = `Master is quiet (${input.integratedLufs} LUFS). Consider mastering limiter boost of ~${gainOffsetDb} dB to reach broadcast competitive volume.`;
    }

    if (!judgmentsAvailable("judgeAudioMasterNormalization")) {
        return {
            status: fallbackStatus,
            targetPlatform: platform,
            targetLufs,
            gainOffsetDb,
            isClippingHazard: isClipping,
            advisoryBlurb: fallbackBlurb,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                title: input.trackTitle.slice(0, 150),
                platform,
                lufs: input.integratedLufs,
                true_peak: input.truePeakDb,
                dynamic_range: input.dynamicRangeLu || 8.0,
            },
            questions: {
                compliance_status: {
                    type: 'choice' as const,
                    instructions:
                        'Assess DSP broadcast normalization compliance for this master recording.',
                    criteria: {
                        PASSED_COMPLIANT: 'Master loudness and true peak comply with streaming platform specs.',
                        NEEDS_ATTENUATION: 'Track is mastered significantly hot; DSP normalization will turn it down.',
                        NEEDS_LIMITER_BOOST: 'Track is mastered below streaming targets; will sound quiet compared to reference tracks.',
                        CLIPPING_HAZARD: 'True peak exceeds intersample ceiling (-0.5 dBTP), risking distortion on lossy encoding.',
                    },
                },
                is_safe_for_transcoding: {
                    type: 'noul' as const,
                    instructions: 'Is this audio master free of intersample clipping hazards during lossy codec transcoding?',
                    criteria: {
                        true: 'True peak <= -0.5 dBTP; safe from codec distortion.',
                        false: 'True peak > -0.5 dBTP; high distortion risk on lossy compression.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const allowedStatuses: readonly NormalizationStatus[] = [
            'PASSED_COMPLIANT', 'NEEDS_ATTENUATION', 'NEEDS_LIMITER_BOOST', 'CLIPPING_HAZARD',
        ];
        const noAns = ans?.is_safe_for_transcoding as { noul?: unknown } | undefined;

        const resolvedStatus = whitelistedChoice(ans?.compliance_status, allowedStatuses) ?? fallbackStatus;
        const safeProb = boundedJudgmentNumber(noAns, 'noul', 1);
        const clippingHazard = isClipping || safeProb === null || safeProb <= 0.5;

        return {
            status: resolvedStatus,
            targetPlatform: platform,
            targetLufs,
            gainOffsetDb,
            isClippingHazard: clippingHazard,
            advisoryBlurb: fallbackBlurb,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'master audio normalization judgment', "judgeAudioMasterNormalization");
        return {
            status: fallbackStatus,
            targetPlatform: platform,
            targetLufs,
            gainOffsetDb,
            isClippingHazard: isClipping,
            advisoryBlurb: fallbackBlurb,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 59: Specialist Agent Target Router (Domain: Core UX / Shell)
// ---------------------------------------------------------------------------

export type SpecialistAgentTarget =
    | 'generalist'
    | 'creative'
    | 'legal'
    | 'marketing'
    | 'finance'
    | 'distribution'
    | 'publishing'
    | 'road'
    | 'producer';

export interface SpecialistAgentRoutingInput {
    userPrompt: string;
    activeModule?: string;
}

export interface SpecialistAgentRoutingVerdict {
    targetAgentId: SpecialistAgentTarget;
    confidence: number;
    reasoning: string;
    isModuleMisaligned: boolean;
}

export async function judgeTargetSpecialistAgent(
    input: SpecialistAgentRoutingInput
): Promise<SpecialistAgentRoutingVerdict> {
    const prompt = input.userPrompt.toLowerCase();
    const active = (input.activeModule || 'generalist').toLowerCase();

    let fallbackTarget: SpecialistAgentTarget = 'generalist';
    let fallbackReason = 'Generalist management routing for multi-domain prompt.';

    if (prompt.includes('split') || prompt.includes('contract') || prompt.includes('clause') || prompt.includes('attorney') || prompt.includes('recoup') || prompt.includes('agreement') || prompt.includes('trademark') || prompt.includes('nda')) {
        fallbackTarget = 'legal';
        fallbackReason = 'Legal specialist identified via contract/rights/split keywords.';
    } else if (prompt.includes('cover') || prompt.includes('video') || prompt.includes('artwork') || prompt.includes('visual') || prompt.includes('font') || prompt.includes('poster') || prompt.includes('palette') || prompt.includes('merch design')) {
        fallbackTarget = 'creative';
        fallbackReason = 'Creative director identified via visual asset keywords.';
    } else if (prompt.includes('royalty') || prompt.includes('tax') || prompt.includes('expense') || prompt.includes('w-9') || prompt.includes('payout') || prompt.includes('revenue') || prompt.includes('deduct')) {
        fallbackTarget = 'finance';
        fallbackReason = 'Finance manager identified via accounting/tax/royalty keywords.';
    } else if (prompt.includes('dsp') || prompt.includes('spotify') || prompt.includes('apple music') || prompt.includes('isrc') || prompt.includes('upc') || prompt.includes('distro') || prompt.includes('metadata') || prompt.includes('takedown')) {
        fallbackTarget = 'distribution';
        fallbackReason = 'Distribution specialist identified via DSP/ISRC/catalog delivery keywords.';
    } else if (prompt.includes('campaign') || prompt.includes('tiktok') || prompt.includes('instagram') || prompt.includes('ad spend') || prompt.includes('pitch') || prompt.includes('press release') || prompt.includes('pr')) {
        fallbackTarget = 'marketing';
        fallbackReason = 'Marketing specialist identified via campaign/press/social keywords.';
    } else if (prompt.includes('mix') || prompt.includes('master') || prompt.includes('lufs') || prompt.includes('stem') || prompt.includes('eq') || prompt.includes('frequency') || prompt.includes('audio compression')) {
        fallbackTarget = 'producer';
        fallbackReason = 'Audio producer identified via mixing/mastering keywords.';
    } else if (prompt.includes('pro') || prompt.includes('ascap') || prompt.includes('bmi') || prompt.includes('sync') || prompt.includes('publishing') || prompt.includes('mechanical')) {
        fallbackTarget = 'publishing';
        fallbackReason = 'Publishing agent identified via PRO/sync/mechanical rights keywords.';
    } else if (prompt.includes('tour') || prompt.includes('venue') || prompt.includes('gig') || prompt.includes('hotel') || prompt.includes('booking') || prompt.includes('rider')) {
        fallbackTarget = 'road';
        fallbackReason = 'Road manager identified via touring/venue/booking keywords.';
    }

    const isMisaligned = active !== 'generalist' && active !== fallbackTarget && fallbackTarget !== 'generalist';

    if (!judgmentsAvailable("judgeTargetSpecialistAgent")) {
        return {
            targetAgentId: fallbackTarget,
            confidence: 0.85,
            reasoning: fallbackReason,
            isModuleMisaligned: isMisaligned,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                prompt: input.userPrompt.slice(0, 400),
                activeModule: active,
            },
            questions: {
                target_agent: {
                    type: 'choice' as const,
                    instructions:
                        'A music artist entered a prompt while working inside an active indii module. ' +
                        'Select the single specialist agent best qualified to execute this instruction: ' +
                        'creative, legal, marketing, finance, distribution, publishing, road, producer, or generalist.',
                    criteria: {
                        creative: 'Visual identity, album covers, video direction, typography, brand assets, photo shoots.',
                        legal: 'Contracts, split sheets, rights ownership, trademark, legal risk, sync deal terms.',
                        marketing: 'Fan campaigns, ad spend, social strategy, press releases, playlist pitching.',
                        finance: 'Royalties, expense classification, tax forms (W-9), statement parsing, budgets.',
                        distribution: 'DSP delivery, DDEX metadata, ISRC/UPC validation, takedown troubleshooting.',
                        publishing: 'PRO registration (ASCAP/BMI), mechanical royalties, composition catalog.',
                        road: 'Tour booking, venues, hospitality riders, travel logistics, live performance prep.',
                        producer: 'Audio engineering, stem separation, LUFS mastering, frequency masking, mixing.',
                        generalist: 'Holistic career strategy, cross-functional coordination, or ambiguous questions.',
                    },
                },
                confidence_score: {
                    type: 'score' as const,
                    instructions: 'Rate routing confidence across the ordered criteria levels from ambiguous/uncertain (lowest level) to undoubted domain match (highest level).',
                    criteria: [
                        'Ambiguous or multi-disciplinary inquiry.',
                        'Plausible fit with minor cross-domain overlap.',
                        'Solid domain match with clear standard intent.',
                        'Strong specialist match with domain terminology.',
                        'Definitive specialist domain match.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedTargets: readonly SpecialistAgentTarget[] = [
            'creative', 'legal', 'marketing', 'finance', 'distribution', 'publishing', 'road', 'producer', 'generalist',
        ];
        const targetAns = ans?.target_agent;
        const confAns = ans?.confidence_score as { score?: unknown } | number | undefined;

        const targetChoice = whitelistedChoice(targetAns, allowedTargets);
        const targetChoiceConf = boundedConfidenceValue(targetAns);
        const rawScore = oneIndexedScore(confAns, 4);
        const scoreConf = Math.min(1.0, Math.max(0.2, rawScore / 5));
        const resolvedConf = targetChoiceConf !== null && (confAns === undefined || targetChoiceConf < scoreConf)
            ? targetChoiceConf
            : scoreConf;
        const resolvedTarget = targetChoice !== null && resolvedConf >= 0.45 ? targetChoice : fallbackTarget;
        const finalMisaligned = active !== 'generalist' && active !== resolvedTarget && resolvedTarget !== 'generalist';

        return {
            targetAgentId: resolvedTarget,
            confidence: resolvedConf,
            reasoning: `System One routed to ${resolvedTarget} (confidence ${(resolvedConf * 100).toFixed(0)}%).`,
            isModuleMisaligned: finalMisaligned,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'specialist agent target router judgment', "judgeTargetSpecialistAgent");
        return {
            targetAgentId: fallbackTarget,
            confidence: 0.85,
            reasoning: fallbackReason,
            isModuleMisaligned: isMisaligned,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 60: Prompt Actionability & Deliverable Scorer (Domain: Core UX / Shell)
// ---------------------------------------------------------------------------

export interface PromptActionabilityInput {
    promptText: string;
    domainContext?: string;
}

export interface PromptActionabilityVerdict {
    specificityScore: number; // 1 to 5
    hasDeliverable: boolean;
    missingParameters: string[];
    suggestedAugmentation: string;
    isReadyForExecution: boolean;
}
