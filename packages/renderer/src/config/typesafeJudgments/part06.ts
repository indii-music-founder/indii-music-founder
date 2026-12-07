// Part 6 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

// ---------------------------------------------------------------------------
// Judgment 42: Music Video Continuity (consumer: Video Director / HyperFrames Compiler)
// ---------------------------------------------------------------------------

export type ShotScale = 'EXTREME_WIDE' | 'WIDE' | 'MEDIUM' | 'CLOSEUP' | 'EXTREME_CLOSEUP';

export interface TimelineCutItem {
    chunkId: string;
    order: number;
    startTimeSeconds: number;
    durationSeconds: number;
    shotScale: ShotScale;
    isPerformance: boolean;
}

export type ContinuityStatus =
    | 'READY_TO_RENDER'
    | 'CONSECUTIVE_JUMP_CUT_WARNING'
    | 'INSUFFICIENT_CLOSEUPS'
    | 'LOW_PERFORMANCE_COVERAGE'
    | 'ERRATIC_PACING';

export interface MusicVideoContinuityVerdict {
    status: ContinuityStatus;
    flowScore: number; // 1 to 5
    hasAdequateCoverage: boolean; // Noul >= 0.5
    directorNote: string;
}

export type ContinuityVerdict = MusicVideoContinuityVerdict;
export type VideoCutCandidate = TimelineCutItem;

/**
 * TypeSafe System One (Jev) continuity analyzer:
 * Audits the assembled sequence of video cuts across the full song timeline.
 */
