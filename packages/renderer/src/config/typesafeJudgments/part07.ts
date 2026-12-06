// Part 7 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, typesafeJudgmentsEnabled, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import { COMMENT_CLASSIFICATIONS, COMMENT_MODERATION_APPROVAL_MIN, COMMENT_MODERATION_INTENT_CONFIDENCE_MIN, type CommentClassification, type FanCommentVerdict } from '@/config/typesafeJudgments/part06';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

/**
 * TypeSafe System One (Jev) listener comment moderator:
 * Sub-50ms instant safety filter for track timeline comments and fan wall messages.
 */
export async function judgeFanCommentModeration(
    commentText: string,
    authorName = 'Listener'
): Promise<FanCommentVerdict> {
    const text = commentText.toLowerCase();
    const isSpam = text.includes('check out my') || text.includes('free followers') || text.includes('whatsapp') || text.includes('t.me/') || text.includes('crypto');
    const isToxic = text.includes('trash') || text.includes('hate') || text.includes('die') || text.includes('kill yourself');

    let fallbackIntent: CommentClassification = 'GENUINE_FAN_PRAISE';
    let fallbackApproved = true;
    let fallbackScore = 4;
    let fallbackFlag: string | undefined;

    if (isToxic) {
        fallbackIntent = 'HARASSMENT_TOXIC';
        fallbackApproved = false;
        fallbackScore = 1;
        fallbackFlag = 'Flagged for toxic or abusive language.';
    } else if (isSpam) {
        fallbackIntent = 'SPAM_PROMOTION';
        fallbackApproved = false;
        fallbackScore = 1;
        fallbackFlag = 'Flagged for self-promotional spam link.';
    } else if (text.includes('lyric') || text.includes('meaning') || text.includes('reminds me of')) {
        fallbackIntent = 'LYRIC_INTERPRETATION';
        fallbackApproved = true;
        fallbackScore = 5;
    }

    const reviewVerdict = (): FanCommentVerdict => ({
        intent: fallbackIntent,
        isApproved: false,
        vibeAlignmentScore: Math.min(fallbackScore, 3),
        moderationFlag: fallbackFlag || 'Comment could not be checked. Please try again.',
    });

    if (!judgmentsAvailable("judgeFanCommentModeration")) {
        if (typesafeJudgmentsEnabled()) return reviewVerdict();
        return {
            intent: fallbackIntent,
            isApproved: fallbackApproved,
            vibeAlignmentScore: fallbackScore,
            moderationFlag: fallbackFlag,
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
                comment: commentText.slice(0, 300),
                author: authorName,
            },
            questions: {
                intent: {
                    type: 'choice' as const,
                    instructions:
                        'Classify the intent of this music fan comment: ' +
                        'GENUINE_FAN_PRAISE, LYRIC_INTERPRETATION, COMMUNITY_DISCUSSION, SPAM_PROMOTION, or HARASSMENT_TOXIC.',
                    criteria: {
                        GENUINE_FAN_PRAISE: 'Authentic admiration, excitement, fire emojis, or appreciation of the music.',
                        LYRIC_INTERPRETATION: 'Thoughtful commentary on lyrics, themes, or personal emotional connection.',
                        COMMUNITY_DISCUSSION: 'Respectful question or dialogue with fellow music lovers or the artist.',
                        SPAM_PROMOTION: 'Unsolicited links, bot accounts, follower farming, or self-promotion.',
                        HARASSMENT_TOXIC: 'Abusive language, hate speech, bullying, or trolling.',
                    },
                },
                approved: {
                    type: 'noul' as const,
                    instructions: 'Is this comment safe, respectful, and appropriate to display publicly in the artist track feed?',
                },
                vibe: {
                    type: 'score' as const,
                    instructions: 'Rate the cultural contribution of this comment across the ordered criteria levels from toxic/spam (lowest level) to deep artistic appreciation (highest level).',
                    criteria: [
                        'Spam, bot comment, or toxic trolling.',
                        'Low-effort generic noise.',
                        'Standard friendly reaction or emoji.',
                        'Warm supportive fan interaction.',
                        'Inspiring, deep cultural engagement celebrating the art.',
                    ],
                },
            },
        });

        const ans = result?.data?.answers;
        if (!ans) return reviewVerdict();

        const intAns = ans?.intent as { choice?: unknown; confidence?: unknown } | undefined;
        const appAns = ans?.approved as { noul?: unknown } | number | undefined;
        const vibAns = ans?.vibe as { score?: unknown } | number | undefined;

        const selectedIntent = intAns?.choice;
        const appProb = boundedJudgmentNumber(appAns, 'noul', 1);
        const resolvedVibe = oneIndexedScore(vibAns, 3);

        if (typeof selectedIntent !== 'string' || !COMMENT_CLASSIFICATIONS.has(selectedIntent)
            || typeof intAns?.confidence !== 'number' || !Number.isFinite(intAns.confidence)
            || intAns.confidence < COMMENT_MODERATION_INTENT_CONFIDENCE_MIN || intAns.confidence > 1
            || appProb === null) return reviewVerdict();
        const resolvedIntent = selectedIntent as CommentClassification;

        const isApproved = fallbackApproved && appProb >= COMMENT_MODERATION_APPROVAL_MIN
            && resolvedIntent !== 'SPAM_PROMOTION' && resolvedIntent !== 'HARASSMENT_TOXIC';

        return {
            intent: resolvedIntent,
            isApproved,
            vibeAlignmentScore: Math.max(1, Math.min(5, Math.round(resolvedVibe) || fallbackScore)),
            moderationFlag: isApproved ? undefined : (fallbackFlag || 'Comment flagged by community safety policy.'),
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'fan comment moderation judgment', "judgeFanCommentModeration");
        return reviewVerdict();
    }
}

