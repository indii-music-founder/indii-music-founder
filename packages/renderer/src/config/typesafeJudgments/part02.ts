// Part 2 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { parseBoardroomIntentDecision } from '@/config/boardroomIntentPolicy';
import type { BoardroomIntent } from '@/config/boardroomIntentPolicy';
import type { SemanticCallAdmission } from '@/services/agent/governance/SemanticCallBudget';
import { BOARDROOM_INTENT_MIN_CONFIDENCE, BOARDROOM_INTENT_QUESTION, BOARDROOM_JUDGMENT_TIMEOUT_MS, invokeTypesafeJudge, judgmentsAvailable, noteJudgmentFailure, ORCHESTRATION_COMPLEXITY_QUESTION, ORCHESTRATION_PATH_MIN_CONFIDENCE, type OrchestrationPathType } from '@/config/typesafeJudgments/part01';

export async function judgeBoardroomIntent(
    query: string,
    recentConversation: string,
    attachedImageCount = 0,
    signal?: AbortSignal,
    admission?: SemanticCallAdmission,
): Promise<BoardroomIntent | null> {
    if (!judgmentsAvailable("judgeBoardroomIntent") || !query.trim()) return null;
    try {
        const answers = await invokeTypesafeJudge(
            {
                state: { query: query.slice(0, 6000), recentConversation: recentConversation.slice(-6000), attachedImageCount },
                questions: { intent: BOARDROOM_INTENT_QUESTION },
            },
            admission,
            { timeoutMs: BOARDROOM_JUDGMENT_TIMEOUT_MS, signal },
        );
        return parseBoardroomIntentDecision(answers?.intent, BOARDROOM_INTENT_MIN_CONFIDENCE);
    } catch (error) { noteJudgmentFailure(error, 'Boardroom intent', "judgeBoardroomIntent"); return null; }
}

/**
 * Choice-judge whether a user request requires simple routing, parallel fan-out,
 * or complex graph decomposition.
 * Returns the path and confidence, or null when unavailable or low confidence.
 */
