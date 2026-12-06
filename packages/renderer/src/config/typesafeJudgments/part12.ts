// Part 12 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import type { MaskedTextCandidate } from '@/services/image/maskedTextEdit';
import { judgmentsAvailable, noteJudgmentFailure } from '@/config/typesafeJudgments/part01';

// ---------------------------------------------------------------------------
// Literal text in a painted image region (consumer: EditingService)
// ---------------------------------------------------------------------------

// Choice confidence measures distribution concentration, not winner probability.
// The live A–G requests returned 0.92–0.94 candidate probability / 0.84–0.88
// confidence. Require both signals rather than rejecting those clear choices.
const MASKED_TEXT_MIN_CONFIDENCE = 0.8;
const MASKED_TEXT_MIN_PROBABILITY = 0.9;

/** Decode a bounded model choice without changing the source text or drawing. */
export function canvasTextCandidateIndex(value: unknown, candidateCount: number): number | undefined {
    if (!value || typeof value !== 'object') return undefined;
    const answer = value as { type?: unknown; choice?: unknown; confidence?: unknown; probabilities?: Record<string, unknown> };
    if (answer.type !== 'choice' || typeof answer.confidence !== 'number' || !Number.isFinite(answer.confidence) || answer.confidence > 1 || answer.confidence < MASKED_TEXT_MIN_CONFIDENCE ||
        typeof answer.choice !== 'string' || !/^candidate_\d+$/.test(answer.choice)) return undefined;
    const probability = answer.probabilities?.[answer.choice];
    if (typeof probability !== 'number' || !Number.isFinite(probability) || probability > 1 || probability < MASKED_TEXT_MIN_PROBABILITY) return undefined;
    const index = Number(answer.choice.slice('candidate_'.length));
    return Number.isInteger(index) && index >= 0 && index < candidateCount ? index : undefined;
}

export interface CanvasTextRegion {
    id: string;
    prompt: string;
    candidates: MaskedTextCandidate[];
}

/** Select an exact source span only when native lettering satisfies the whole edit. */
export async function judgeCanvasTextCandidates(regions: CanvasTextRegion[]): Promise<Record<string, number>> {
    const eligible = regions.filter(region => region.candidates.length > 0 && region.prompt.length <= 4000).slice(0, 8);
    if (!judgmentsAvailable("judgeCanvasTextCandidates") || !eligible.length) return {};
    const state = { regions: Object.fromEntries(eligible.map(region => [region.id, { prompt: region.prompt, candidates: region.candidates }])) };
    if (JSON.stringify(state).length > 60_000) return {};
    const questions = Object.fromEntries(eligible.map(region => [region.id, {
        type: 'choice',
        instructions: `For state.regions[${JSON.stringify(region.id)}], choose the ONE candidate rendering that fulfills the ENTIRE requested change in the marked region. The renderer only adds the exact literal characters, using the listed font, color and style, centered and fitted inside that region. It can optionally fill that region with the candidate's solid background color. Preserve instructions concerning other regions do not require drawing those things. Choose image if any requested change is missing, the text is only mentioned for preservation, or the request needs object/scene changes, replacing or removing existing lettering, an exact point size, another placement, curved lettering, perspective, textures, logos or effects. Do not ignore requested styling or substitute different characters.`,
        criteria: {
            image: 'Use the existing image edit path: none of the plain, centered candidate text renderings completely satisfies this request, or the interpretation is uncertain.',
            ...Object.fromEntries(region.candidates.map((candidate, index) => [`candidate_${index}`, {
                ...candidate, foreground: candidate.fill === 'auto' ? 'Readable black or white chosen against the selected background' : candidate.fill, placement: 'Centered inside the painted region', sizing: 'Fit to region',
                background: candidate.background || 'Preserve existing background',
            }])),
        },
    }]));
    try {
        const judge = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(getFunctions(), 'typesafeJudge');
        const result = await judge({ state, questions });
        const approved: Record<string, number> = {};
        for (const region of eligible) {
            const index = canvasTextCandidateIndex(result.data?.answers?.[region.id], region.candidates.length);
            if (index !== undefined) approved[region.id] = index;
        }
        return approved;
    } catch (error: unknown) {
        noteJudgmentFailure(error, 'masked literal text routing', "judgeCanvasTextCandidates");
        return {};
    }
}

