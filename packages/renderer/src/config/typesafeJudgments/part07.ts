// Part 7 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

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
