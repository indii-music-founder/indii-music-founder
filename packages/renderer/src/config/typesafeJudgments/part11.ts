// Part 11 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { confidentDeclaredChoice, judgmentsAvailable, noteJudgmentFailure, UPSCALE_MODEL_MIN_CONFIDENCE, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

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