export async function judgeOrchestrationComplexity(
    query: string,
    signal?: AbortSignal,
    admission?: SemanticCallAdmission,
): Promise<{ path: OrchestrationPathType; confidence: number } | null> {
    if (!judgmentsAvailable("judgeOrchestrationComplexity") || !query.trim()) return null;

    try {
        const answers = await invokeTypesafeJudge(
            {
                state: { query: query.slice(0, 1000) },
                questions: { complexity: ORCHESTRATION_COMPLEXITY_QUESTION },
            },
            admission,
            { timeoutMs: BOARDROOM_JUDGMENT_TIMEOUT_MS, signal },
        );

        const answer = answers?.complexity as { choice?: unknown; confidence?: unknown } | undefined;
        if (!answer || typeof answer !== 'object') return null;

        const choice = answer.choice;
        const confidence = answer.confidence;

        const validPaths: OrchestrationPathType[] = ['simple', 'parallel', 'complex'];
        if (typeof choice !== 'string' || !validPaths.includes(choice as OrchestrationPathType)) {
            return null;
        }

        if (typeof confidence !== 'number' || !Number.isFinite(confidence) ||
            confidence < ORCHESTRATION_PATH_MIN_CONFIDENCE || confidence > 1) {
            return null;
        }

        return { path: choice as OrchestrationPathType, confidence };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'orchestration complexity judgment', "judgeOrchestrationComplexity");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 8: collaborator role semantics & agreements (consumer: CollaborationSplitsCompiler)
// ---------------------------------------------------------------------------

export type CollaboratorRoleCategory = 'producer' | 'writer' | 'featured_artist' | 'engineer' | 'other';

export const COLLABORATOR_ROLE_QUESTION = {
    type: 'choice' as const,
    instructions:
        'A music collaboration split specifies contributor roles. Classify the primary category of this collaborator role.',
    criteria: {
        producer: 'Music producer, beatmaker, co-producer, track producer creating the backing track.',
        writer: 'Songwriter, lyricist, composer, melody writer.',
        featured_artist: 'Featured vocalist, guest performer, featured musician.',
        engineer: 'Mixing engineer, mastering engineer, recording engineer.',
        other: 'Executive producer, manager, assistant, label, or miscellaneous non-creative credit.',
    },
};

export const PRODUCER_AGREEMENT_QUESTION = {
    type: 'noul' as const,
    instructions:
        'Does this collaborator role represent a music production role that standardly requires a Producer Agreement and points/advances clearance?',
    criteria: {
        true: 'The collaborator is an audio producer who creates or shapes the track recording.',
        false: 'The collaborator is a writer, engineer, featured artist, or purely business executive without track-level production agreements needed.',
    },
};

export interface RoleSemanticJudgment {
    roleCategory: CollaboratorRoleCategory;
    isProducerRequiringAgreement: boolean;
    confidence: number;
}

export const PRODUCER_AGREEMENT_YES_MIN = 0.70;
export const PRODUCER_AGREEMENT_NO_MAX = 0.30;

/**
 * Semantically judge collaborator role strings to determine their primary category
 * and whether a standard producer agreement is legally required.
 */
export async function judgeCollaboratorRoleSemantics(
    role: string,
    contributionNotes?: string
): Promise<RoleSemanticJudgment | null> {
    if (!judgmentsAvailable("judgeCollaboratorRoleSemantics") || !role.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                role: role.slice(0, 100),
                notes: contributionNotes ? contributionNotes.slice(0, 300) : '',
            },
            questions: {
                category: COLLABORATOR_ROLE_QUESTION,
                requires_agreement: PRODUCER_AGREEMENT_QUESTION,
            },
        });

        const catAns = result.data?.answers?.category as { choice?: unknown; confidence?: unknown } | undefined;
        const agreeAns = result.data?.answers?.requires_agreement;

        if (!catAns || typeof catAns.choice !== 'string') return null;

        const choice = catAns.choice.toLowerCase();
        const confidence = catAns.confidence;
        const validCategories: CollaboratorRoleCategory[] = ['producer', 'writer', 'featured_artist', 'engineer', 'other'];
        if (!validCategories.includes(choice as CollaboratorRoleCategory)) return null;
        if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;

        const agreeProb = typeof agreeAns === 'number'
            ? agreeAns
            : (agreeAns as { noul?: unknown } | null)?.noul;

        if (typeof agreeProb !== 'number' || !Number.isFinite(agreeProb) || agreeProb < 0 || agreeProb > 1 ||
            (agreeProb > PRODUCER_AGREEMENT_NO_MAX && agreeProb < PRODUCER_AGREEMENT_YES_MIN)) return null;
        const isProducerRequiringAgreement = agreeProb >= PRODUCER_AGREEMENT_YES_MIN;

        return {
            roleCategory: choice as CollaboratorRoleCategory,
            isProducerRequiringAgreement,
            confidence,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'collaborator role semantics judgment', "judgeCollaboratorRoleSemantics");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 9: expense auto-categorization & tax deductibility (consumer: ExpenseTracker)
// ---------------------------------------------------------------------------

export type ExpenseCategoryType =
    | 'Equipment'
    | 'Software / Plugins'
    | 'Marketing'
    | 'Travel'
    | 'Services'
    | 'Other';

export const EXPENSE_CATEGORY_QUESTION = {
    type: 'choice' as const,
    instructions:
        'An independent music artist entered an expense receipt or line item. Categorize this expense into the primary business expense category.',
    criteria: {
        Equipment: 'Hardware instruments, guitars, audio interfaces, microphones, cables, monitors, physical gear.',
        'Software / Plugins': 'DAWs, VST plugins, subscriptions, cloud sample packs, digital audio tools, software licenses.',
        Marketing: 'Social media ads, PR campaigns, billboard promos, playlist pitch fees, album artwork design.',
        Travel: 'Tour travel, flights, hotels, tour van rentals, mileage, gas for performances.',
        Services: 'Mixing/mastering engineers, session musicians, studio hourly rental, vocal coaching, legal/accounting fees.',
        Other: 'General office supplies, shipping, meals, merchandise production, or unclassified costs.',
    },
};

export const EXPENSE_TAX_DEDUCTIBLE_QUESTION = {
    type: 'noul' as const,
    instructions:
        'Is this expense typically recognized as an ordinary and necessary tax-deductible business expense for an independent musician or recording artist?',
    criteria: {
        true: 'Legitimate business expense directly tied to music production, performance, marketing, or operations.',
        false: 'Personal expense, non-deductible fine, or non-business expenditure.',
    },
};

export interface ExpenseCategorizationJudgment {
    category: ExpenseCategoryType;
    isTaxDeductible: boolean;
    confidence: number;
}