// ---------------------------------------------------------------------------
// Judgment 76: Statement Column Loss & Financial Drift (no consumer in the app: the renderer's CompatibilityDriftMonitor, never imported, was removed in ISSUE-1794)
// ---------------------------------------------------------------------------

export interface StatementColumnLossJudgment {
    isCriticalLoss: boolean;
    lossConfidence: number; // 0 to 1
    lossCategory: 'CRITICAL_FINANCIAL' | 'NON_CRITICAL_METADATA' | 'BENIGN_LAYOUT';
    explanation: string;
}

export const STATEMENT_COLUMN_LOSS_QUESTION = {
    type: 'noul' as const,
    instructions:
        'A royalty statement format has missing or omitted columns compared to its baseline template. ' +
        'Does the absence of these missing columns cause genuine loss of critical financial accounting, ' +
        'royalty earnings, unit counts, or track/ISRC identification data (requiring statement quarantine)?',
    criteria: {
        true: 'Critical loss: Net earnings, gross revenue, quantity/units, or ISRC/UPC identifiers are lost.',
        false: 'Benign/metadata: Commentary, promotional notes, marketing labels, or redundant display fields.',
    },
};

export function boundedJudgmentNumber(answer: unknown, field: 'noul' | 'score', max: number): number | null {
    const value = typeof answer === 'number'
        ? answer
        : answer !== null && typeof answer === 'object' && !Array.isArray(answer)
            ? (answer as Record<string, unknown>)[field]
            : undefined;
    return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max
        ? value
        : null;
}

/**
 * Semantically evaluate whether missing columns in a royalty statement represent
 * critical financial data loss requiring file quarantine.
 */