export async function judgeMusicVideoContinuity(
    cuts: TimelineCutItem[],
    songGenre = 'Indie'
): Promise<MusicVideoContinuityVerdict> {
    let fallbackStatus: ContinuityStatus = 'READY_TO_RENDER';
    let fallbackScore = 4;
    let fallbackCoverage = true;
    let fallbackNote = 'Balanced sequence ready for timeline render.';

    if (cuts.length === 0) {
        return {
            status: 'READY_TO_RENDER',
            flowScore: 3,
            hasAdequateCoverage: true,
            directorNote: 'Empty timeline sequence.',
        };
    }

    // Check for consecutive jump cuts (same scale and fast cut)
    let jumpCutDetected = false;
    for (let i = 0; i < cuts.length - 1; i++) {
        const current = cuts[i]!;
        const next = cuts[i + 1]!;
        if (current.shotScale === next.shotScale && current.durationSeconds < 2.5 && current.isPerformance === next.isPerformance) {
            jumpCutDetected = true;
            break;
        }
    }

    const performanceCuts = cuts.filter((c) => c.isPerformance);
    const performanceRatio = performanceCuts.length / cuts.length;
    const closeupCount = cuts.filter((c) => c.shotScale === 'CLOSEUP' || c.shotScale === 'EXTREME_CLOSEUP').length;

    if (jumpCutDetected) {
        fallbackStatus = 'CONSECUTIVE_JUMP_CUT_WARNING';
        fallbackScore = 2;
        fallbackNote = 'Consecutive shots share the same camera angle. Insert a b-roll cutaway or change shot scale.';
    } else if (performanceRatio < 0.4) {
        fallbackStatus = 'LOW_PERFORMANCE_COVERAGE';
        fallbackScore = 3;
        fallbackCoverage = false;
        fallbackNote = 'Performance coverage is under 40%. The artist is absent from major vocal passages.';
    } else if (closeupCount === 0 && cuts.length >= 4) {
        fallbackStatus = 'INSUFFICIENT_CLOSEUPS';
        fallbackScore = 3;
        fallbackNote = 'Sequence lacks closeups. Add intimate vocal closeups to establish emotional connection.';
    }

    if (!judgmentsAvailable("judgeMusicVideoContinuity")) {
        return {
            status: fallbackStatus,
            flowScore: fallbackScore,
            hasAdequateCoverage: fallbackCoverage,
            directorNote: fallbackNote,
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
                performanceRatio: Math.round(performanceRatio * 100),
                closeupCount,
                genre: songGenre,
                cuts: cuts.slice(0, 15).map((c) => ({
                    order: c.order,
                    scale: c.shotScale,
                    duration: c.durationSeconds,
                    perf: c.isPerformance,
                })),
            },
            questions: {
                status: {
                    type: 'choice' as const,
                    instructions:
                        'Analyze the editing continuity of this music video cut sequence: ' +
                        'READY_TO_RENDER, CONSECUTIVE_JUMP_CUT_WARNING, INSUFFICIENT_CLOSEUPS, ' +
                        'LOW_PERFORMANCE_COVERAGE, or ERRATIC_PACING.',
                    criteria: {
                        READY_TO_RENDER: 'Cohesive variety of shot scales, clear rhythm, and adequate artist presence.',
                        CONSECUTIVE_JUMP_CUT_WARNING: 'Two consecutive cuts at the same framing angle cause a jarring visual stutter.',
                        INSUFFICIENT_CLOSEUPS: 'Sequence is too distant; lacks emotional facial closeups.',
                        LOW_PERFORMANCE_COVERAGE: 'Too much b-roll; lacks sufficient lip-sync artist performance.',
                        ERRATIC_PACING: 'Chaotic cut lengths without musical rhythm.',
                    },
                },
                coverage: {
                    type: 'noul' as const,
                    instructions: 'Does this timeline edit have sufficient performance presence to satisfy fans expecting a music video?',
                },
                flow_score: {
                    type: 'score' as const,
                    instructions: 'Rate the visual editing flow across the ordered criteria levels from disjointed/stuttery (lowest level) to cinematic masterpiece rhythm (highest level).',
                    criteria: [
                        'Disjointed and visually jarring.',
                        'Awkward cut timing or monotonous angles.',
                        'Standard acceptable music video edit.',
                        'Dynamic, engaging variety and rhythmic cuts.',
                        'Flawless pacing, peak emotional climax alignment.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const statAns = ans?.status as { choice?: unknown } | undefined;
        const covAns = ans?.coverage as { noul?: unknown } | number | undefined;
        const flowAns = ans?.flow_score as { score?: unknown } | number | undefined;

        const allowedContinuityStatuses: readonly ContinuityStatus[] = [
            'READY_TO_RENDER',
            'CONSECUTIVE_JUMP_CUT_WARNING',
            'INSUFFICIENT_CLOSEUPS',
            'LOW_PERFORMANCE_COVERAGE',
            'ERRATIC_PACING',
        ];
        const resolvedStatus = whitelistedChoice(statAns, allowedContinuityStatuses) ?? fallbackStatus;
        const resolvedCov = boundedJudgmentNumber(covAns, 'noul', 1);
        const resolvedScore = oneIndexedScore(flowAns, fallbackScore);

        return {
            status: resolvedStatus,
            flowScore: Math.max(1, Math.min(5, Math.round(resolvedScore) || fallbackScore)),
            hasAdequateCoverage: resolvedCov === null || resolvedCov === 0.5 ? fallbackCoverage : resolvedCov > 0.5,
            directorNote: `System One assessed editing flow as ${resolvedStatus} (score: ${resolvedScore}).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'music video continuity judgment', "judgeMusicVideoContinuity");
        return {
            status: fallbackStatus,
            flowScore: fallbackScore,
            hasAdequateCoverage: fallbackCoverage,
            directorNote: fallbackNote,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 43: Social Audio Snippet Selection (consumer: Social Campaign / Video)
// ---------------------------------------------------------------------------

export interface SongSectionMetadata {
    section: 'INTRO' | 'VERSE' | 'PRE_CHORUS' | 'CHORUS' | 'BRIDGE' | 'DROP' | 'OUTRO';
    startTimeSeconds: number;
    endTimeSeconds: number;
    energyLevel: 'low' | 'moderate' | 'high' | 'peak';
    lyricSnippet: string;
}

export interface SocialSnippetVerdict {
    recommendedSection: SongSectionMetadata['section'];
    suggestedStartTimeSeconds: number;
    suggestedEndTimeSeconds: number;
    viralHookPotential: number; // 1 to 5
    isImmediateVocalOnset: boolean; // Noul >= 0.5
    hookStrategy: string;
}

/**
 * TypeSafe System One (Jev) short-form viral hook selector:
 * Identifies the exact 15s or 30s window in a song with the highest viral conversion potential.
 */
export async function judgeSocialAudioSnippetSelection(
    sections: SongSectionMetadata[],
    targetDurationSeconds: 15 | 30 = 15
): Promise<SocialSnippetVerdict> {
    const peakSection = sections.find((s) => s.energyLevel === 'peak' || s.section === 'DROP') ||
        sections.find((s) => s.section === 'CHORUS') ||
        sections[0] || {
            section: 'CHORUS' as const,
            startTimeSeconds: 45,
            endTimeSeconds: 75,
            energyLevel: 'high' as const,
            lyricSnippet: 'Drop the bass',
        };

    const startTime = peakSection.startTimeSeconds;
    const endTime = Math.min(peakSection.endTimeSeconds, startTime + targetDurationSeconds);

    const fallbackSection = peakSection.section;
    const fallbackPotential = peakSection.section === 'CHORUS' || peakSection.section === 'DROP' ? 5 : 3;
    const fallbackImmediateVocal = peakSection.section === 'CHORUS';

    if (!judgmentsAvailable("judgeSocialAudioSnippetSelection") || sections.length === 0) {
        return {
            recommendedSection: fallbackSection,
            suggestedStartTimeSeconds: startTime,
            suggestedEndTimeSeconds: endTime,
            viralHookPotential: fallbackPotential,
            isImmediateVocalOnset: fallbackImmediateVocal,
            hookStrategy: `Deterministic baseline: selected peak energy section (${fallbackSection}).`,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const candidateCriteria = Object.fromEntries(
            sections.map((s, index) => [
                String(index + 1),
                `${s.section}, ${s.startTimeSeconds}-${s.endTimeSeconds}s, ${s.energyLevel} energy`,
            ]),
        );

        const result = await judgeFn({
            state: {
                targetDuration: targetDurationSeconds,
                candidates: sections.map((s, index) => ({
                    candidate: index + 1,
                    sec: s.section,
                    start: s.startTimeSeconds,
                    end: s.endTimeSeconds,
                    energy: s.energyLevel,
                    lyrics: s.lyricSnippet.slice(0, 100),
                })),
            },
            questions: {
                ...(sections.length >= 2
                    ? {
                          candidate: {
                              type: 'choice' as const,
                              instructions:
                                  'Choose the single candidate key whose timestamped moment is the strongest self-contained teaser. Compare the supplied lyric, energy, section, and start/end times.',
                              criteria: candidateCriteria,
                          },
                      }
                    : {}),
                section: {
                    type: 'choice' as const,
                    instructions:
                        'Select the single song section that will perform best as a TikTok/Reels sound bite: ' +
                        'INTRO, VERSE, PRE_CHORUS, CHORUS, BRIDGE, DROP, or OUTRO.',
                    criteria: {
                        INTRO: 'Atmospheric opening or iconic instrumental hook.',
                        VERSE: 'Relatable storytelling lyric passage.',
                        PRE_CHORUS: 'Rising tension build leading to an anticipated drop.',
                        CHORUS: 'Primary earworm melody and vocal hook.',
                        BRIDGE: 'Unexpected vocal climax or key emotional shift.',
                        DROP: 'Maximum bass or instrumental impact for dance/transition videos.',
                        OUTRO: 'Fading memorable phrase or ambient wind-down.',
                    },
                },
                immediate_vocal: {
                    type: 'noul' as const,
                    instructions: 'Does this snippet deliver an immediate vocal line or beat hit within the first 1.5 seconds to hook fast-scrolling users?',
                },
                viral_potential: {
                    type: 'score' as const,
                    instructions: 'Rate the viral social media engagement potential of this hook across the ordered criteria levels from unsuitable (lowest level) to explosive trend potential (highest level).',
                    criteria: [
                        'Low energy or confusing context.',
                        'Standard song excerpt with low standalone impact.',
                        'Good melodic hook suitable for fan clips.',
                        'High replay value and strong emotional resonance.',
                        'Irresistible earworm or punchline hook primed for viral dance/lip-sync trends.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const secAns = ans?.section as { choice?: unknown } | undefined;
        const candidateAns = ans?.candidate as { choice?: unknown } | undefined;
        const vocAns = ans?.immediate_vocal as { noul?: unknown } | number | undefined;
        const virAns = ans?.viral_potential as { score?: unknown } | number | undefined;

        const validCandidate = whitelistedChoice(candidateAns, Object.keys(candidateCriteria));
        const selectedCandidate = validCandidate !== null ? Number.parseInt(validCandidate, 10) - 1 : -1;
        const validSection = whitelistedChoice(secAns, sections.map((s) => s.section));
        const matchedSection = Number.isInteger(selectedCandidate) && selectedCandidate >= 0 && selectedCandidate < sections.length
            ? sections[selectedCandidate]
            : (validSection ? sections.find((s) => s.section === validSection) : undefined) || peakSection;
        const resolvedSec = matchedSection.section;
        const sTime = matchedSection.startTimeSeconds;
        const eTime = Math.min(matchedSection.endTimeSeconds, sTime + targetDurationSeconds);

        const vocProb = boundedJudgmentNumber(vocAns, 'noul', 1);
        const resolvedScore = oneIndexedScore(virAns, fallbackPotential);

        return {
            recommendedSection: resolvedSec,
            suggestedStartTimeSeconds: sTime,
            suggestedEndTimeSeconds: eTime,
            viralHookPotential: Math.max(1, Math.min(5, Math.round(resolvedScore) || fallbackPotential)),
            isImmediateVocalOnset: vocProb === null || vocProb === 0.5 ? fallbackImmediateVocal : vocProb > 0.5,
            hookStrategy: `System One selected ${resolvedSec} at ${sTime}s with viral potential ${resolvedScore}/5.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'social audio snippet selection judgment', "judgeSocialAudioSnippetSelection");
        return {
            recommendedSection: fallbackSection,
            suggestedStartTimeSeconds: startTime,
            suggestedEndTimeSeconds: endTime,
            viralHookPotential: fallbackPotential,
            isImmediateVocalOnset: fallbackImmediateVocal,
            hookStrategy: `Fallback baseline: selected ${fallbackSection}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 44: Merchandise Print Viability (consumer: ManufacturingPanel / Merch)
// ---------------------------------------------------------------------------

export type PrintTechnique =
    | 'DTG_DIRECT_TO_GARMENT'
    | 'EMBROIDERY'
    | 'ALL_OVER_SUBLIMATION'
    | 'SCREEN_PRINT_COMPLIANT';

const PRINT_TECHNIQUES: ReadonlySet<string> = new Set<PrintTechnique>([
    'DTG_DIRECT_TO_GARMENT', 'EMBROIDERY', 'ALL_OVER_SUBLIMATION', 'SCREEN_PRINT_COMPLIANT',
]);

export interface MerchPrintInput {
    productType: string;
    garmentColorName: string;
    garmentHex: string;
    artworkDominantHex: string;
    isVectorArtwork: boolean;
    designResolutionDpi: number;
}

export interface MerchPrintVerdict {
    recommendedTechnique: PrintTechnique;
    isPrintSafe: boolean;
    contrastScore: number; // 1 to 5
    warningOrGuidance?: string;
}

/**
 * TypeSafe System One (Jev) Print-On-Demand pre-flight validator:
 * Validates artist artwork against physical garment printing constraints (Printful/Prodigi).
 */
export async function judgeMerchPrintViability(
    input: MerchPrintInput
): Promise<MerchPrintVerdict> {
    const isDarkGarment = input.garmentHex.toLowerCase() === '#000000' || input.garmentColorName.toLowerCase().includes('black') || input.garmentColorName.toLowerCase().includes('navy');
    const isDarkArtwork = input.artworkDominantHex.toLowerCase() === '#000000' || input.artworkDominantHex.toLowerCase().startsWith('#1') || input.artworkDominantHex.toLowerCase().startsWith('#2');
    const isHeadwear = input.productType.toLowerCase().includes('cap') || input.productType.toLowerCase().includes('beanie');

    const fallbackTechnique: PrintTechnique = isHeadwear ? 'EMBROIDERY' : 'DTG_DIRECT_TO_GARMENT';
    let fallbackSafe = true;
    let fallbackContrast = 4;
    let fallbackWarning: string | undefined;

    if (isDarkGarment && isDarkArtwork) {
        fallbackSafe = false;
        fallbackContrast = 1;
        fallbackWarning = 'Dark artwork on dark fabric causes muddy low-contrast prints. Consider using white or neon artwork.';
    } else if (!Number.isFinite(input.designResolutionDpi) || input.designResolutionDpi < 150) {
        fallbackSafe = false;
        fallbackContrast = 2;
        fallbackWarning = `Resolution (${input.designResolutionDpi} DPI) is below the 150 DPI minimum manufacturing threshold.`;
    }

    if (!judgmentsAvailable("judgeMerchPrintViability")) {
        return {
            recommendedTechnique: fallbackTechnique,
            isPrintSafe: fallbackSafe,
            contrastScore: fallbackContrast,
            warningOrGuidance: fallbackWarning,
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
                product: input.productType,
                colorName: input.garmentColorName,
                garmentHex: input.garmentHex,
                artHex: input.artworkDominantHex,
                isVector: input.isVectorArtwork,
                dpi: input.designResolutionDpi,
            },
            questions: {
                technique: {
                    type: 'choice' as const,
                    instructions:
                        'Select the optimal print technique for this merchandise item: ' +
                        'DTG_DIRECT_TO_GARMENT, EMBROIDERY, ALL_OVER_SUBLIMATION, or SCREEN_PRINT_COMPLIANT.',
                    criteria: {
                        DTG_DIRECT_TO_GARMENT: 'High-detail full-color photographic print directly onto cotton apparel.',
                        EMBROIDERY: 'Textured thread stitching ideal for hats, beanies, and chest patches.',
                        ALL_OVER_SUBLIMATION: 'Full edge-to-edge printing for polyester mugs, blankets, or cut-and-sew tees.',
                        SCREEN_PRINT_COMPLIANT: 'High-durability solid spot-color printing for large quantity merch runs.',
                    },
                },
                is_safe: {
                    type: 'noul' as const,
                    instructions: 'Is this design and garment combination physically safe to manufacture without blurry artifacts or unreadable contrast?',
                },
                contrast: {
                    type: 'score' as const,
                    instructions: 'Rate the visual contrast between the artwork and the fabric background across the ordered criteria levels from unreadable (lowest level) to punchy high contrast (highest level).',
                    criteria: [
                        'Near invisible, dark on dark or light on light.',
                        'Low contrast, hard to read from 3 feet away.',
                        'Acceptable commercial contrast.',
                        'Strong, clear contrast with high visual pop.',
                        'Maximum stark contrast with exceptional legibility.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const techAns = ans?.technique as { choice?: unknown } | undefined;
        const safeAns = ans?.is_safe as { noul?: unknown } | number | undefined;
        const contAns = ans?.contrast as { score?: unknown } | number | undefined;

        const selectedTechnique = techAns?.choice;
        const safeProb = boundedJudgmentNumber(safeAns, 'noul', 1);
        const contrastScore = boundedJudgmentNumber(contAns, 'score', 4);
        if (typeof selectedTechnique !== 'string' || !PRINT_TECHNIQUES.has(selectedTechnique) || safeProb === null || contrastScore === null) {
            return {
                recommendedTechnique: fallbackTechnique,
                isPrintSafe: false,
                contrastScore: fallbackContrast,
                warningOrGuidance: fallbackWarning || 'Print recommendation requires review before ordering.',
            };
        }
        const resolvedTech = selectedTechnique as PrintTechnique;
        const resolvedContrast = contrastScore + 1;

        const isSafe = fallbackSafe && safeProb >= 0.5 && resolvedContrast >= 2;

        return {
            recommendedTechnique: resolvedTech,
            isPrintSafe: isSafe,
            contrastScore: Math.max(1, Math.min(5, Math.round(resolvedContrast) || fallbackContrast)),
            warningOrGuidance: isSafe ? undefined : (fallbackWarning || 'Print contrast is low. Verify digital proof before ordering.'),
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'merch print viability judgment', "judgeMerchPrintViability");
        return {
            recommendedTechnique: fallbackTechnique,
            isPrintSafe: fallbackSafe,
            contrastScore: fallbackContrast,
            warningOrGuidance: fallbackWarning,
        };
    }
}