/**
 * Semantically categorize an expense by vendor and description and evaluate
 * tax deductibility using Jev.
 */
export async function judgeExpenseCategorization(
    vendor: string,
    description?: string,
    amount?: number
): Promise<ExpenseCategorizationJudgment | null> {
    if (!judgmentsAvailable("judgeExpenseCategorization") || !vendor.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                vendor: vendor.slice(0, 100),
                description: (description || '').slice(0, 300),
                amount: typeof amount === 'number' ? amount : null,
            },
            questions: {
                category: EXPENSE_CATEGORY_QUESTION,
                is_tax_deductible: EXPENSE_TAX_DEDUCTIBLE_QUESTION,
            },
        });

        const catAns = result.data?.answers?.category as { choice?: unknown; confidence?: unknown } | undefined;
        const taxAns = result.data?.answers?.is_tax_deductible;

        if (!catAns || typeof catAns.choice !== 'string') return null;

        const choice = catAns.choice;
        const confidence = catAns.confidence;
        if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) return null;
        const validCategories: ExpenseCategoryType[] = [
            'Equipment',
            'Software / Plugins',
            'Marketing',
            'Travel',
            'Services',
            'Other',
        ];
        if (!validCategories.includes(choice as ExpenseCategoryType)) return null;

        const taxValue = typeof taxAns === 'number'
            ? taxAns
            : (taxAns as { noul?: unknown } | null)?.noul;
        const taxProb = typeof taxValue === 'number' ? taxValue : NaN;

        // An absent or malformed tax answer is not evidence of deductibility.
        // Returning null leaves the receipt's tax status unset for review.
        if (!Number.isFinite(taxProb) || taxProb < 0 || taxProb > 1) return null;
        const isTaxDeductible = taxProb >= 0.65;

        return {
            category: choice as ExpenseCategoryType,
            isTaxDeductible,
            confidence,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'expense categorization judgment', "judgeExpenseCategorization");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 10: brand mark disambiguation (consumer: BrandComplianceService)
// ---------------------------------------------------------------------------

export interface DetectedVisualCandidate {
    id: string;
    label: string;
    boxDescription: string;
}

export const BRAND_MARK_NONE = 'none';
export const BRAND_MARK_MIN_CONFIDENCE = 0.5;

/**
 * Choice-judge which detected visual candidate represents the artist's brand logo mark.
 * Returns the candidate ID or null when unavailable or no candidate is a logo.
 */
export async function judgeBrandMarkCandidate(
    candidates: DetectedVisualCandidate[],
    brandContext?: string
): Promise<string | null> {
    if (!judgmentsAvailable("judgeBrandMarkCandidate") || candidates.length === 0) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const criteria: Record<string, string> = {
            [BRAND_MARK_NONE]: 'None of the detected objects is the artist logo mark.',
        };
        for (const c of candidates) {
            criteria[c.id] = `Object labeled "${c.label}" located at ${c.boxDescription}.`;
        }

        const result = await judgeFn({
            state: {
                brand: (brandContext || 'Artist brand logo mark').slice(0, 300),
                candidates: candidates.map((c) => ({ id: c.id, label: c.label, position: c.boxDescription })),
            },
            questions: {
                logo_mark: {
                    type: 'choice',
                    instructions:
                        'Several visual objects were detected in artwork. Select the ONE candidate that represents ' +
                        'the official artist or brand logo mark (e.g. monogram, wordmark, symbol, emblem). If none represent the logo, select "none".',
                    criteria,
                },
            },
        });

        const answer = result.data?.answers?.logo_mark as { choice?: unknown; confidence?: unknown } | undefined;
        if (!answer || typeof answer.choice !== 'string'
            || typeof answer.confidence !== 'number'
            || !Number.isFinite(answer.confidence)
            || answer.confidence < BRAND_MARK_MIN_CONFIDENCE
            || answer.confidence > 1) return null;

        const choice = answer.choice;
        if (choice === BRAND_MARK_NONE || !candidates.some((c) => c.id === choice)) {
            return null;
        }

        return choice;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'brand mark disambiguation judgment', "judgeBrandMarkCandidate");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 11: command intent & module navigation (consumer: UnifiedCommandMenu)
// ---------------------------------------------------------------------------