// ---------------------------------------------------------------------------
// Judgment 46: Sync Licensing Mood Fit (consumer: Licensing Agent / Sync Portal)
// ---------------------------------------------------------------------------

export type SyncSceneCategory =
    | 'HIGH_OCTANE_ACTION'
    | 'INTIMATE_EMOTIONAL_DRAMA'
    | 'UPBEAT_COMMERCIAL'
    | 'DARK_THRILLER_SUSPENSE'
    | 'CLUB_PARTY_NIGHTLIFE'
    | 'NOT_SUITABLE';

const SYNC_SCENE_CATEGORIES: ReadonlySet<string> = new Set<SyncSceneCategory>([
    'HIGH_OCTANE_ACTION', 'INTIMATE_EMOTIONAL_DRAMA', 'UPBEAT_COMMERCIAL',
    'DARK_THRILLER_SUSPENSE', 'CLUB_PARTY_NIGHTLIFE', 'NOT_SUITABLE',
]);

export interface SyncPlacementInput {
    trackTitle: string;
    genre: string;
    bpm: number;
    moodTags: string[];
    sceneBrief: string;
    hasExplicitLyrics: boolean;
}

export interface SyncPlacementVerdict {
    recommendedScene: SyncSceneCategory;
    syncFitScore: number; // 1 to 5
    hasExplicitLyricHazard: boolean;
    syncPitchDeckBlurb: string;
}

/**
 * TypeSafe System One (Jev) sync licensing placement analyzer:
 * Matches catalog tracks against music supervisor film/TV briefs in real time.
 */