export async function judgeStatementColumnLoss(
    missingColumns: string[],
    formatId: string
): Promise<StatementColumnLossJudgment | null> {
    if (!judgmentsAvailable("judgeStatementColumnLoss") || missingColumns.length === 0) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                formatId: formatId.slice(0, 100),
                missingColumns: missingColumns.slice(0, 20),
            },
            questions: {
                is_critical_loss: STATEMENT_COLUMN_LOSS_QUESTION,
            },
        });

        const ans = result.data?.answers?.is_critical_loss;
        const prob = boundedJudgmentNumber(ans, 'noul', 1);
        if (prob === null) return null;

        const isCriticalLoss = prob >= 0.70;
        return {
            isCriticalLoss,
            lossConfidence: Math.round(prob * 100) / 100,
            lossCategory: isCriticalLoss ? 'CRITICAL_FINANCIAL' : 'NON_CRITICAL_METADATA',
            explanation: isCriticalLoss
                ? `Missing columns (${missingColumns.join(', ')}) represent critical revenue or tracking data.`
                : `Missing columns (${missingColumns.join(', ')}) are non-critical supplementary metadata.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'statement column loss judgment', "judgeStatementColumnLoss");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 77: Event Retention Tier & Business Permanence (consumer: EventLogger)
// ---------------------------------------------------------------------------

export type EventRetentionTier = 'working' | 'shortTerm' | 'longTerm' | 'archived';

export interface EventRetentionJudgment {
    recommendedTier: EventRetentionTier;
    isPermanentRecord: boolean;
    permanenceScore: number; // 0 to 4
    rationale: string;
}

export const EVENT_PERMANENCE_QUESTION = {
    type: 'score' as const,
    instructions:
        'A memory event was logged in the artist agent operating system. Score the legal, financial, ' +
        'and creative permanence of this event from 0 (ephemeral banter/ambient telemetry) to 4 (critical business/contractual record).',
    criteria: [
        'Ephemeral — ambient UI telemetry, momentary navigation, ping/pong banter.',
        'Low — temporary task note, working scratchpad, daily session chatter.',
        'Medium — project milestone, creative iteration feedback, meeting summary.',
        'High — rights claim, split discussion, budget commitment, collaborator consent.',
        'Critical — signed split sheet, copyright filing, formal payout, tax document, explicit legal terms.',
    ],
};

export const EVENT_IS_BUSINESS_RECORD_QUESTION = {
    type: 'noul' as const,
    instructions:
        'Does this event represent a permanent business, contractual, or financial record that must be retained in longTerm/archived storage rather than pruned as ambient working context?',
    criteria: {
        true: 'Financial receipts, split contracts, copyright registrations, rights transfers, tax documents, or durable agreement terms.',
        false: 'Transient UI events, ephemeral small talk, temporary debug statements, or scratchpad drafts.',
    },
};

/**
 * Semantically evaluate whether an event record represents a durable business/rights artifact
 * that should be preserved in longTerm or archived memory rather than demoted by age.
 */
export async function judgeEventRetentionTier(
    text: string,
    type: string,
    meta?: Record<string, unknown>
): Promise<EventRetentionJudgment | null> {
    if (!judgmentsAvailable("judgeEventRetentionTier") || !text.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                text: text.slice(0, 400),
                type,
                metaSummary: meta ? Object.keys(meta).join(', ') : 'none',
            },
            questions: {
                permanence: EVENT_PERMANENCE_QUESTION,
                is_business_record: EVENT_IS_BUSINESS_RECORD_QUESTION,
            },
        });

        const permAns = result.data?.answers?.permanence;
        const bizAns = result.data?.answers?.is_business_record;

        const permScore = boundedJudgmentNumber(permAns, 'score', EVENT_PERMANENCE_QUESTION.criteria.length - 1);
        const bizProb = boundedJudgmentNumber(bizAns, 'noul', 1);
        if (permScore === null || bizProb === null) return null;

        const isPermanentRecord = bizProb >= 0.70 || permScore >= 3;
        let recommendedTier: EventRetentionTier = 'working';
        if (permScore >= 3.5 || bizProb >= 0.85) {
            recommendedTier = 'longTerm';
        } else if (permScore >= 2 || bizProb >= 0.50) {
            recommendedTier = 'shortTerm';
        }

        return {
            recommendedTier,
            isPermanentRecord,
            permanenceScore: Math.round(permScore * 10) / 10,
            rationale: isPermanentRecord
                ? `High business permanence (score ${permScore}/4): retains contractual/financial evidence.`
                : `Transient context (score ${permScore}/4): suitable for standard age-based decay.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'event retention tier judgment', "judgeEventRetentionTier");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment: Workflow Branch Condition (consumer: WorkflowEngine)
// ---------------------------------------------------------------------------

export const WORKFLOW_ROUTER_MIN_CONFIDENCE = 0.65;

export function workflowBranchConditionQuestion(condition: string) {
    return {
        type: 'noul' as const,
        instructions:
            `Evaluate whether the provided payload or data satisfies the workflow condition: "${condition}". ` +
            'Answer true if the data clearly satisfies the condition, false if it does not or contradicts it.',
        criteria: {
            true: `The data satisfies "${condition}".`,
            false: `The data does not satisfy "${condition}".`,
        },
    };
}

/**
 * TypeSafe System One (JEV) judgment for natural language workflow conditions.
 * Fast, deterministic boolean decision without expensive LLM prompt-and-parse loops.
 */
export async function judgeWorkflowCondition(
    dataPayload: string,
    condition: string,
): Promise<boolean | null> {
    if (!judgmentsAvailable("judgeWorkflowCondition") || !condition.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                data: dataPayload.slice(0, 1000),
                condition,
            },
            questions: {
                matches_condition: workflowBranchConditionQuestion(condition),
            },
        });

        const ans = result.data?.answers?.matches_condition;
        const prob = boundedJudgmentNumber(ans, 'noul', 1);
        if (prob === null) return null;

        return prob >= WORKFLOW_ROUTER_MIN_CONFIDENCE;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'workflow condition judgment', "judgeWorkflowCondition");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 78: Creative Prompt Target Studio Mode (consumer: CreativeStudio / DirectGenerationTab)