export type CommandDestinationModule =
    | 'finance'
    | 'creative'
    | 'distribution'
    | 'publishing'
    | 'legal'
    | 'marketing'
    | 'settings'
    | 'none';

export const COMMAND_INTENT_MIN_CONFIDENCE = 0.65;

export const COMMAND_TARGET_MODULE_QUESTION = {
    type: 'choice' as const,
    instructions:
        'An independent music artist entered a search query in the app global command palette (⌘K). ' +
        'Select the ONE app module destination that directly handles this request. If none fits, select "none".',
    criteria: {
        finance: 'Royalties, earnings, payout splits, invoices, business expenses, accounting, recoupment, tax forms.',
        creative: 'Album artwork, canvas, video editor, generative visuals, visual branding, photo shoot, Veo video generation.',
        distribution: 'Distributor delivery (Spotify, Apple Music), DDEX, metadata pre-flight QC, release packaging, audio loudness inspection.',
        publishing: 'Songwriting splits, mechanical royalties, PRO registration (ASCAP, BMI), copyright filing, composition catalogs.',
        legal: 'Master recording rights, split sheet agreements, work-for-hire contracts, legal contracts, licenses.',
        marketing: 'Artist profile, bio, press kit, visual brand identity, social links, streaming audience metrics, playlist charting, radio plays, and listener insights.',
        settings: 'App preferences, API keys, audio hardware configuration, keyboard shortcuts, account profile settings.',
        none: 'The query is nonsensical or unrelated to any of these application modules.',
    } satisfies Record<CommandDestinationModule, string>,
};

export const COMMAND_INTENT_ACTION_QUESTION = {
    type: 'choice' as const,
    instructions:
        'Does the user query ask for a specific deep action rather than general module navigation?',
    criteria: {
        audio_qc: 'Audio pre-flight quality check, loudness test, or acoustic validation.',
        quick_notes: 'Jotting a quick note, memo, or idea.',
        report_bug: 'Reporting an error, issue, bug, or crash in the app.',
        request_feature: 'Requesting a new feature or improvement.',
        navigate: 'General navigation to an app module or workspace.',
        none: 'Unclear or unrecognized action.',
    },
};

export interface CommandIntentJudgment {
    targetModule: CommandDestinationModule | null;
    action: string | null;
    suggestedLabel: string;
    confidence: number;
}

export async function judgeCommandIntent(
    query: string
): Promise<CommandIntentJudgment | null> {
    if (!judgmentsAvailable("judgeCommandIntent") || !query.trim() || query.trim().length < 3) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { query: query.slice(0, 300) },
            questions: {
                target_module: COMMAND_TARGET_MODULE_QUESTION,
                intent_action: COMMAND_INTENT_ACTION_QUESTION,
            },
        });

        const modAns = result.data?.answers?.target_module as { choice?: unknown; confidence?: unknown } | undefined;
        const actAns = result.data?.answers?.intent_action as { choice?: unknown } | undefined;

        if (!modAns || typeof modAns.choice !== 'string' ||
            !Object.hasOwn(COMMAND_TARGET_MODULE_QUESTION.criteria, modAns.choice)) return null;

        const modChoice = modAns.choice as CommandDestinationModule;
        const confidence = modAns.confidence;
        if (typeof confidence !== 'number' || !Number.isFinite(confidence) ||
            confidence < 0 || confidence > 1) return null;

        if (confidence < COMMAND_INTENT_MIN_CONFIDENCE || modChoice === 'none') {
            return null;
        }

        const action = typeof actAns?.choice === 'string' &&
            Object.hasOwn(COMMAND_INTENT_ACTION_QUESTION.criteria, actAns.choice) && actAns.choice !== 'none'
            ? actAns.choice
            : null;

        const MODULE_LABELS: Record<Exclude<CommandDestinationModule, 'none'>, string> = {
            finance: 'Finance & Royalties',
            creative: 'Creative Studio (Art & Video)',
            distribution: 'Distribution & Pre-Flight QC',
            publishing: 'Publishing & Songwriting',
            legal: 'Legal & Split Sheets',
            marketing: 'Marketing & Artist Profile',
            settings: 'Settings & Preferences',
        };

        const suggestedLabel = MODULE_LABELS[modChoice];

        return {
            targetModule: modChoice,
            action,
            suggestedLabel,
            confidence,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'command intent judgment', "judgeCommandIntent");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 12: video treatment preset selection (consumer: treatmentPresets)