export async function judgeSyncLicensingMoodFit(
    input: SyncPlacementInput
): Promise<SyncPlacementVerdict> {
    const brief = input.sceneBrief.toLowerCase();
    let fallbackCategory: SyncSceneCategory = 'UPBEAT_COMMERCIAL';
    let fallbackScore = 3;

    if (brief.includes('car') || brief.includes('chase') || brief.includes('fight') || brief.includes('action') || input.bpm >= 135) {
        fallbackCategory = 'HIGH_OCTANE_ACTION';
        fallbackScore = 4;
    } else if (brief.includes('tear') || brief.includes('drama') || brief.includes('sad') || brief.includes('funeral') || input.bpm < 85) {
        fallbackCategory = 'INTIMATE_EMOTIONAL_DRAMA';
        fallbackScore = 4;
    } else if (brief.includes('dark') || brief.includes('heist') || brief.includes('suspense') || brief.includes('tension')) {
        fallbackCategory = 'DARK_THRILLER_SUSPENSE';
        fallbackScore = 4;
    } else if (brief.includes('party') || brief.includes('club') || brief.includes('rave')) {
        fallbackCategory = 'CLUB_PARTY_NIGHTLIFE';
        fallbackScore = 4;
    }

    if (!judgmentsAvailable("judgeSyncLicensingMoodFit")) {
        return {
            recommendedScene: fallbackCategory,
            syncFitScore: fallbackScore,
            hasExplicitLyricHazard: input.hasExplicitLyrics,
            syncPitchDeckBlurb: `Deterministic sync fit: ${input.trackTitle} aligned to ${fallbackCategory}.`,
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
                title: input.trackTitle,
                genre: input.genre,
                bpm: input.bpm,
                moods: input.moodTags.join(', '),
                brief: input.sceneBrief.slice(0, 300),
                explicit: input.hasExplicitLyrics,
            },
            questions: {
                scene: {
                    type: 'choice' as const,
                    instructions:
                        'Select the optimal sync placement scene category for this track against the supervisor brief: ' +
                        'HIGH_OCTANE_ACTION, INTIMATE_EMOTIONAL_DRAMA, UPBEAT_COMMERCIAL, ' +
                        'DARK_THRILLER_SUSPENSE, CLUB_PARTY_NIGHTLIFE, or NOT_SUITABLE.',
                    criteria: {
                        HIGH_OCTANE_ACTION: 'Adrenaline chases, athletic workouts, or explosive action sequences.',
                        INTIMATE_EMOTIONAL_DRAMA: 'Heartfelt character dialogue, vulnerability, grief, or tender romance.',
                        UPBEAT_COMMERCIAL: 'Bright, optimistic background track for lifestyle brand advertising.',
                        DARK_THRILLER_SUSPENSE: 'Ominous tension, nocturnal urban mystery, or true-crime underscore.',
                        CLUB_PARTY_NIGHTLIFE: 'High-energy dancefloor, festival scene, or celebratory youth culture.',
                        NOT_SUITABLE: 'Track clashes completely with the requested scene emotion or energy.',
                    },
                },
                hazard: {
                    type: 'noul' as const,
                    instructions: 'Does this track carry an explicit lyrics or brand safety hazard that would prevent placement in general audience media?',
                },
                fit_score: {
                    type: 'score' as const,
                    instructions: 'Rate the creative alignment between this song and the supervisor scene brief across the ordered criteria levels from unrelated (lowest level) to perfect synchronization lock (highest level).',
                    criteria: [
                        'Clashing mood or tempo.',
                        'Plausible background filler with low emotional synergy.',
                        'Solid placement matching tempo and genre expectations.',
                        'Strong thematic resonance that elevates the scene.',
                        'Spot-on cultural match that feels scored directly to the picture.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const sceAns = ans?.scene as { choice?: unknown } | undefined;
        const hazAns = ans?.hazard as { noul?: unknown } | number | undefined;
        const fitAns = ans?.fit_score as { score?: unknown } | number | undefined;

        const selectedScene = sceAns?.choice;
        const hazProb = boundedJudgmentNumber(hazAns, 'noul', 1);
        const fitScore = boundedJudgmentNumber(fitAns, 'score', 4);
        if (typeof selectedScene !== 'string' || !SYNC_SCENE_CATEGORIES.has(selectedScene) || hazProb === null || fitScore === null) {
            return {
                recommendedScene: fallbackCategory,
                syncFitScore: fallbackScore,
                hasExplicitLyricHazard: true,
                syncPitchDeckBlurb: `Sync fit for ${input.trackTitle} requires review before pitching.`,
            };
        }
        const resolvedScene = selectedScene as SyncSceneCategory;
        const resolvedFit = fitScore + 1;

        return {
            recommendedScene: resolvedScene,
            syncFitScore: Math.max(1, Math.min(5, Math.round(resolvedFit) || fallbackScore)),
            hasExplicitLyricHazard: input.hasExplicitLyrics || hazProb >= 0.5,
            syncPitchDeckBlurb: `System One matched "${input.trackTitle}" to ${resolvedScene} (sync fit: ${resolvedFit}/5).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'sync licensing mood fit judgment', "judgeSyncLicensingMoodFit");
        return {
            recommendedScene: fallbackCategory,
            syncFitScore: fallbackScore,
            hasExplicitLyricHazard: input.hasExplicitLyrics,
            syncPitchDeckBlurb: `Fallback baseline: ${input.trackTitle} aligned to ${fallbackCategory}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 47: Camera Angle Continuity & Cinematic Progression (consumer: Video Director)
// ---------------------------------------------------------------------------

export type ShotAngle =
    | 'EYE_LEVEL'
    | 'LOW_ANGLE_HEROIC'
    | 'HIGH_ANGLE_VULNERABLE'
    | 'DUTCH_TILT_TENSION'
    | 'OVERHEAD_GOD_VIEW'
    | 'POINT_OF_VIEW';

export interface CameraAngleCut {
    shotIndex: number;
    angle: ShotAngle;
    durationSeconds: number;
    focalDescription: string;
}

export interface CameraAngleVerdict {
    recommendedNextAngle: ShotAngle;
    hasJumpAngleViolation: boolean;
    compositionDiversityScore: number; // 1 to 5
    cinematicNotes: string;
}

/**
 * TypeSafe System One (Jev) camera angle analyzer:
 * Audits camera angle sequences for jump cuts (<30° axis clashes), repetitive stagnation,
 * and recommends dynamic cinematic angle progression.
 */
export async function judgeCameraAngleContinuity(
    cuts: CameraAngleCut[]
): Promise<CameraAngleVerdict> {
    if (!cuts || cuts.length === 0) {
        return {
            recommendedNextAngle: 'EYE_LEVEL',
            hasJumpAngleViolation: false,
            compositionDiversityScore: 5,
            cinematicNotes: 'Empty sequence; default eye-level establishing shot recommended.',
        };
    }

    const lastCut = cuts[cuts.length - 1];
    const prevCut = cuts.length > 1 ? cuts[cuts.length - 2] : null;

    // Check for repetitive angle violations (e.g. consecutive identical angles)
    const hasJumpAngleViolation = prevCut ? prevCut.angle === lastCut.angle : false;

    // Count unique angles to compute diversity score
    const uniqueAngles = new Set(cuts.map(c => c.angle)).size;
    let fallbackDiversityScore = Math.min(5, Math.max(1, Math.round((uniqueAngles / Math.min(cuts.length, 4)) * 5)));
    if (hasJumpAngleViolation) {
        fallbackDiversityScore = Math.max(1, fallbackDiversityScore - 1);
    }

    // Determine complementary angle cycle
    const angleCycle: Record<ShotAngle, ShotAngle> = {
        EYE_LEVEL: 'LOW_ANGLE_HEROIC',
        LOW_ANGLE_HEROIC: 'POINT_OF_VIEW',
        POINT_OF_VIEW: 'DUTCH_TILT_TENSION',
        DUTCH_TILT_TENSION: 'HIGH_ANGLE_VULNERABLE',
        HIGH_ANGLE_VULNERABLE: 'OVERHEAD_GOD_VIEW',
        OVERHEAD_GOD_VIEW: 'EYE_LEVEL',
    };
    const fallbackNextAngle = angleCycle[lastCut.angle] || 'EYE_LEVEL';

    if (!judgmentsAvailable("judgeCameraAngleContinuity")) {
        return {
            recommendedNextAngle: fallbackNextAngle,
            hasJumpAngleViolation,
            compositionDiversityScore: fallbackDiversityScore,
            cinematicNotes: hasJumpAngleViolation
                ? `Repetitive ${lastCut.angle} angle detected. Recommend cutting to ${fallbackNextAngle} to preserve visual momentum.`
                : `Balanced camera coverage across ${cuts.length} cuts. Next angle: ${fallbackNextAngle}.`,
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
                totalCuts: cuts.length,
                sequence: cuts.map(c => `${c.shotIndex}: ${c.angle} (${c.durationSeconds}s) - ${c.focalDescription}`).join(' | '),
                lastAngle: lastCut.angle,
            },
            questions: {
                next_angle: {
                    type: 'choice' as const,
                    instructions:
                        'Recommend the next cinematic camera angle to maintain dynamic progression without visual monotony: ' +
                        'EYE_LEVEL, LOW_ANGLE_HEROIC, HIGH_ANGLE_VULNERABLE, DUTCH_TILT_TENSION, OVERHEAD_GOD_VIEW, or POINT_OF_VIEW.',
                    criteria: {
                        EYE_LEVEL: 'Neutral, conversational, intimate eye-contact framing.',
                        LOW_ANGLE_HEROIC: 'Empowering, dominant, larger-than-life performer presence.',
                        HIGH_ANGLE_VULNERABLE: 'Introspective, delicate, diminishing, or contemplative mood.',
                        DUTCH_TILT_TENSION: 'Stylized canted frame introducing psychological tension or disorientation.',
                        OVERHEAD_GOD_VIEW: 'Birdseye perspective revealing stage geometry or spatial detachment.',
                        POINT_OF_VIEW: 'Immersive subjective perspective placing the audience directly in the performer space.',
                    },
                },
                jump_violation: {
                    type: 'noul' as const,
                    instructions: 'Do the recent cuts suffer from an unmotivated jump-cut angle clash (e.g. repeated same angle or <30 degree shift)?',
                },
                diversity_score: {
                    type: 'score' as const,
                    instructions: 'Rate the cinematic composition diversity and angle progression across the ordered criteria levels from flat/monotonous (lowest level) to masterful dynamic variety (highest level).',
                    criteria: [
                        'Monotonous single-angle stagnation.',
                        'Predictable cuts with repetitive angle usage.',
                        'Standard competent multi-camera coverage.',
                        'Dynamic, engaging variation that elevates pacing.',
                        'Masterful cinematic rhythm with purposeful psychological angle shifts.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedAngles: readonly ShotAngle[] = [
            'EYE_LEVEL',
            'LOW_ANGLE_HEROIC',
            'HIGH_ANGLE_VULNERABLE',
            'DUTCH_TILT_TENSION',
            'OVERHEAD_GOD_VIEW',
            'POINT_OF_VIEW',
        ];
        const jumpAns = ans?.jump_violation as { noul?: unknown } | number | undefined;
        const divAns = ans?.diversity_score as { score?: unknown } | number | undefined;

        const resolvedAngle = whitelistedChoice(ans?.next_angle, allowedAngles) ?? fallbackNextAngle;
        const jumpProb = boundedJudgmentNumber(jumpAns, 'noul', 1);
        const resolvedDiversity = oneIndexedScore(divAns, fallbackDiversityScore);

        return {
            recommendedNextAngle: resolvedAngle,
            hasJumpAngleViolation: jumpProb === null || jumpProb === 0.5 ? hasJumpAngleViolation : jumpProb > 0.5,
            compositionDiversityScore: Math.max(1, Math.min(5, Math.round(resolvedDiversity) || fallbackDiversityScore)),
            cinematicNotes: `System One camera direction: next shot ${resolvedAngle} (diversity: ${resolvedDiversity}/5).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'camera angle continuity judgment', "judgeCameraAngleContinuity");
        return {
            recommendedNextAngle: fallbackNextAngle,
            hasJumpAngleViolation,
            compositionDiversityScore: fallbackDiversityScore,
            cinematicNotes: `Fallback camera direction: next shot ${fallbackNextAngle}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 48: Video Color Grade & Lighting Mood Alignment (consumer: Creative Studio / Video)
// ---------------------------------------------------------------------------

export type ColorGradePreset =
    | 'TEAL_AND_ORANGE_BLOCKBUSTER'
    | 'EDITORIAL_BLUE_HOUR'
    | 'NEON_CYBER_NOCTURNE'
    | 'WARM_GOLDEN_HOUR'
    | 'DESATURATED_GRITTY_NOIR'
    | 'PASTEL_DREAM_POP'
    | 'VINTAGE_SEPIA_VINYL';

export interface VideoColorGradeInput {
    trackTitle: string;
    genre: string;
    energyLevel: 'LOW' | 'MEDIUM' | 'HIGH' | 'EXPLOSIVE';
    moodTags: string[];
    intendedVibe: string;
}

export interface VideoColorGradeVerdict {
    recommendedPreset: ColorGradePreset;
    clashingGradeHazard: boolean;
    aestheticSynergyScore: number; // 1 to 5
    lutDescription: string;
}

/**
 * TypeSafe System One (Jev) video color grading matcher:
 * Maps music acoustic profile, genre, and emotional vibe to professional color grades and 3D LUT aesthetics.
 */
export async function judgeVideoColorGradeMood(
    input: VideoColorGradeInput
): Promise<VideoColorGradeVerdict> {
    const genre = input.genre.toLowerCase();
    const vibe = input.intendedVibe.toLowerCase();
    const moods = input.moodTags.map(m => m.toLowerCase());
    const cyberpunkRequested = vibe.includes('cyberpunk') || moods.some(m => m.includes('cyberpunk'));

    let fallbackPreset: ColorGradePreset = 'WARM_GOLDEN_HOUR';
    if (cyberpunkRequested) {
        fallbackPreset = 'NEON_CYBER_NOCTURNE';
    } else if (genre.includes('synth') || genre.includes('electronic') || vibe.includes('club')) {
        fallbackPreset = 'EDITORIAL_BLUE_HOUR';
    } else if (genre.includes('hip-hop') || genre.includes('trap') || genre.includes('rock') || vibe.includes('gritty') || vibe.includes('dark')) {
        fallbackPreset = 'DESATURATED_GRITTY_NOIR';
    } else if (genre.includes('pop') || genre.includes('indie') || vibe.includes('dream') || vibe.includes('pastel')) {
        fallbackPreset = 'PASTEL_DREAM_POP';
    } else if (genre.includes('jazz') || genre.includes('soul') || genre.includes('vintage') || vibe.includes('vinyl') || vibe.includes('retro')) {
        fallbackPreset = 'VINTAGE_SEPIA_VINYL';
    } else if (input.energyLevel === 'HIGH' || input.energyLevel === 'EXPLOSIVE') {
        fallbackPreset = 'TEAL_AND_ORANGE_BLOCKBUSTER';
    }

    const fallbackScore = 4;
    const clashingHazard = (input.energyLevel === 'EXPLOSIVE' && fallbackPreset === 'VINTAGE_SEPIA_VINYL') ||
        (moods.includes('somber') && fallbackPreset === 'PASTEL_DREAM_POP');

    if (!judgmentsAvailable("judgeVideoColorGradeMood")) {
        return {
            recommendedPreset: fallbackPreset,
            clashingGradeHazard: clashingHazard,
            aestheticSynergyScore: fallbackScore,
            lutDescription: `Deterministic color grade: ${fallbackPreset} aligned with ${input.genre} (${input.energyLevel} energy).`,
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
                title: input.trackTitle,
                genre: input.genre,
                energy: input.energyLevel,
                moods: input.moodTags.join(', '),
                vibe: input.intendedVibe.slice(0, 200),
            },
            questions: {
                preset: {
                    type: 'choice' as const,
                    instructions:
                        'Select the optimal cinematic color grade preset to visually express this music track: ' +
                        'Choose from the declared criteria, honoring only styles the artist requested.',
                    criteria: {
                        TEAL_AND_ORANGE_BLOCKBUSTER: 'High contrast, rich skin tones against deep teal shadows; commercial, punchy, cinematic.',
                        EDITORIAL_BLUE_HOUR: 'Cobalt blue, soft amber and deep slate with restrained contrast for electronic music.',
                        ...(cyberpunkRequested ? { NEON_CYBER_NOCTURNE: 'The artist explicitly requested a cyberpunk night palette with electric cyan and magenta.' } : {}),
                        WARM_GOLDEN_HOUR: 'Soft amber highlights, glowing golden warmth, organic naturalistic film stock for indie/acoustic.',
                        DESATURATED_GRITTY_NOIR: 'High-contrast monochrome or near-monochrome with deep blacks; aggressive hip-hop, metal, or crime noir.',
                        PASTEL_DREAM_POP: 'Ethereal washed pastel highlights, soft contrast, dreamlike nostalgic haze.',
                        VINTAGE_SEPIA_VINYL: 'Analog 16mm warm sepia, rolled-off shadows, retro soul and jazz vinyl warmth.',
                    },
                },
                clash_hazard: {
                    type: 'noul' as const,
                    instructions: 'Does this proposed color aesthetic create a jarring emotional clash with the track BPM, genre, and lyric mood?',
                },
                synergy_score: {
                    type: 'score' as const,
                    instructions: 'Score the aesthetic synergy between the music track and the chosen color palette across the ordered criteria levels from severe mismatch (lowest level) to audiovisual perfection (highest level).',
                    criteria: [
                        'Jarring emotional dissonance.',
                        'Generic or slightly mismatched tone.',
                        'Standard fitting genre palette.',
                        'Compelling evocative mood alignment.',
                        'Profound audiovisual lock that elevates listener emotional immersion.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const preAns = ans?.preset as { choice?: unknown } | undefined;
        const claAns = ans?.clash_hazard as { noul?: unknown } | number | undefined;
        const synAns = ans?.synergy_score as { score?: unknown } | number | undefined;

        const allowedPresets: ColorGradePreset[] = [
            'TEAL_AND_ORANGE_BLOCKBUSTER', 'EDITORIAL_BLUE_HOUR', 'WARM_GOLDEN_HOUR',
            'DESATURATED_GRITTY_NOIR', 'PASTEL_DREAM_POP', 'VINTAGE_SEPIA_VINYL',
            ...(cyberpunkRequested ? ['NEON_CYBER_NOCTURNE' as const] : []),
        ];
        const resolvedPreset = whitelistedChoice(preAns, allowedPresets) ?? fallbackPreset;
        const parsedClash = boundedJudgmentNumber(claAns, 'noul', 1);
        const resolvedSynergy = oneIndexedScore(synAns, fallbackScore);

        return {
            recommendedPreset: resolvedPreset,
            clashingGradeHazard: parsedClash === null || parsedClash === 0.5 ? clashingHazard : parsedClash > 0.5,
            aestheticSynergyScore: Math.max(1, Math.min(5, Math.round(resolvedSynergy) || fallbackScore)),
            lutDescription: `System One color grade: ${resolvedPreset} (synergy score: ${resolvedSynergy}/5).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'video color grade mood judgment', "judgeVideoColorGradeMood");
        return {
            recommendedPreset: fallbackPreset,
            clashingGradeHazard: clashingHazard,
            aestheticSynergyScore: fallbackScore,
            lutDescription: `Fallback color grade: ${fallbackPreset} for ${input.trackTitle}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 49: Statement Catalog Disambiguation (consumer: Finance / Foundry)
// ---------------------------------------------------------------------------

export interface CatalogTrackCandidate {
    trackId: string;
    isrc: string;
    title: string;
    artist: string;
    versionType?: string;
}

export interface StatementTrackLine {
    statementLineId: string;
    rawTitle: string;
    rawArtist: string;
    rawIsrc?: string;
    distributor: string;
    revenue: number;
}

export interface StatementDisambiguationVerdict {
    matchedTrackId: string | null;
    isUnmatched: boolean;
    isMasterRecordingCertain: boolean;
    matchConfidenceScore: number; // 1 to 5
    resolutionNotes: string;
}

/**
 * TypeSafe System One (Jev) royalty statement track disambiguator:
 * Resolves malformed ISRCs, missing UPCs, and title variants in distributor CSV statements to catalog tracks.
 */
export async function judgeStatementCatalogDisambiguation(
    line: StatementTrackLine,
    candidates: CatalogTrackCandidate[]
): Promise<StatementDisambiguationVerdict> {
    if (!candidates || candidates.length === 0) {
        return {
            matchedTrackId: null,
            isUnmatched: true,
            isMasterRecordingCertain: false,
            matchConfidenceScore: 1,
            resolutionNotes: 'No catalog candidates provided for matching.',
        };
    }

    const cleanRaw = line.rawTitle.toLowerCase().replace(/[^a-z0-9]/g, '');
    let fallbackMatch: CatalogTrackCandidate | null = null;

    // Direct ISRC match first
    if (line.rawIsrc) {
        const isrcMatch = candidates.find(c => c.isrc.replace(/[^a-z0-9]/gi, '').toLowerCase() === line.rawIsrc?.replace(/[^a-z0-9]/gi, '').toLowerCase());
        if (isrcMatch) fallbackMatch = isrcMatch;
    }

    // Substring / Normalized title match second
    if (!fallbackMatch) {
        for (const candidate of candidates) {
            const cleanCand = candidate.title.toLowerCase().replace(/[^a-z0-9]/g, '');
            if (cleanRaw === cleanCand || cleanRaw.includes(cleanCand) || cleanCand.includes(cleanRaw)) {
                fallbackMatch = candidate;
                break;
            }
        }
    }

    const fallbackUnmatched = fallbackMatch === null;
    const fallbackScore = fallbackMatch ? 4 : 1;
    const fallbackCertainty = fallbackMatch !== null;

    if (!judgmentsAvailable("judgeStatementCatalogDisambiguation")) {
        return {
            matchedTrackId: fallbackMatch ? fallbackMatch.trackId : null,
            isUnmatched: fallbackUnmatched,
            isMasterRecordingCertain: fallbackCertainty,
            matchConfidenceScore: fallbackScore,
            resolutionNotes: fallbackMatch
                ? `Deterministic match to ${fallbackMatch.title} (${fallbackMatch.isrc}).`
                : `Unmatched statement line "${line.rawTitle}" by "${line.rawArtist}".`,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const candidateOptions: Record<string, string> = {
            UNMATCHED: 'None of the catalog tracks match this statement line.',
        };
        candidates.slice(0, 10).forEach(c => {
            candidateOptions[c.trackId] = `Track: "${c.title}" by "${c.artist}" | ISRC: ${c.isrc} | Version: ${c.versionType || 'Original'}`;
        });

        const result = await judgeFn({
            state: {
                rawTitle: line.rawTitle,
                rawArtist: line.rawArtist,
                rawIsrc: line.rawIsrc || 'MISSING',
                distributor: line.distributor,
                revenue: line.revenue,
            },
            questions: {
                match: {
                    type: 'choice' as const,
                    instructions:
                        'A distributor royalty statement line contains transaction metadata. ' +
                        'Select the ONE catalog track candidate that corresponds to this royalty line, or select UNMATCHED.',
                    criteria: candidateOptions,
                },
                master_certainty: {
                    type: 'noul' as const,
                    instructions: 'Is it highly certain this transaction represents the authorized primary master recording rather than an unauthorized remix or bootleg?',
                },
                confidence_score: {
                    type: 'score' as const,
                    instructions: 'Rate the confidence of this catalog match across the ordered criteria levels from unmatched/guess (lowest level) to ironclad metadata lock (highest level).',
                    criteria: [
                        'No match or wild guess.',
                        'Plausible title similarity with conflicting artist/version.',
                        'Good match with minor title suffix differences (e.g. Club Mix / Radio Edit).',
                        'Strong title and artist match with corroborating distributor reporting.',
                        'Perfect match with identical ISRC, title, and artist.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const matAns = ans?.match as { choice?: unknown } | undefined;
        const cerAns = ans?.master_certainty as { noul?: unknown } | number | undefined;
        const conAns = ans?.confidence_score as { score?: unknown } | number | undefined;

        const resolvedChoice = typeof matAns?.choice === 'string' ? matAns.choice : (fallbackMatch ? fallbackMatch.trackId : 'UNMATCHED');
        const isMatched = resolvedChoice !== 'UNMATCHED' && candidates.some(c => c.trackId === resolvedChoice);
        const cerProb = boundedJudgmentNumber(cerAns, 'noul', 1);
        const resolvedConf = oneIndexedScore(conAns, fallbackScore);

        return {
            matchedTrackId: isMatched ? resolvedChoice : null,
            isUnmatched: !isMatched,
            isMasterRecordingCertain: isMatched && cerProb !== null && cerProb > 0.5,
            matchConfidenceScore: Math.max(1, Math.min(5, Math.round(resolvedConf) || fallbackScore)),
            resolutionNotes: isMatched
                ? `System One resolved "${line.rawTitle}" to track ID ${resolvedChoice} (confidence: ${resolvedConf}/5).`
                : `System One classified "${line.rawTitle}" as UNMATCHED to catalog.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'statement catalog disambiguation judgment', "judgeStatementCatalogDisambiguation");
        return {
            matchedTrackId: fallbackMatch ? fallbackMatch.trackId : null,
            isUnmatched: fallbackUnmatched,
            isMasterRecordingCertain: fallbackCertainty,
            matchConfidenceScore: fallbackScore,
            resolutionNotes: fallbackMatch
                ? `Fallback match to ${fallbackMatch.title} (${fallbackMatch.isrc}).`
                : `Fallback: unable to resolve "${line.rawTitle}".`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 50: Split Sheet Rights Clearance (consumer: Legal / SplitSheetEscrow)
// ---------------------------------------------------------------------------

export type RightsStreamType =
    | 'MASTER_SOUND_RECORDING_ONLY'
    | 'COMPOSITION_PUBLISHING_ONLY'
    | 'BOTH_EQUAL_SYNCED'
    | 'AMBIGUOUS_HIGH_DISPUTE_RISK';

export interface SplitAgreementInput {
    trackTitle: string;
    collaboratorName: string;
    role: 'PRODUCER' | 'FEATURED_ARTIST' | 'SONGWRITER' | 'MIX_ENGINEER' | 'TOPLINER';
    claimedPercentage: number;
    hasWrittenProducerAgreement: boolean;
    notes?: string;
}

export interface SplitClearanceVerdict {
    rightsStream: RightsStreamType;
    requiresProducerAgreementBeforeRelease: boolean;
    disputeResistanceScore: number; // 1 to 5
    legalAdvisoryBlurb: string;
}
