// Part 12 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import type { MaskedTextCandidate } from '@/services/image/maskedTextEdit';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import type { StemSeparationRecipe, StemSeparationRecipeInput, StemSeparationRecipeVerdict } from '@/config/typesafeJudgments/part11';

export async function judgeStemSeparationRecipe(
    input: StemSeparationRecipeInput
): Promise<StemSeparationRecipeVerdict> {
    const genre = (input.genre || '').toLowerCase();
    const hasVocals = input.hasVocals !== false; // default true

    // Deterministic fallback
    let fallbackRecipe: StemSeparationRecipe = 'FOUR_STEM_CLASSIC';
    let fallbackModel: 'htdemucs' | 'mdx_extra' | 'bs_roformer' = 'htdemucs';
    let fallbackScore = 4;
    let fallbackRationale = 'Standard 4-stem extraction (Vocals, Drums, Bass, Other) via HTDemucs.';

    if (!hasVocals) {
        fallbackRecipe = 'PASS_THROUGH';
        fallbackModel = 'htdemucs';
        fallbackScore = 5;
        fallbackRationale = 'Instrumental track detected: vocal separation unneeded; passing raw master.';
    } else if (/\b(acoustic|folk|ambient|classical|lofi|piano)\b/.test(genre)) {
        fallbackRecipe = 'TWO_STEM_VOCAL_INST';
        fallbackModel = 'bs_roformer';
        fallbackScore = 5;
        fallbackRationale = 'Acoustic / organic arrangement benefits most from clean 2-stem vocal isolation via BS-RoFormer.';
    } else if (/\b(electronic|techno|house|drill|trap|edm)\b/.test(genre)) {
        fallbackRecipe = 'FIVE_STEM_DETAILED';
        fallbackModel = 'mdx_extra';
        fallbackScore = 4;
        fallbackRationale = 'Multi-layered synthetic arrangement requires 5-stem isolation with sub-bass extraction.';
    }

    if (!judgmentsAvailable("judgeStemSeparationRecipe")) {
        return {
            recipe: fallbackRecipe,
            recommendedModel: fallbackModel,
            isolationConfidence: fallbackScore,
            rationale: fallbackRationale,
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
                genre: input.genre || 'Unknown',
                tempo: input.tempoBpm || 120,
                vocals: hasVocals,
                instruments: input.instrumentTypes || [],
            },
            questions: {
                recipe: {
                    type: 'choice' as const,
                    instructions: 'Choose the optimal audio stem separation recipe for this music track.',
                    criteria: {
                        TWO_STEM_VOCAL_INST: 'Acoustic, folk, or simple tracks needing pristine vocal vs instrumental isolation.',
                        FOUR_STEM_CLASSIC: 'Standard pop, rock, and hip-hop tracks needing Vocals, Drums, Bass, and Other.',
                        FIVE_STEM_DETAILED: 'Complex electronic, dance, or heavy production with distinct synth and percussion layers.',
                        PASS_THROUGH: 'Purely instrumental tracks where vocal separation is redundant.',
                    },
                },
                confidence: {
                    type: 'score' as const,
                    instructions: 'Score separation quality confidence across the ordered criteria levels from unreliable artifact risk (lowest level) to pristine phase alignment (highest level).',
                    criteria: [
                        'Unreliable separation with severe artifacts.',
                        'Significant separation artifacts.',
                        'Usable separation with audible defects.',
                        'Strong separation with minor defects.',
                        'Pristine phase-aligned separation.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedRecipes: readonly StemSeparationRecipe[] = [
            'TWO_STEM_VOCAL_INST', 'FOUR_STEM_CLASSIC', 'FIVE_STEM_DETAILED', 'PASS_THROUGH',
        ];
        const recipeAns = ans?.recipe;
        const confAns = ans?.confidence as { score?: unknown } | undefined;

        const resolvedRecipe = whitelistedChoice(recipeAns, allowedRecipes) ?? fallbackRecipe;
        const resolvedScore = Math.round(oneIndexedScore(confAns, fallbackScore));

        const modelMap: Record<StemSeparationRecipe, 'htdemucs' | 'mdx_extra' | 'bs_roformer'> = {
            TWO_STEM_VOCAL_INST: 'bs_roformer',
            FOUR_STEM_CLASSIC: 'htdemucs',
            FIVE_STEM_DETAILED: 'mdx_extra',
            PASS_THROUGH: 'htdemucs',
        };

        return {
            recipe: resolvedRecipe,
            recommendedModel: modelMap[resolvedRecipe] ?? fallbackModel,
            isolationConfidence: resolvedScore,
            rationale: `Recipe certified by Jev Audio Intelligence: ${resolvedRecipe}.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'stem separation recipe judgment', "judgeStemSeparationRecipe");
        return {
            recipe: fallbackRecipe,
            recommendedModel: fallbackModel,
            isolationConfidence: fallbackScore,
            rationale: fallbackRationale,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 74: Fast DAW Filename & Stem Metadata Sanitization
// ---------------------------------------------------------------------------

export type TrackVersionTag = 'Original' | 'Radio Edit' | 'Remix' | 'Instrumental' | 'Acoustic' | 'Extended' | 'Live';

export interface DawTitleSanitizationVerdict {
    cleanTitle: string;
    cleanArtist: string | null;
    versionTag: TrackVersionTag;
    isExplicit: boolean;
    confidence: number; // 1 to 5
}

export async function judgeDawTitleSanitization(
    rawFilenameOrTitle: string
): Promise<DawTitleSanitizationVerdict> {
    const raw = (rawFilenameOrTitle || '').trim();

    // Check explicit tag
    const isExplicit = /(?:^|[\s_.-])(explicit|dirty|uncensored)(?:$|[\s_.-])/i.test(raw);

    // Check version tag
    let versionTag: TrackVersionTag = 'Original';
    if (/(?:^|[\s_.-])(radio\s*edit|clean)(?:$|[\s_.-])/i.test(raw)) versionTag = 'Radio Edit';
    else if (/(?:^|[\s_.-])(remix|flip|bootleg)(?:$|[\s_.-])/i.test(raw)) versionTag = 'Remix';
    else if (/(?:^|[\s_.-])(instrumental|inst|beat)(?:$|[\s_.-])/i.test(raw)) versionTag = 'Instrumental';
    else if (/(?:^|[\s_.-])(acoustic|unplugged)(?:$|[\s_.-])/i.test(raw)) versionTag = 'Acoustic';
    else if (/(?:^|[\s_.-])(extended|club\s*mix)(?:$|[\s_.-])/i.test(raw)) versionTag = 'Extended';
    else if (/(?:^|[\s_.-])(live|concert|in\s*session)(?:$|[\s_.-])/i.test(raw)) versionTag = 'Live';

    // Deterministic fallback: tokenize by underscores, hyphens, and whitespace to cleanly remove engineering & version tags
    const ignoredTokens = new Set([
        'wav', 'mp3', 'flac', 'aiff', 'aif', 'm4a', 'ogg',
        '24bit', '16bit', '44.1k', '441k', '48k', '96k', '192k',
        'final', 'master', 'mastered', 'rough', 'demo', 'bounce', 'alt', 'edit',
        'clean', 'explicit', 'dirty', 'uncensored',
        'radio', 'remix', 'flip', 'bootleg', 'instrumental', 'inst', 'beat', 'acoustic', 'unplugged', 'extended', 'live',
    ]);

    // Check hyphenated artist - title first
    let cleanArtist: string | null = null;
    let titlePortion = raw.replace(/\.(wav|mp3|flac|aif{1,2}|m4a|ogg)$/i, '');

    if (/[ \-_]-+[ \-_]/.test(titlePortion)) {
        const parts = titlePortion.split(/[ \-_]-+[ \-_]/);
        cleanArtist = parts[0].replace(/_/g, ' ').replace(/^[-_.\s]+|[-_.\s]+$/g, '').trim();
        titlePortion = parts.slice(1).join(' - ');
    } else if (titlePortion.includes(' - ')) {
        const parts = titlePortion.split(' - ');
        cleanArtist = parts[0].replace(/_/g, ' ').replace(/^[-_.\s]+|[-_.\s]+$/g, '').trim();
        titlePortion = parts.slice(1).join(' - ');
    }

    // Filter tokens from titlePortion
    const cleanedTokens = titlePortion
        .split(/[_\s]+/)
        .filter((tok) => {
            const lower = tok.toLowerCase().replace(/^[^\w]+|[^\w]+$/g, '');
            if (!lower) return false;
            if (ignoredTokens.has(lower)) return false;
            if (/^v\d+$/i.test(lower)) return false;
            if (/^mix\d*$/i.test(lower)) return false;
            return true;
        });

    const cleanTitle = cleanedTokens.join(' ').replace(/^[-_.\s]+|[-_.\s]+$/g, '').trim() || 'Untitled Track';

    if (!judgmentsAvailable("judgeDawTitleSanitization") || !raw) {
        return {
            cleanTitle,
            cleanArtist,
            versionTag,
            isExplicit,
            confidence: 4,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { rawFilename: raw.slice(0, 300) },
            questions: {
                version: {
                    type: 'choice' as const,
                    instructions: 'Classify the release version from the DAW audio filename.',
                    criteria: {
                        Original: 'Standard master release.',
                        'Radio Edit': 'Censored clean or broadcast shortened edit.',
                        Remix: 'Remixed by another producer or VIP version.',
                        Instrumental: 'No lead vocals, karaoke, or backing track.',
                        Acoustic: 'Unplugged or acoustic instrument version.',
                        Extended: 'Long club, DJ extended, or festival mix.',
                        Live: 'Live concert or live session performance.',
                    },
                },
                explicit: {
                    type: 'noul' as const,
                    instructions: 'Is this track marked as containing explicit lyrics or dirty version?',
                },
            },
        });

        const ans = result.data?.answers;
        const versionRaw = ans?.version;
        const explicitRaw = ans?.explicit;

        const versionChoice = typeof versionRaw === 'string'
            ? versionRaw
            : (typeof (versionRaw as { choice?: unknown })?.choice === 'string'
                ? (versionRaw as { choice: string }).choice
                : undefined);

        const explicitProb = boundedJudgmentNumber(explicitRaw, 'noul', 1);
        const resolvedVersion = versionChoice === 'Original' || versionChoice === 'Radio Edit' ||
            versionChoice === 'Remix' || versionChoice === 'Instrumental' || versionChoice === 'Acoustic' ||
            versionChoice === 'Extended' || versionChoice === 'Live' ? versionChoice : versionTag;
        const resolvedExplicit = isExplicit || (explicitProb !== null && explicitProb > 0.5);

        return {
            cleanTitle,
            cleanArtist,
            versionTag: resolvedVersion,
            isExplicit: resolvedExplicit,
            confidence: 5,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'DAW title sanitization judgment', "judgeDawTitleSanitization");
        return {
            cleanTitle,
            cleanArtist,
            versionTag,
            isExplicit,
            confidence: 4,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 75: Release Catalog Collision & Remaster Disambiguation
// ---------------------------------------------------------------------------

export type CatalogCollisionDisposition = 'IDENTICAL_COLLISION' | 'INTENTIONAL_REMASTER' | 'DELUXE_EDITION' | 'NEW_CANONICAL_TRACK';

export interface CatalogCollisionVerdict {
    disposition: CatalogCollisionDisposition;
    matchedTrackId: string | null;
    collisionConfidence: number; // 1 to 5
    recommendation: string;
}

export interface CatalogCollisionInput {
    incomingTitle: string;
    incomingIsrc?: string;
    existingCatalog: Array<{ id: string; title: string; isrc?: string }>;
}

export async function judgeCatalogCollisionRisk(
    input: CatalogCollisionInput
): Promise<CatalogCollisionVerdict> {
    const incTitle = (input.incomingTitle || '').trim().toLowerCase();
    const incIsrc = (input.incomingIsrc || '').trim().toUpperCase();

    // Deterministic fallback
    let disposition: CatalogCollisionDisposition = 'NEW_CANONICAL_TRACK';
    let matchedTrackId: string | null = null;
    let confidence = 5;
    let recommendation = 'Safe to register: no conflicting title or ISRC found in catalog.';

    for (const track of input.existingCatalog) {
        const catTitle = (track.title || '').trim().toLowerCase();
        const catIsrc = (track.isrc || '').trim().toUpperCase();

        if (incIsrc && catIsrc && incIsrc === catIsrc) {
            disposition = 'IDENTICAL_COLLISION';
            matchedTrackId = track.id;
            confidence = 5;
            recommendation = `Identical ISRC (${incIsrc}) already exists in catalog track "${track.title}". Duplicate submission rejected.`;
            break;
        }

        if (incTitle === catTitle) {
            disposition = 'IDENTICAL_COLLISION';
            matchedTrackId = track.id;
            confidence = 4;
            recommendation = `Identical song title "${track.title}" already exists. Verify if this is an intentional new version.`;
            break;
        }

        if (catTitle.length > 3 && incTitle.startsWith(catTitle)) {
            const remainder = incTitle.slice(catTitle.length).toLowerCase();
            if (/\b(remaster(ed)?|202\d|anniversary)\b/.test(remainder)) {
                disposition = 'INTENTIONAL_REMASTER';
                matchedTrackId = track.id;
                confidence = 5;
                recommendation = `Recognized as an intentional remaster of catalog track "${track.title}". New ISRC required under DDEX standard.`;
                break;
            } else if (/\b(deluxe|bonus|expanded)\b/.test(remainder)) {
                disposition = 'DELUXE_EDITION';
                matchedTrackId = track.id;
                confidence = 5;
                recommendation = `Recognized as deluxe or bonus edition of catalog track "${track.title}".`;
                break;
            }
        }
    }

    if (!judgmentsAvailable("judgeCatalogCollisionRisk") || !matchedTrackId || disposition === 'NEW_CANONICAL_TRACK') {
        return {
            disposition,
            matchedTrackId,
            collisionConfidence: confidence,
            recommendation,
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
                incomingTitle: input.incomingTitle,
                incomingIsrc: input.incomingIsrc || 'None',
                matchedTitle: input.existingCatalog.find(t => t.id === matchedTrackId)?.title,
            },
            questions: {
                disposition: {
                    type: 'choice' as const,
                    instructions: 'Determine the release intent of this incoming track relative to existing catalog.',
                    criteria: {
                        IDENTICAL_COLLISION: 'Duplicate release with same recording; risk of duplicate royalty accounting.',
                        INTENTIONAL_REMASTER: 'Legitimate remastered release requiring new metadata and master identifier.',
                        DELUXE_EDITION: 'Deluxe, extended, or bonus edition of an existing track.',
                        NEW_CANONICAL_TRACK: 'Wholly distinct song with coincidence in title phrasing.',
                    },
                },
                confidence: {
                    type: 'score' as const,
                    instructions: 'Rate disambiguation confidence across the ordered criteria levels from ambiguous (lowest level) to ironclad (highest level).',
                    criteria: [
                        'Ambiguous match without reliable evidence.',
                        'Weak match with conflicting details.',
                        'Plausible match needing review.',
                        'Strong match with corroboration.',
                        'Ironclad match with decisive identifiers.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedDispositions: readonly CatalogCollisionDisposition[] = [
            'IDENTICAL_COLLISION', 'INTENTIONAL_REMASTER', 'DELUXE_EDITION', 'NEW_CANONICAL_TRACK',
        ];
        const dispRaw = ans?.disposition;
        const confRaw = ans?.confidence;

        const dispChoice = whitelistedChoice(dispRaw, allowedDispositions);

        const resolvedDisp = dispChoice ?? disposition;
        const resolvedConf = confRaw !== undefined
            ? Math.round(oneIndexedScore(confRaw, confidence))
            : confidence;

        return {
            disposition: resolvedDisp,
            matchedTrackId,
            collisionConfidence: resolvedConf,
            recommendation,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'catalog collision risk judgment', "judgeCatalogCollisionRisk");
        return {
            disposition,
            matchedTrackId,
            collisionConfidence: confidence,
            recommendation,
        };
    }
}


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