// ---------------------------------------------------------------------------

export const VIDEO_TREATMENT_CHOICE_MIN_CONFIDENCE = 0.65;
export const VIDEO_TREATMENT_NONE = 'none';

export const VIDEO_TREATMENT_QUESTION = {
    type: 'choice' as const,
    instructions:
        'A music artist or video director described the visual aesthetic or treatment for a video project. ' +
        'Select the ONE preset that best captures the mood, lighting, and cinematic style. ' +
        'If none clearly fits, select "none".',
    criteria: {
        'amber-night-cinematic': 'Night, warm amber streetlights, moody, cinematic Detroit glow, dark shadows.',
        'clean-grid': 'Minimalist, tech, clean studio lines, modern neutral aesthetic, structured grid.',
        'bold-arrival': 'High impact, big statement, dramatic entrance, punchy contrast, bold reveal.',
        'neon-night': 'Electric cyan/magenta, nightlife, colored stage lighting, club rave.',
        'vinyl-warm': 'Nostalgic analog, soul, jazz, retro vinyl groove, warm sepia/brown tones.',
        'cold-blue': 'Clinical precision, icy blue, crisp winter, detached atmospheric calm.',
        'sunset-punch': 'Warm golden hour, summer sunset, vibrant orange/red, high energy.',
        'raw-documentary': 'Behind-the-scenes, honest gritty realism, unpolished raw footage, neutral tones.',
        'candy-pop': 'Playful bubblegum, bright pastel pink, fun, energetic pop aesthetic.',
        [VIDEO_TREATMENT_NONE]: 'The artistic direction does not plausibly match any of these presets.',
    },
};

export async function judgeVideoTreatmentPreset(
    direction: string,
    artistBrandVibe?: string
): Promise<string | null> {
    if (!judgmentsAvailable("judgeVideoTreatmentPreset") || !direction.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                direction: direction.slice(0, 500),
                brandVibe: (artistBrandVibe || '').slice(0, 200),
            },
            questions: { preset: VIDEO_TREATMENT_QUESTION },
        });

        const answer = result.data?.answers?.preset as { choice?: unknown; confidence?: unknown } | undefined;
        if (!answer || typeof answer.choice !== 'string') return null;

        const choice = answer.choice;
        const confidence = answer.confidence;

        if (!Object.hasOwn(VIDEO_TREATMENT_QUESTION.criteria, choice) || choice === VIDEO_TREATMENT_NONE ||
            typeof confidence !== 'number' || !Number.isFinite(confidence) ||
            confidence < VIDEO_TREATMENT_CHOICE_MIN_CONFIDENCE || confidence > 1) {
            return null;
        }

        return choice;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'video treatment preset judgment', "judgeVideoTreatmentPreset");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 13: video aspect ratio intent (consumer: videoAspectRatio)
// ---------------------------------------------------------------------------

export type TargetVideoRatio = '16:9' | '9:16';

export const VIDEO_ASPECT_RATIO_QUESTION = {
    type: 'choice' as const,
    instructions:
        'An artist requested video generation with target format instructions. ' +
        'Determine whether the intended output is horizontal widescreen ("16:9") or vertical portrait ("9:16"). ' +
        'If neither is indicated, select "unknown".',
    criteria: {
        '16:9': 'Horizontal widescreen: YouTube, desktop, cinema, landscape TV, traditional music video.',
        '9:16': 'Vertical portrait: TikTok, Instagram Reels, YouTube Shorts, Spotify Canvas, mobile story.',
        unknown: 'Format is unspecified or ambiguous.',
    },
};

export async function judgeVideoAspectRatioIntent(
    input: string
): Promise<TargetVideoRatio | null> {
    if (!judgmentsAvailable("judgeVideoAspectRatioIntent") || !input.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { input: input.slice(0, 300) },
            questions: { aspectRatio: VIDEO_ASPECT_RATIO_QUESTION },
        });

        const answer = result.data?.answers?.aspectRatio as { choice?: unknown; confidence?: unknown } | undefined;
        if (!answer || typeof answer.choice !== 'string') return null;

        const choice = answer.choice;
        if (choice === '16:9' || choice === '9:16') {
            return choice;
        }
        return null;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'video aspect ratio intent judgment', "judgeVideoAspectRatioIntent");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 14: stream anomaly context clues (consumer: AnomalyDetector)