// ---------------------------------------------------------------------------

export type CreativeStudioTargetMode = 'image' | 'video' | 'omni';

export type AmbientCreativeEvidence =
    | { source: 'jev'; confidence: number }
    | { source: 'heuristic'; confidence: null };

export const GALLERY_PROMPT_FIT_MIN_CONFIDENCE = 0.65;
export const PLP_FORMAT_MIN_CONFIDENCE = 0.65;

export function ambientJudgmentConfidence(answer: unknown, kind: 'choice' | 'score', minimum: number): number | null {
    if (!answer || typeof answer !== 'object' || Array.isArray(answer)) return null;
    const value = answer as { type?: unknown; confidence?: unknown };
    return value.type === kind && typeof value.confidence === 'number' && Number.isFinite(value.confidence) &&
        value.confidence >= minimum && value.confidence <= 1 ? value.confidence : null;
}

export type CreativePromptModeVerdict = {
    suggestedMode: CreativeStudioTargetMode;
    reason: string;
} & AmbientCreativeEvidence;

export const CREATIVE_PROMPT_MODE_MIN_CONFIDENCE = 0.70;

const VIDEO_KEYWORD_PATTERNS = [
    /\b(video|clip|footage|motion|camera\s+(?:pan|orbit|movement|move)|orbit|pan\s+(?:left|right|up|down)|tilt|zoom\s+(?:in|out)|tracking\s+shot|drone\s+shot|fps|slow\s+motion|timelapse|hyperlapse|b-roll|transition|animate[d]?|looping|veo)\b/i,
];

const OMNI_KEYWORD_PATTERNS = [
    /\b(remix|mashup|fusion|style\s+transfer|interpolate|transform\s+style|multimodal|blend\s+video)\b/i,
];

export function deterministicCreativePromptModeFallback(
    prompt: string,
    currentMode: CreativeStudioTargetMode,
): CreativePromptModeVerdict {
    const text = prompt.trim();
    if (!text) {
        return {
            suggestedMode: currentMode,
            source: 'heuristic',
            confidence: null,
            reason: 'Empty prompt defaults to current mode.',
        };
    }

    if (OMNI_KEYWORD_PATTERNS.some((pattern) => pattern.test(text))) {
        return {
            suggestedMode: 'omni',
            source: 'heuristic',
            confidence: null,
            reason: 'Prompt mentions remixing, style transfer, or multimodal blending.',
        };
    }

    if (VIDEO_KEYWORD_PATTERNS.some((pattern) => pattern.test(text))) {
        return {
            suggestedMode: 'video',
            source: 'heuristic',
            confidence: null,
            reason: 'Prompt contains motion, camera direction, or video keywords.',
        };
    }

    return {
        suggestedMode: 'image',
        source: 'heuristic',
        confidence: null,
        reason: 'Prompt is focused on static illustration, album art, or photograph.',
    };
}

export function creativePromptModeQuestion() {
    return {
        type: 'choice' as const,
        instructions:
            'A creator typed a prompt in the music creative studio. Pick the SINGLE best creative studio mode ' +
            'to fulfill this prompt: "image" (static artwork, album covers, character design, photos), ' +
            '"video" (Veo clips, motion, animations, camera pans, kinetic visuals), or ' +
            '"omni" (remixing existing footage, multi-modal transformations, style fusion).',
        criteria: {
            image: 'Static image art, album cover, poster, photography, still graphic.',
            video: 'Motion video, camera movement, cinematic scene, animation, Veo clip.',
            omni: 'Multimodal remix, video style transfer, frame transformation, blend.',
        },
    };
}
