// Part 11 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { confidentDeclaredChoice, judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, UPSCALE_MODEL_MIN_CONFIDENCE, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import type { ImageVariationCandidateItem, TopImageVariationVerdict } from '@/config/typesafeJudgments/part10';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

export async function judgeTopImageVariationCandidate(
    prompt: string,
    candidates: ImageVariationCandidateItem[]
): Promise<TopImageVariationVerdict> {
    if (candidates.length === 0) {
        return {
            topCandidateId: '',
            alignmentScore: 1,
            selectionRationale: 'No candidates provided.',
        };
    }

    const fallbackCandidate = candidates[0].id;
    const fallbackScore = 4;
    const fallbackRationale = 'Selected based on baseline prompt fidelity and focal composition.';

    if (!judgmentsAvailable("judgeTopImageVariationCandidate") || candidates.length === 1) {
        return {
            topCandidateId: fallbackCandidate,
            alignmentScore: fallbackScore,
            selectionRationale: fallbackRationale,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const criteria: Record<string, string> = {};
        for (const c of candidates) {
            criteria[c.id] = (c.promptAlignmentSummary + ' ' + (c.compositionNotes || '')).slice(0, 200);
        }

        const result = await judgeFn({
            state: {
                targetPrompt: prompt.slice(0, 300),
                candidateCount: candidates.length,
            },
            questions: {
                best_pick: {
                    type: 'choice' as const,
                    instructions: 'Select the single variation ID that best realizes the target visual prompt with highest artistic coherence.',
                    criteria,
                },
                score: {
                    type: 'score' as const,
                    instructions: 'Rate overall aesthetic alignment and composition quality across the ordered aesthetic levels.',
                    criteria: [
                        'Poor alignment or composition.',
                        'Weak aesthetic fit.',
                        'Acceptable composition and fit.',
                        'Strong aesthetic fit and composition.',
                        'Exceptional alignment and composition.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const bestAns = ans?.best_pick as { choice?: unknown } | undefined;
        const scoreAns = ans?.score as { score?: unknown } | undefined;

        const resolvedId = whitelistedChoice(bestAns, Object.keys(criteria)) ?? fallbackCandidate;
        const resolvedScore = Math.round(oneIndexedScore(scoreAns, fallbackScore));

        return {
            topCandidateId: resolvedId,
            alignmentScore: resolvedScore,
            selectionRationale: 'Pre-selected by Jev Vision intelligence for superior focal balance and prompt match.',
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'top image variation candidate judgment', "judgeTopImageVariationCandidate");
        return {
            topCandidateId: fallbackCandidate,
            alignmentScore: fallbackScore,
            selectionRationale: fallbackRationale,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 68: Contextual Next-Best Module Navigation
// Consumer: SmartNextActionBanner / Global App Shell Navigation
// ---------------------------------------------------------------------------

export interface NextActionCandidate {
    id: string;
    targetModule: 'distribution' | 'finance';
    title: string;
    description: string;
    evidence: string;
}

export interface NextBestModuleVerdict {
    targetModule: 'distribution' | 'finance';
    relevanceScore?: number; // 1 to 5
    actionTitle: string;
    actionDescription: string;
    source: 'rules' | 'jev';
}

export async function judgeNextBestModule(
    candidates: NextActionCandidate[]
): Promise<NextBestModuleVerdict | null> {
    if (!candidates || candidates.length === 0) {
        return null;
    }

    // Deterministic baseline selection (first candidate is prioritized by default order)
    const defaultCandidate = candidates[0];
    const defaultVerdict: NextBestModuleVerdict = {
        targetModule: defaultCandidate.targetModule,
        actionTitle: defaultCandidate.title,
        actionDescription: defaultCandidate.description,
        source: 'rules',
    };

    // If there is only 1 candidate, or Jev is offline/unavailable, return deterministic default immediately
    if (candidates.length === 1 || !judgmentsAvailable("judgeNextBestModule")) {
        return defaultVerdict;
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        // Formulate choice criteria strictly from real candidate descriptions
        const criteria: Record<string, string> = {};
        for (const c of candidates) {
            criteria[c.id] = `${c.title}: ${c.description}`;
        }

        const result = await judgeFn({
            state: {
                candidateCount: candidates.length,
                candidates: candidates.map(c => ({
                    id: c.id,
                    targetModule: c.targetModule,
                    title: c.title,
                    description: c.description,
                    evidence: c.evidence,
                })),
            },
            questions: {
                best_action: {
                    type: 'choice' as const,
                    instructions: 'Select the single most urgent next action candidate for the artist based strictly on the provided real evidence.',
                    criteria,
                },
                urgency: {
                    type: 'score' as const,
                    instructions: 'Rate the urgency of this step across the ordered criteria levels from background hygiene (lowest level) to critical blocker or actionable revenue (highest level).',
                    criteria: [
                        'Background hygiene with no immediate impact.',
                        'Low-priority useful task.',
                        'Normal actionable task.',
                        'Time-sensitive or revenue-relevant task.',
                        'Critical blocker or immediate revenue opportunity.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const actionAns = ans?.best_action;
        const urgencyAns = ans?.urgency;

        const chosenId = whitelistedChoice(actionAns, Object.keys(criteria)) ?? defaultCandidate.id;
        const chosenCandidate = candidates.find(c => c.id === chosenId) || defaultCandidate;

        const boundedUrgency = boundedJudgmentNumber(urgencyAns, 'score', 4);
        const resolvedPrio = boundedUrgency !== null ? Math.round(boundedUrgency) + 1 : undefined;

        return {
            targetModule: chosenCandidate.targetModule,
            relevanceScore: resolvedPrio,
            actionTitle: chosenCandidate.title,
            actionDescription: chosenCandidate.description,
            source: 'jev',
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'next best module judgment', "judgeNextBestModule");
        return defaultVerdict;
    }
}

// ---------------------------------------------------------------------------
// Judgment 69: Video Treatment Intent & Aspect Ratio Matcher
// Consumer: VideoDirector / TreatmentPicker / VideoEditor
// ---------------------------------------------------------------------------

export interface VideoPromptIntentInput {
    prompt: string;
    targetPlatform?: string; // 'tiktok' | 'reels' | 'youtube' | 'spotify_canvas'
}

export interface VideoPromptIntentVerdict {
    aspectRatio: '9:16' | '16:9' | '1:1';
    treatment: 'CINEMATIC_NARRATIVE' | 'VIRAL_PERFORMANCE' | 'LOFI_AESTHETIC' | 'DIGITAL_GLITCH' | 'GLITCH_CYBERPUNK' | 'CLEAN_MINIMAL';
    fps: 24 | 30 | 60;
    rationale: string;
}

export async function judgeVideoTreatmentIntent(
    input: VideoPromptIntentInput
): Promise<VideoPromptIntentVerdict> {
    const prompt = input.prompt.toLowerCase();
    const text = (input.prompt + ' ' + (input.targetPlatform || '')).toLowerCase();
    const cyberpunkRequested = prompt.includes('cyberpunk');

    let aspectRatio: VideoPromptIntentVerdict['aspectRatio'] = '16:9';
    let treatment: VideoPromptIntentVerdict['treatment'] = 'CLEAN_MINIMAL';
    let fps: VideoPromptIntentVerdict['fps'] = 30;

    if (text.includes('tiktok') || text.includes('reel') || text.includes('short') || text.includes('vertical') || text.includes('phone') || text.includes('canvas')) {
        aspectRatio = '9:16';
    } else if (text.includes('square') || text.includes('feed') || text.includes('cover')) {
        aspectRatio = '1:1';
    }

    if (cyberpunkRequested) {
        treatment = 'GLITCH_CYBERPUNK';
        fps = 24;
    } else if (text.includes('glitch') || text.includes('neon') || text.includes('synthwave')) {
        treatment = 'DIGITAL_GLITCH';
        fps = 24;
    } else if (text.includes('lofi') || text.includes('vhs') || text.includes('analog') || text.includes('vintage') || text.includes('grain')) {
        treatment = 'LOFI_AESTHETIC';
        fps = 24;
    } else if (text.includes('dance') || text.includes('performance') || text.includes('energy') || text.includes('stage') || text.includes('club')) {
        treatment = 'VIRAL_PERFORMANCE';
        fps = 30;
    } else if (text.includes('cinema') || text.includes('film') || text.includes('story') || text.includes('actor') || text.includes('narrative')) {
        treatment = 'CINEMATIC_NARRATIVE';
        fps = 24;
    }

    if (!judgmentsAvailable("judgeVideoTreatmentIntent")) {
        return {
            aspectRatio,
            treatment,
            fps,
            rationale: `Classified based on visual keywords: ${treatment} in ${aspectRatio} format at ${fps}fps.`,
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
                prompt: input.prompt.slice(0, 300),
                platform: input.targetPlatform || 'general',
            },
            questions: {
                ratio: {
                    type: 'choice' as const,
                    instructions: 'Determine the optimal video aspect ratio based on destination platform and prompt context.',
                    criteria: {
                        '9:16': 'Vertical format optimized for TikTok, Instagram Reels, YouTube Shorts, or Spotify Canvas.',
                        '16:9': 'Horizontal widescreen cinematic format for YouTube, Vimeo, or web video.',
                        '1:1': 'Square format for Instagram Feed or social square embeds.',
                    },
                },
                style: {
                    type: 'choice' as const,
                    instructions: 'Select the visual color and editing treatment that matches the music video artistic brief.',
                    criteria: {
                        CINEMATIC_NARRATIVE: 'Film grain, anamorphic lens curves, 24fps movie camera framing.',
                        VIRAL_PERFORMANCE: 'Punchy high-contrast lighting, rapid jump cuts, high energy.',
                        LOFI_AESTHETIC: 'VHS tape tracking lines, warm color temperature, nostalgic blur.',
                        DIGITAL_GLITCH: 'Digital artifacts, scan lines, and chromatic aberration without a prescribed setting.',
                        ...(cyberpunkRequested ? { GLITCH_CYBERPUNK: 'The artist explicitly requested a cyberpunk setting with fluorescent neon and digital artifacts.' } : {}),
                        CLEAN_MINIMAL: 'Neutral balanced lighting, pristine typography, smooth modern transitions.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const ratioAns = ans?.ratio as { choice?: unknown } | undefined;
        const styleAns = ans?.style as { choice?: unknown } | undefined;

        const resolvedRatio = (ratioAns?.choice === '9:16' || ratioAns?.choice === '16:9' || ratioAns?.choice === '1:1' ? ratioAns.choice : aspectRatio) as VideoPromptIntentVerdict['aspectRatio'];
        const allowedStyles: VideoPromptIntentVerdict['treatment'][] = [
            'CINEMATIC_NARRATIVE', 'VIRAL_PERFORMANCE', 'LOFI_AESTHETIC',
            'DIGITAL_GLITCH', 'CLEAN_MINIMAL',
            ...(cyberpunkRequested ? ['GLITCH_CYBERPUNK' as const] : []),
        ];
        const resolvedStyle = allowedStyles.find(style => style === styleAns?.choice) ?? treatment;

        return {
            aspectRatio: resolvedRatio,
            treatment: resolvedStyle,
            fps: resolvedStyle === 'CINEMATIC_NARRATIVE' || resolvedStyle === 'LOFI_AESTHETIC' ||
                resolvedStyle === 'DIGITAL_GLITCH' || resolvedStyle === 'GLITCH_CYBERPUNK' ? 24 : 30,
            rationale: `Jev Video Intent: configured for ${resolvedStyle} style in ${resolvedRatio} aspect ratio.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'video treatment intent judgment', "judgeVideoTreatmentIntent");
        return {
            aspectRatio,
            treatment,
            fps,
            rationale: `Fallback intent: ${treatment} in ${aspectRatio}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 70: Expense Deductibility & Schedule C Tax Classification
// Consumer: Finance module / FormatFoundry / Expense logger
// ---------------------------------------------------------------------------

export interface ExpenseItemInput {
    vendor: string;
    description: string;
    amountUsd: number;
    artistRole?: string;
}

export interface ExpenseDeductibilityVerdict {
    category: 'EQUIPMENT_CAPITAL' | 'PRODUCTION_EXPENSE' | 'TRAVEL_MEALS' | 'MARKETING_PROMO' | 'LEGAL_ADMIN' | 'NON_DEDUCTIBLE';
    auditDefenseScore: number; // 1 to 5
    is100PercentDeductible: boolean;
    taxScheduleNotes: string;
}

export async function judgeExpenseDeductibility(
    input: ExpenseItemInput
): Promise<ExpenseDeductibilityVerdict> {
    const text = (input.vendor + ' ' + input.description).toLowerCase();

    let category: ExpenseDeductibilityVerdict['category'] = 'PRODUCTION_EXPENSE';
    let auditScore = 4;
    let is100Percent = true;
    let notes = 'Ordinary & necessary music business expense (IRC § 162).';

    if (text.includes('grocery') || text.includes('personal') || text.includes('clothing') || text.includes('shoes') || text.includes('toiletries')) {
        category = 'NON_DEDUCTIBLE';
        auditScore = 2;
        is100Percent = false;
        notes = 'IRS disallows personal living expenses unless specifically required stage costume not adaptable to street wear.';
    } else if (text.includes('guitar') || text.includes('synth') || text.includes('microphone') || text.includes('laptop') || text.includes('hardware') || input.amountUsd >= 2500) {
        category = 'EQUIPMENT_CAPITAL';
        auditScore = 5;
        is100Percent = true;
        notes = 'Capital asset: eligible for immediate 100% deduction under Section 179 or MACRS 5-year recovery.';
    } else if (text.includes('flight') || text.includes('hotel') || text.includes('uber') || text.includes('airbnb') || text.includes('meal') || text.includes('food')) {
        category = 'TRAVEL_MEALS';
        auditScore = 4;
        is100Percent = !text.includes('meal') && !text.includes('food');
        notes = is100Percent ? '100% deductible business travel while on tour/remote session.' : 'Business meals capped at 50% deduction limit.';
    } else if (text.includes('ad') || text.includes('meta') || text.includes('instagram') || text.includes('marketing') || text.includes('billboard') || text.includes('pr')) {
        category = 'MARKETING_PROMO';
        auditScore = 5;
        is100Percent = true;
        notes = '100% deductible advertising & promotional costs under Schedule C Line 8.';
    } else if (text.includes('lawyer') || text.includes('legal') || text.includes('cpa') || text.includes('accounting') || text.includes('trademark') || text.includes('contract')) {
        category = 'LEGAL_ADMIN';
        auditScore = 5;
        is100Percent = true;
        notes = '100% deductible legal and professional services under Schedule C Line 17.';
    }

    if (!judgmentsAvailable("judgeExpenseDeductibility")) {
        return { category, auditDefenseScore: auditScore, is100PercentDeductible: is100Percent, taxScheduleNotes: notes };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                vendor: input.vendor.slice(0, 100),
                desc: input.description.slice(0, 200),
                amount: input.amountUsd,
                role: input.artistRole || 'Independent Recording Artist',
            },
            questions: {
                tax_cat: {
                    type: 'choice' as const,
                    instructions: 'Categorize this artist expense under IRS Schedule C / 1099 independent contractor rules.',
                    criteria: {
                        EQUIPMENT_CAPITAL: 'Instruments, recording gear, audio computers subject to depreciation or Sec 179.',
                        PRODUCTION_EXPENSE: 'Studio time, mixing/mastering engineers, session musicians, VST licenses.',
                        TRAVEL_MEALS: 'Tour travel, transportation, lodging, and band tour meals.',
                        MARKETING_PROMO: 'Social ads, influencer seeding, release PR, album artwork photography.',
                        LEGAL_ADMIN: 'Entertainment attorney, contract review, copyright registration, accounting.',
                        NON_DEDUCTIBLE: 'Personal living expenses, non-stage clothing, or non-business entertainment.',
                    },
                },
                audit_strength: {
                    type: 'score' as const,
                    instructions: 'Rate the audit defense strength of this deduction across the ordered criteria levels from high audit risk (lowest level) to bulletproof IRS precedent (highest level).',
                    criteria: [
                        'High audit risk with little support.',
                        'Weak deduction support.',
                        'Plausible support needing review.',
                        'Strong documentation and precedent.',
                        'Well-documented deduction with clear precedent.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const catAns = ans?.tax_cat as { choice?: unknown } | undefined;
        const scoreAns = ans?.audit_strength as { score?: unknown } | undefined;

        const allowedExpenseCategories: readonly ExpenseDeductibilityVerdict['category'][] = [
            'EQUIPMENT_CAPITAL',
            'PRODUCTION_EXPENSE',
            'TRAVEL_MEALS',
            'MARKETING_PROMO',
            'LEGAL_ADMIN',
            'NON_DEDUCTIBLE',
        ];
        const resolvedCat = whitelistedChoice(catAns, allowedExpenseCategories) ?? category;
        const resolvedScore = Math.round(oneIndexedScore(scoreAns, auditScore));

        return {
            category: resolvedCat,
            auditDefenseScore: resolvedScore,
            is100PercentDeductible: resolvedCat !== 'NON_DEDUCTIBLE' && resolvedCat !== 'TRAVEL_MEALS' ? true : is100Percent,
            taxScheduleNotes: notes,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'expense deductibility judgment', "judgeExpenseDeductibility");
        return { category, auditDefenseScore: auditScore, is100PercentDeductible: is100Percent, taxScheduleNotes: notes };
    }
}

// ---------------------------------------------------------------------------
// Judgment 71: Tour Stop Feasibility & Turnaround Gate
// Consumer: Road Manager / Tour Routing Agent
// ---------------------------------------------------------------------------

export interface TourStopHopInput {
    originCity: string;
    destinationCity: string;
    distanceMiles: number;
    hoursBetweenShows: number;
    isOvernightDrive: boolean;
}

export interface TourStopFeasibilityVerdict {
    status: 'OPTIMAL' | 'TIGHT_TURNAROUND' | 'LOGISTIC_RISK' | 'INEFFICIENT_BACKTRACK';
    feasibilityRating: number; // 1 to 5
    warningNotes: string;
    recommendedRestHours: number;
}

export async function judgeTourStopFeasibility(
    input: TourStopHopInput
): Promise<TourStopFeasibilityVerdict> {
    const driveHoursEst = input.distanceMiles / 50; // Conservative 50mph tour bus / van average with trailer
    const availableRest = Math.max(0, input.hoursBetweenShows - driveHoursEst - 3); // 3 hrs for loadout/load-in

    let status: TourStopFeasibilityVerdict['status'] = 'OPTIMAL';
    let rating = 5;
    let warnings = 'Smooth routing: ample sleep and soundcheck margin.';
    let restHours = 8;

    if (driveHoursEst + 4 > input.hoursBetweenShows) {
        status = 'LOGISTIC_RISK';
        rating = 1;
        warnings = `CRITICAL DELAY HAZARD: ${input.distanceMiles}mi requires ~${driveHoursEst.toFixed(1)}h drive, exceeding available window (${input.hoursBetweenShows}h). High risk of missed soundcheck.`;
        restHours = 2;
    } else if (availableRest < 6) {
        status = 'TIGHT_TURNAROUND';
        rating = 2;
        warnings = `Tight turnaround: driver fatigue risk on ${input.originCity} → ${input.destinationCity} run. Consider alternate driver or midday lobby rest.`;
        restHours = 5;
    } else if (input.distanceMiles < 250 && input.hoursBetweenShows >= 20) {
        status = 'OPTIMAL';
        rating = 5;
        warnings = 'Ideal tour hop: short distance allows leisurely transit and full artist vocal recovery.';
        restHours = 9;
    }

    if (!judgmentsAvailable("judgeTourStopFeasibility")) {
        return {
            status,
            feasibilityRating: rating,
            warningNotes: warnings,
            recommendedRestHours: restHours,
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
                origin: input.originCity,
                dest: input.destinationCity,
                miles: input.distanceMiles,
                windowHours: input.hoursBetweenShows,
                overnight: input.isOvernightDrive,
            },
            questions: {
                hop_status: {
                    type: 'choice' as const,
                    instructions: 'Evaluate the physical transit feasibility of this tour stop transition for touring artists and crew.',
                    criteria: {
                        OPTIMAL: 'Safe, sustainable driving distance with sufficient sleep and soundcheck buffer.',
                        TIGHT_TURNAROUND: 'Challenging schedule requiring disciplined loadout; elevated fatigue risk.',
                        LOGISTIC_RISK: 'Dangerously tight transit window prone to vehicle delays and canceled performances.',
                        INEFFICIENT_BACKTRACK: 'Geographic backtracking that burns excessive fuel and crew energy.',
                    },
                },
                feasibility: {
                    type: 'score' as const,
                    instructions: 'Rate tour hop safety and scheduling sustainability across the ordered criteria levels from unacceptable hazard (lowest level) to perfect routing (highest level).',
                    criteria: [
                        'Unsafe or unsustainable tour hop.',
                        'Material schedule or safety concerns.',
                        'Workable with adjustments.',
                        'Safe and practical routing.',
                        'Excellent safety and scheduling fit.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedStatuses: readonly TourStopFeasibilityVerdict['status'][] = [
            'OPTIMAL', 'TIGHT_TURNAROUND', 'LOGISTIC_RISK', 'INEFFICIENT_BACKTRACK',
        ];
        const statusAns = ans?.hop_status;
        const feasiAns = ans?.feasibility as { score?: unknown } | undefined;

        const resolvedStatus = whitelistedChoice(statusAns, allowedStatuses) ?? status;
        const resolvedRating = Math.round(oneIndexedScore(feasiAns, rating));

        return {
            status: resolvedStatus,
            feasibilityRating: resolvedRating,
            warningNotes: resolvedRating <= 2 ? warnings : 'Routing certified by Road Manager Jev intelligence.',
            recommendedRestHours: restHours,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'tour stop feasibility judgment', "judgeTourStopFeasibility");
        return {
            status,
            feasibilityRating: rating,
            warningNotes: warnings,
            recommendedRestHours: restHours,
        };
    }
}


// ---------------------------------------------------------------------------
// Judgment: upscale model selection (consumer: UpscalerService, ISSUE-323)
// ---------------------------------------------------------------------------

export type UpscaleModelChoice = 'realesrgan-x4plus' | 'realesrgan-x4plus-anime';

function upscaleModelQuestion() {
    return {
        type: 'choice' as const,
        instructions:
            'An AI-generated music artwork is about to be upscaled for print. From the generation prompt below, ' +
            'classify the visual style and pick the super-resolution model that preserves it best: ' +
            "'realesrgan-x4plus' for photographic / realistic / cinematic imagery with real-world texture, " +
            "'realesrgan-x4plus-anime' for illustration, line art, flat color, anime, graphic or typographic design.",
        criteria: {
            'realesrgan-x4plus': 'Photographic, realistic, or cinematic imagery with natural textures.',
            'realesrgan-x4plus-anime': 'Illustration, line art, flat color, anime, graphic, or typographic design.',
        },
    };
}

/**
 * Choice-judge the best Real-ESRGAN model for an artwork from its generation
 * prompt. Returns null when unavailable or undecided — the consumer falls
 * back deterministically to the illustration-safe model.
 */
export async function judgeUpscaleModel(prompt: string): Promise<UpscaleModelChoice | null> {
    if (!judgmentsAvailable("judgeUpscaleModel") || !prompt.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { prompt: prompt.slice(0, 600) },
            questions: {
                model: {
                    ...upscaleModelQuestion(),
                },
            },
        });

        return confidentDeclaredChoice(result.data?.answers?.model,
            ['realesrgan-x4plus', 'realesrgan-x4plus-anime'], UPSCALE_MODEL_MIN_CONFIDENCE) as UpscaleModelChoice | null;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'upscale model judgment', "judgeUpscaleModel");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 72: Video Camera Motion Intensity & Preset Resolution
// ---------------------------------------------------------------------------

export type MotionIntensityPreset = 'SLOW_DRIFT' | 'DYNAMIC_TRACKING' | 'KINETIC_WHIP' | 'STATIC_LOCK';

export interface MotionIntensityVerdict {
    preset: MotionIntensityPreset;
    intensityScore: number; // 1 (subtle) to 5 (extreme)
    recommendedDamping: number; // 0.1 (sharp) to 1.0 (smooth)
    explanation: string;
}

export async function judgeMotionIntensityPreset(
    promptOrDescription: string
): Promise<MotionIntensityVerdict> {
    const text = (promptOrDescription || '').toLowerCase().trim();

    // Deterministic fallback
    let fallbackPreset: MotionIntensityPreset = 'DYNAMIC_TRACKING';
    let fallbackScore = 3;
    let fallbackDamping = 0.6;
    let fallbackExpl = 'Balanced dynamic tracking motion suited for modern music video presentation.';

    if (/\b(slow|calm|serene|ambient|float|drift|gentle|peaceful|dreamy)\b/.test(text)) {
        fallbackPreset = 'SLOW_DRIFT';
        fallbackScore = 1;
        fallbackDamping = 0.9;
        fallbackExpl = 'Subtle, gentle camera drift with high damping for a calm, atmospheric vibe.';
    } else if (/\b(whip|shake|fast|frenetic|glitch|hyper|intense|aggressive|chaos|rapid)\b/.test(text)) {
        fallbackPreset = 'KINETIC_WHIP';
        fallbackScore = 5;
        fallbackDamping = 0.2;
        fallbackExpl = 'High-velocity kinetic pans and snap transitions with minimal damping.';
    } else if (/\b(static|lock|locked|tripod|still|stationary|fixed|rigid)\b/.test(text)) {
        fallbackPreset = 'STATIC_LOCK';
        fallbackScore = 1;
        fallbackDamping = 1.0;
        fallbackExpl = 'Rock-steady tripod lock with zero camera jitter or translation.';
    }

    if (!judgmentsAvailable("judgeMotionIntensityPreset") || !promptOrDescription.trim()) {
        return {
            preset: fallbackPreset,
            intensityScore: fallbackScore,
            recommendedDamping: fallbackDamping,
            explanation: fallbackExpl,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { prompt: promptOrDescription.slice(0, 500) },
            questions: {
                preset: {
                    type: 'choice' as const,
                    instructions: 'Categorize the camera motion intensity and style needed for this video scene.',
                    criteria: {
                        SLOW_DRIFT: 'Gentle, atmospheric, meditative, or ambient camera drift.',
                        DYNAMIC_TRACKING: 'Smooth cinematic push-in, dolly, or subject tracking.',
                        KINETIC_WHIP: 'High-speed whip pans, rapid snap zooms, or aggressive glitch camera moves.',
                        STATIC_LOCK: 'Locked-off tripod shot with no camera movement.',
                    },
                },
                intensity: {
                    type: 'score' as const,
                    instructions: 'Score camera movement intensity across the ordered criteria levels from completely subtle/still (lowest level) to extreme hyper-kinetic (highest level).',
                    criteria: [
                        'Still or nearly imperceptible movement.',
                        'Subtle camera movement.',
                        'Moderate camera movement.',
                        'High-energy camera movement.',
                        'Extreme hyper-kinetic movement.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedPresets: readonly MotionIntensityPreset[] = [
            'SLOW_DRIFT', 'DYNAMIC_TRACKING', 'KINETIC_WHIP', 'STATIC_LOCK',
        ];
        const presetAns = ans?.preset;
        const intensityAns = ans?.intensity as { score?: unknown } | undefined;

        const resolvedPreset = whitelistedChoice(presetAns, allowedPresets) ?? fallbackPreset;
        const resolvedScore = Math.round(oneIndexedScore(intensityAns, fallbackScore));
        const dampingMap: Record<MotionIntensityPreset, number> = {
            SLOW_DRIFT: 0.9,
            DYNAMIC_TRACKING: 0.6,
            KINETIC_WHIP: 0.2,
            STATIC_LOCK: 1.0,
        };

        return {
            preset: resolvedPreset,
            intensityScore: resolvedScore,
            recommendedDamping: dampingMap[resolvedPreset] ?? fallbackDamping,
            explanation: `TypeSafe camera motion calibrated as ${resolvedPreset} (intensity ${resolvedScore}/5).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'motion intensity judgment', "judgeMotionIntensityPreset");
        return {
            preset: fallbackPreset,
            intensityScore: fallbackScore,
            recommendedDamping: fallbackDamping,
            explanation: fallbackExpl,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 73: Audio Stem Separation Recipe Resolution
// ---------------------------------------------------------------------------

export type StemSeparationRecipe = 'TWO_STEM_VOCAL_INST' | 'FOUR_STEM_CLASSIC' | 'FIVE_STEM_DETAILED' | 'PASS_THROUGH';

export interface StemSeparationRecipeVerdict {
    recipe: StemSeparationRecipe;
    recommendedModel: 'htdemucs' | 'mdx_extra' | 'bs_roformer';
    isolationConfidence: number; // 1 to 5
    rationale: string;
}

export interface StemSeparationRecipeInput {
    genre?: string;
    tempoBpm?: number;
    hasVocals?: boolean;
    instrumentTypes?: string[];
}