// ---------------------------------------------------------------------------

export type StreamContextSignal =
    | 'social_discovery_mentioned'
    | 'playlist_mentioned'
    | 'repeated_plays_mentioned'
    | 'reporting_delay_mentioned'
    | 'no_source_clue';

export const STREAM_ANOMALY_CONTEXT_QUESTION = {
    type: 'choice' as const,
    instructions:
        'Classify only what the supplied note explicitly mentions about a streaming spike. ' +
        'The note is unverified; do not infer the actual traffic source, artificial streaming, or DSP enforcement.',
    criteria: {
        social_discovery_mentioned: 'The note explicitly mentions social discovery or a social campaign.',
        playlist_mentioned: 'The note explicitly mentions a playlist placement.',
        repeated_plays_mentioned: 'The note explicitly mentions repetitive or looped plays.',
        reporting_delay_mentioned: 'The note explicitly mentions a distributor reporting delay or batch.',
        no_source_clue: 'The note gives no clue about a traffic source.',
    },
};

export interface StreamAnomalyVerdict {
    contextSignal: StreamContextSignal;
    contextConfidence: number;
    recommendation: string;
}

export async function judgeStreamVelocityAnomaly(
    trackName: string,
    pctIncrease: number,
    context?: string
): Promise<StreamAnomalyVerdict | null> {
    if (!Number.isFinite(pctIncrease) || pctIncrease < 0) return null;
    const note = context?.trim();
    if (!note || !judgmentsAvailable("judgeStreamVelocityAnomaly")) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                trackName: trackName.slice(0, 100),
                pctIncrease,
                context: note.slice(0, 300),
            },
            questions: {
                context_signal: STREAM_ANOMALY_CONTEXT_QUESTION,
            },
        });

        const answer = result.data?.answers?.context_signal as { choice?: unknown; confidence?: unknown } | undefined;
        if (!answer || typeof answer.choice !== 'string' ||
            !Object.prototype.hasOwnProperty.call(STREAM_ANOMALY_CONTEXT_QUESTION.criteria, answer.choice) ||
            typeof answer.confidence !== 'number' || !Number.isFinite(answer.confidence) ||
            answer.confidence < 0.5 || answer.confidence > 1) return null;

        return {
            contextSignal: answer.choice as StreamContextSignal,
            contextConfidence: answer.confidence,
            recommendation: 'The note is an unverified clue. Review the provider traffic sources and recent promotion; ask your distributor or label to investigate any unexplained spike.',
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'stream velocity anomaly judgment', "judgeStreamVelocityAnomaly");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 15: fan-to-merch SKU routing (consumer: Merchandise / Listener Feed)
// ---------------------------------------------------------------------------

export interface MerchProductCandidate {
    id: string;
    name: string;
    category?: string;
    color?: string;
    description?: string;
}

export const MERCH_SKU_NONE = 'none';
export const MERCH_SKU_MIN_CONFIDENCE = 0.70;

export async function judgeFanToMerchSku(
    fanQuery: string,
    products: MerchProductCandidate[]
): Promise<string | null> {
    if (!judgmentsAvailable("judgeFanToMerchSku") || !fanQuery.trim() || products.length === 0) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const criteria: Record<string, string> = {
            [MERCH_SKU_NONE]: 'None of the active merchandise products match the fan request.',
        };
        for (const p of products) {
            criteria[p.id] = `${p.name} (${p.category || 'apparel'}, ${p.color || 'standard'}) - ${p.description || ''}`;
        }

        const result = await judgeFn({
            state: {
                fanQuery: fanQuery.slice(0, 300),
                products: products.map((p) => ({ id: p.id, name: p.name, category: p.category, color: p.color })),
            },
            questions: {
                matched_sku: {
                    type: 'choice',
                    instructions:
                        'A listener in the social music feed wants to buy artist merch. Match the fan query to the exact ' +
                        'Print-on-Demand product SKU in the artist catalog. If none matches, pick "none".',
                    criteria,
                },
            },
        });

        const answer = result.data?.answers?.matched_sku as { choice?: unknown; confidence?: unknown } | undefined;
        if (!answer || typeof answer.choice !== 'string') return null;

        const choice = answer.choice;
        const confidence = answer.confidence;

        if (choice === MERCH_SKU_NONE || typeof confidence !== 'number' || !Number.isFinite(confidence) ||
            confidence < MERCH_SKU_MIN_CONFIDENCE || confidence > 1) {
            return null;
        }

        return products.some((p) => p.id === choice) ? choice : null;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'fan-to-merch SKU routing judgment', "judgeFanToMerchSku");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 16: aesthetic cultural & mood tagging (consumer: Ingestion / Social Feed)
// ---------------------------------------------------------------------------

export type AestheticCultureTag =
    | '90s-grunge-revival'
    | 'midnight-lo-fi'
    | 'detroit-electro-soul'
    | 'analog-bedroom-pop'
    | 'retro-synthwave'
    | 'dark-ambient-trap'
    | 'golden-era-boom-bap'
    | 'indie-folk-acoustic'
    | 'hyperpop-glitch'
    | 'other';

export const AESTHETIC_TAG_QUESTION = {
    type: 'choice' as const,
    instructions:
        'An independent music artist uploaded a track with raw title, lyrics, or notes. ' +
        'Classify this track into the most accurate social music discovery aesthetic / subculture.',
    criteria: {
        '90s-grunge-revival': 'Distorted guitars, raw garage vocals, nostalgic 90s alternative rock energy.',
        'midnight-lo-fi': 'Chilled beats, vinyl crackle, mellow piano, late night study or relax aesthetic.',
        'detroit-electro-soul': 'Detroit techno/electro grooves, Motown soul harmony, punchy 808s, futuristic funk.',
        'analog-bedroom-pop': 'Warm tape saturation, dreamy guitar hooks, introspective DIY indie songwriting.',
        'retro-synthwave': 'Retro 80s analog synthesizers, night drives, driving basslines, arpeggios.',
        'dark-ambient-trap': 'Sub-bass 808s, atmospheric dark pads, moody modern trap cadences.',
        'golden-era-boom-bap': 'Dusty vinyl drum breaks, sample chops, classic East/Midwest hip-hop lyricism.',
        'indie-folk-acoustic': 'Fingerpicked acoustic guitars, intimate vocal harmonies, organic warmth.',
        'hyperpop-glitch': 'Pitch-shifted vocals, explosive metallic synths, frantic BPM, futuristic pop.',
        other: 'Does not cleanly fit any of the primary subcultures.',
    },
};

export async function judgeAestheticMoodTagging(
    trackTitle: string,
    lyricsOrNotes?: string
): Promise<AestheticCultureTag | null> {
    if (!judgmentsAvailable("judgeAestheticMoodTagging") || !trackTitle.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                title: trackTitle.slice(0, 150),
                notes: (lyricsOrNotes || '').slice(0, 500),
            },
            questions: { aesthetic_tag: AESTHETIC_TAG_QUESTION },
        });

        const answer = result.data?.answers?.aesthetic_tag as { choice?: unknown; confidence?: unknown } | undefined;
        if (!answer || typeof answer.choice !== 'string' ||
            !Object.prototype.hasOwnProperty.call(AESTHETIC_TAG_QUESTION.criteria, answer.choice)) return null;

        const choice = answer.choice as AestheticCultureTag;
        return choice;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'aesthetic mood tagging judgment', "judgeAestheticMoodTagging");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 17: copyright & upload spam triage (consumer: Ingestion / Direct Uploads)
// ---------------------------------------------------------------------------

export const COPYRIGHT_RISK_QUESTIONS = {
    unauthorized_or_spam_hazard: {
        type: 'noul' as const,
        instructions:
            'Inspect this upload metadata, artist documentation, and track description. Does it exhibit ' +
            'hallmarks of automated bot spam, mass AI-generated slurry, or unauthorized copyrighted sample usage?',
        criteria: {
            true: 'High probability of stolen audio, unlicensed third-party loops, or automated spam-bot upload.',
            false: 'No suspicious signal apparent in the supplied metadata; rights remain unverified.',
        },
    },
    documentation_provenance: {
        type: 'score' as const,
        instructions: 'Score the completeness and authenticity of the track credits and rights ownership documentation.',
        criteria: [
            'Suspicious / Zero documentation — blank credits, disposable anonymous account',
            'Incomplete — basic track title but missing songwriter or contributor declarations',
            'Sufficient — metadata claims an artist profile and songwriting / production credits',
            'Exemplary — metadata claims split agreements, ISRC registration, and artist identity',
        ],
    },
};
