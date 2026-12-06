// Part 13 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { boundedConfidenceValue, judgmentsAvailable, noteJudgmentFailure, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import { type AmbientCreativeEvidence, ambientJudgmentConfidence, boundedJudgmentNumber, CREATIVE_PROMPT_MODE_MIN_CONFIDENCE, creativePromptModeQuestion, type CreativePromptModeVerdict, type CreativeStudioTargetMode, deterministicCreativePromptModeFallback, GALLERY_PROMPT_FIT_MIN_CONFIDENCE, PLP_FORMAT_MIN_CONFIDENCE } from '@/config/typesafeJudgments/part12';

/**
 * TypeSafe System One (JEV) judgment to recommend the optimal Creative Department
 * studio mode based on prompt semantics. Enables ambient, friction-free mode switches.
 */
export async function judgeCreativePromptModeIntent(
    prompt: string,
    currentMode: CreativeStudioTargetMode = 'image',
): Promise<CreativePromptModeVerdict> {
    const fallback = deterministicCreativePromptModeFallback(prompt, currentMode);
    if (!judgmentsAvailable("judgeCreativePromptModeIntent") || !prompt.trim()) {
        return fallback;
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                prompt: prompt.slice(0, 500),
                currentMode,
            },
            questions: {
                target_mode: creativePromptModeQuestion(),
            },
        });

        const ans = result.data?.answers?.target_mode;
        const choice = typeof ans === 'string' ? ans : (ans as { choice?: unknown })?.choice;
        const confidence = ambientJudgmentConfidence(ans, 'choice', CREATIVE_PROMPT_MODE_MIN_CONFIDENCE);

        if (confidence !== null && (choice === 'image' || choice === 'video' || choice === 'omni')) {
            return {
                suggestedMode: choice as CreativeStudioTargetMode,
                source: 'jev',
                confidence,
                reason: `Jev resolved target mode as ${choice}.`,
            };
        }

        return fallback;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'creative prompt mode intent judgment', "judgeCreativePromptModeIntent");
        return fallback;
    }
}

// ---------------------------------------------------------------------------
// Judgment 79: Gallery Asset Brand & Aesthetic Fit Badge (judgeGalleryAssetBrandFit)
// ---------------------------------------------------------------------------
// Evaluates gallery asset prompt and aesthetic vibe alignment against the project's
// brand guidelines using Jev Score (1-5 range mapped from 0-4). Provides
// ambient brand fit badge on CreativeGallery cards.
// ---------------------------------------------------------------------------

export type GalleryBrandFitLabel = 'perfect_match' | 'strong_fit' | 'neutral' | 'drift' | 'mismatch';

export type GalleryBrandFitVerdict = {
    score: number; // 1 to 5 integer
    label: GalleryBrandFitLabel;
    reason: string;
} & AmbientCreativeEvidence;

export interface GalleryAssetBrandContext {
    promptUsed: string;
    brandVibe?: string;
    aestheticTags?: string[];
}

export function deterministicGalleryBrandFitFallback(
    context: GalleryAssetBrandContext,
): GalleryBrandFitVerdict {
    const prompt = (context.promptUsed || '').toLowerCase();
    const vibe = (context.brandVibe || '').toLowerCase();
    const tags = (context.aestheticTags || []).map(t => t.toLowerCase());

    if (!prompt.trim()) {
        return {
            score: 3,
            label: 'neutral',
            source: 'heuristic',
            confidence: null,
            reason: 'Empty prompt defaults to neutral brand alignment.',
        };
    }

    // Direct overlap check between prompt and brand vibe/tags
    const vibeWords = vibe.split(/\s+/).filter(w => w.length > 3);
    const tagMatches = tags.filter(tag => prompt.includes(tag)).length;
    const vibeMatches = vibeWords.filter(word => prompt.includes(word)).length;
    const matchCount = tagMatches + vibeMatches;

    if (matchCount >= 2) {
        return {
            score: 5,
            label: 'perfect_match',
            source: 'heuristic',
            confidence: null,
            reason: 'Prompt strongly incorporates project brand vibe and aesthetic tags.',
        };
    }

    if (matchCount === 1) {
        return {
            score: 4,
            label: 'strong_fit',
            source: 'heuristic',
            confidence: null,
            reason: 'Prompt aligns with project brand direction.',
        };
    }

    // Check for negative / conflicting aesthetics
    const conflictPatterns = [/generic stock/i, /watermark/i, /amateur/i, /blurry mess/i];
    if (conflictPatterns.some(p => p.test(prompt))) {
        return {
            score: 1,
            label: 'mismatch',
            source: 'heuristic',
            confidence: null,
            reason: 'Prompt contains quality defects or anti-brand keywords.',
        };
    }

    return {
        score: 3,
        label: 'neutral',
        source: 'heuristic',
        confidence: null,
        reason: 'Asset exhibits standard stylistic coherence.',
    };
}

export function galleryBrandFitQuestion() {
    return {
        type: 'score' as const,
        instructions:
            'Evaluate how well this creative generation prompt matches the artist project brand vibe and aesthetic guidelines. ' +
            'Score 4 for exceptional brand cohesion / flagship visual, 3 for solid thematic alignment, ' +
            '2 for acceptable but generic, 1 for slight stylistic drift, and 0 for blatant mismatch or quality defects.',
        criteria: [
            'Blatant mismatch or severe visual / aesthetic defects',
            'Slight stylistic drift, off-brand color or style elements',
            'Acceptable, standard generic aesthetic fit',
            'Solid thematic and aesthetic alignment with brand direction',
            'Exceptional brand cohesion, flagship visual representation',
        ],
    };
}

/**
 * TypeSafe System One (JEV) judgment to assess brand fit for Creative Gallery assets.
 * Renders an ambient badge (emerald for 4-5, neutral for 3, amber for 1-2).
 */
export async function judgeGalleryAssetBrandFit(
    context: GalleryAssetBrandContext,
): Promise<GalleryBrandFitVerdict> {
    const fallback = deterministicGalleryBrandFitFallback(context);
    if (!judgmentsAvailable("judgeGalleryAssetBrandFit") || !context.promptUsed?.trim()) {
        return fallback;
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                prompt: context.promptUsed.slice(0, 500),
                brandVibe: context.brandVibe?.slice(0, 200) ?? '',
                aestheticTags: context.aestheticTags?.slice(0, 10) ?? [],
            },
            questions: {
                brand_fit: galleryBrandFitQuestion(),
            },
        });

        const ans = result.data?.answers?.brand_fit;
        const confidence = ambientJudgmentConfidence(ans, 'score', GALLERY_PROMPT_FIT_MIN_CONFIDENCE);
        const rawScore = ans && typeof ans === 'object' ? (ans as { score?: unknown }).score : undefined;
        if (confidence !== null && typeof rawScore === 'number' && Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 4) {
            // Map 0-4 scale to 1-5
            const score = Math.round(rawScore) + 1;
            const labels: GalleryBrandFitLabel[] = ['mismatch', 'drift', 'neutral', 'strong_fit', 'perfect_match'];
            const label = labels[score - 1] ?? 'neutral';
            return {
                score,
                label,
                source: 'jev',
                confidence,
                reason: `Jev scored prompt-to-brand alignment at ${score}/5.`,
            };
        }

        return fallback;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'gallery asset brand fit judgment', "judgeGalleryAssetBrandFit");
        return fallback;
    }
}

// ---------------------------------------------------------------------------
// Judgment 80: PLP Campaign Variant Assistant (judgePlpVariantAdFormat)
// ---------------------------------------------------------------------------
// Evaluates a product landing page (PLP) ad variant to determine optimal format
// placement ('HIGH_CONVERTING_HERO' | 'STORY_REEL' | 'THUMBNAIL_SAFE' | 'STANDARD')
// and whether a retry/re-prompt is recommended.
// ---------------------------------------------------------------------------

export type PlpVariantFormatTag =
    | 'HIGH_CONVERTING_HERO'
    | 'STORY_REEL'
    | 'THUMBNAIL_SAFE'
    | 'STANDARD';

export interface PlpVariantAdContext {
    prompt: string;
    aspectRatio?: string;
    slotIndex: number;
    kind?: 'image' | 'video';
}

export type PlpVariantAdVerdict = {
    formatTag: PlpVariantFormatTag;
    retryRecommended: boolean;
    reason: string;
} & AmbientCreativeEvidence;

export function deterministicPlpVariantAdFallback(
    context: PlpVariantAdContext,
): PlpVariantAdVerdict {
    const prompt = (context.prompt || '').toLowerCase();
    const ratio = (context.aspectRatio || '').trim();
    const isVideo = context.kind === 'video' || context.slotIndex >= 10;

    // Prompt wording does not establish a rendered defect or justify a paid retry.

    // Video vertical slots
    if (ratio === '9:16' || isVideo) {
        return {
            formatTag: 'STORY_REEL',
            retryRecommended: false,
            source: 'heuristic',
            confidence: null,
            reason: 'Vertical / video motion format suited for Story and Reels placements.',
        };
    }

    // Landscape wide hero slots
    if (ratio === '16:9' || /cinematic|hero|widescreen|banner/i.test(prompt)) {
        return {
            formatTag: 'HIGH_CONVERTING_HERO',
            retryRecommended: false,
            source: 'heuristic',
            confidence: null,
            reason: 'Widescreen cinematic composition suited for top hero placements.',
        };
    }

    // Square 1:1 or feed thumbnail safe
    if (ratio === '1:1' || /square|icon|thumbnail|grid/i.test(prompt)) {
        return {
            formatTag: 'THUMBNAIL_SAFE',
            retryRecommended: false,
            source: 'heuristic',
            confidence: null,
            reason: 'Square or focused subject framing suited for grid and thumbnail cards.',
        };
    }

    return {
        formatTag: 'STANDARD',
        retryRecommended: false,
        source: 'heuristic',
        confidence: null,
        reason: 'Standard ad variant placement.',
    };
}

export function plpVariantAdQuestion() {
    return {
        type: 'choice' as const,
        instructions:
            'A digital music marketing team is curating a 15-variant PLP (product landing page) ad campaign. ' +
            'Classify the single best ad placement for this variant: ' +
            '"HIGH_CONVERTING_HERO" (cinematic wide hero placement, prominent flagship visuals), ' +
            '"STORY_REEL" (vertical motion video, high engagement fast hook for TikTok/Instagram Stories), ' +
            '"THUMBNAIL_SAFE" (clean square or centered focal point suitable for small icons and grids), or ' +
            '"STANDARD" (general feed banner ad, standard display unit).',
        criteria: {
            HIGH_CONVERTING_HERO: 'Wide, cinematic, high impact headline banner visual.',
            STORY_REEL: 'Vertical video format, dynamic action, TikTok / Reel story placement.',
            THUMBNAIL_SAFE: 'Centered subject, clean background, readable at small icon size.',
            STANDARD: 'General feed or standard banner variant.',
        },
    };
}

/**
 * TypeSafe System One (JEV) judgment to classify ad format suitability for PLP batch variants.
 */
export async function judgePlpVariantAdFormat(
    context: PlpVariantAdContext,
): Promise<PlpVariantAdVerdict> {
    const fallback = deterministicPlpVariantAdFallback(context);
    if (!judgmentsAvailable("judgePlpVariantAdFormat") || !context.prompt?.trim()) {
        return fallback;
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                prompt: context.prompt.slice(0, 500),
                aspectRatio: context.aspectRatio ?? '',
                slotIndex: context.slotIndex,
                kind: context.kind ?? (context.slotIndex >= 10 ? 'video' : 'image'),
            },
            questions: {
                ad_format: plpVariantAdQuestion(),
            },
        });

        const ans = result.data?.answers?.ad_format;
        const choice = typeof ans === 'string' ? ans : (ans as { choice?: unknown })?.choice;
        const confidence = ambientJudgmentConfidence(ans, 'choice', PLP_FORMAT_MIN_CONFIDENCE);

        if (confidence !== null && (
            choice === 'HIGH_CONVERTING_HERO' ||
            choice === 'STORY_REEL' ||
            choice === 'THUMBNAIL_SAFE' ||
            choice === 'STANDARD'
        )) {
            return {
                formatTag: choice as PlpVariantFormatTag,
                retryRecommended: false,
                source: 'jev',
                confidence,
                reason: `Jev classified variant format as ${choice}.`,
            };
        }

        return fallback;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'plp variant ad format judgment', "judgePlpVariantAdFormat");
        return fallback;
    }
}

// ---------------------------------------------------------------------------
// Judgment 81: Creative Journey intent assistant
// ---------------------------------------------------------------------------

export type CreativeJourneyIntent =
    | 'album_artwork'
    | 'music_video'
    | 'social_clips'
    | 'phone_recording'
    | 'band_references'
    | 'guided_campaign';

export type CreativeJourneyOption = CreativeJourneyIntent;

export interface CreativeJourneyContext {
    prompt: string;
    generationMode: 'image' | 'video';
    viewMode: string;
    ingredients: { audio: boolean; image: boolean; video: boolean };
}

export interface CreativeJourneyIntentVerdict {
    intent: CreativeJourneyIntent;
    confidence: number;
    headline: string;
    actionLabel: string;
}

export type CreativeJourneyVerdict = CreativeJourneyIntentVerdict;

const CREATIVE_JOURNEY_ACTIONS: Record<CreativeJourneyIntent, { headline: string; actionLabel: string }> = {
    album_artwork: { headline: 'Shape your release artwork', actionLabel: 'Open Image Studio' },
    music_video: { headline: 'Build a visual story around your track', actionLabel: 'Open Music Video' },
    social_clips: { headline: 'Turn this into a short social cut', actionLabel: 'Open Social Clips' },
    phone_recording: { headline: 'Bring your recording into the editor', actionLabel: 'Open Phone Recording' },
    band_references: { headline: 'Keep artist and band references together', actionLabel: 'Open Band References' },
    guided_campaign: { headline: 'Plan a release campaign at your pace', actionLabel: 'Open Guided Campaign' },
};

export function deterministicCreativeJourneyFallback(
    context: CreativeJourneyContext,
): CreativeJourneyIntentVerdict {
    const text = (context.prompt || '').toLowerCase();
    const ingredients = context.ingredients || { audio: false, image: false, video: false };
    let intent: CreativeJourneyIntent = context.generationMode === 'video' ? 'music_video' : 'album_artwork';
    if (/\b(phone|recording|concert footage|live footage|long recording|interview)\b/.test(text) || (ingredients.video && !ingredients.audio)) {
        intent = 'phone_recording';
    } else if (/\b(social|reel|shorts|tiktok|vertical clip|clip)\b/.test(text)) {
        intent = 'social_clips';
    } else if (/\b(band|lineup|artist reference|member reference|consistent face|roster)\b/.test(text)) {
        intent = 'band_references';
    } else if (/\b(campaign|release plan|promote|launch|rollout)\b/.test(text)) {
        intent = 'guided_campaign';
    } else if (/\b(music video|video|storyboard|visual story|motion|scene)\b/.test(text) || (ingredients.audio && context.generationMode === 'video')) {
        intent = 'music_video';
    } else if (/\b(artwork|album cover|cover art|headshot|portrait|poster)\b/.test(text) || ingredients.image) {
        intent = 'album_artwork';
    } else if (ingredients.audio) {
        intent = 'social_clips';
    }

    return {
        intent,
        confidence: /\b(phone|recording|concert footage|live footage|long recording|interview|social|reel|shorts|tiktok|vertical clip|clip|band|lineup|artist reference|member reference|consistent face|roster|campaign|release plan|promote|launch|rollout|music video|video|storyboard|visual story|motion|scene|artwork|album cover|cover art|headshot|portrait|poster)\b/.test(text)
            || ingredients.audio || ingredients.image || ingredients.video
            ? 0.72
            : 0.35,
        ...CREATIVE_JOURNEY_ACTIONS[intent],
    };
}

export async function judgeCreativeJourneyIntent(
    context: CreativeJourneyContext,
): Promise<CreativeJourneyIntentVerdict> {
    const fallback = deterministicCreativeJourneyFallback(context);
    const ingredients = context.ingredients || { audio: false, image: false, video: false };
    if (!judgmentsAvailable("judgeCreativeJourneyIntent") || (!context.prompt?.trim() && !ingredients.audio && !ingredients.image && !ingredients.video)) {
        return fallback;
    }

    try {
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(getFunctions(), 'typesafeJudge');
        const result = await judgeFn({
            state: {
                prompt: (context.prompt || '').slice(0, 500),
                ingredients,
                currentMode: context.generationMode,
                currentView: context.viewMode,
            },
            questions: {
                intent: {
                    type: 'choice' as const,
                    instructions: 'Choose the one creative journey that best matches the artist’s current request and available media. Recommend a useful next step; do not infer that an action has already been requested or approved.',
                    criteria: {
                        album_artwork: 'Create or refine release artwork, cover art, portraits, or promotional still images.',
                        music_video: 'Build a music video, storyboard, or visual sequence around a finished track.',
                        social_clips: 'Make short social clips, reels, shorts, or vertical cutdowns from existing music or footage.',
                        phone_recording: 'Import, review, and edit long phone recordings, live takes, interviews, or concert footage.',
                        band_references: 'Organize permitted artist and band-member visual references for consistent creative work.',
                        guided_campaign: 'Plan a guided release campaign with a track and a visual, with the artist reviewing each step.',
                    },
                },
            },
        });
        const answer = result.data?.answers?.intent;
        const validIntents = Object.keys(CREATIVE_JOURNEY_ACTIONS) as CreativeJourneyIntent[];
        const resolvedIntent = whitelistedChoice(answer, validIntents);
        if (!resolvedIntent) return fallback;
        const conf = boundedConfidenceValue(answer);
        if ((typeof answer === 'object' && answer !== null && 'confidence' in answer && conf === null) ||
            (conf !== null && conf < 0.5)) {
            return fallback;
        }
        return { intent: resolvedIntent, confidence: conf ?? fallback.confidence, ...CREATIVE_JOURNEY_ACTIONS[resolvedIntent] };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'creative journey intent judgment', "judgeCreativeJourneyIntent");
        return fallback;
    }
}

// ---------------------------------------------------------------------------
// Judgment 82: Creator Protection AI Voice/Likeness Clause & Replica Incident Triage
// (consumer: CreatorProtectionHarnessService, LegalDashboard, AnalysisTools)
// ---------------------------------------------------------------------------

export interface ContractAIClauseJudgmentVerdict {
    severity: 'low' | 'medium' | 'high';
    grantsUnrestrictedAiTraining: boolean;
    grantsUnrestrictedVoiceLikenessClone: boolean;
    containsArtistProtectiveProhibition: boolean;
    clauseRiskScore: number; // 0 to 4
    flags: string[];
    confidence: number;
}

export const CONTRACT_AI_CLAUSE_QUESTIONS = {
    grants_unrestricted_ai_training: {
        type: 'noul' as const,
        instructions:
            'Does this contract clause GRANT or PERMIT the company/licensee to train machine learning or AI models on the artist\'s voice, likeness, or recordings? ' +
            'Answer FALSE if the clause explicitly PROHIBITS or FORBIDS model training (e.g. "no AI training is permitted", "Company shall not train models").',
        criteria: {
            true: 'The contract grants or permits AI/ML model training on the artist\'s voice, likeness, or masters.',
            false: 'The contract does not grant model training rights, or explicitly prohibits/restricts AI model training.',
        },
    },
    grants_unrestricted_voice_likeness_clone: {
        type: 'noul' as const,
        instructions:
            'Does this contract clause GRANT broad, perpetual, irrevocable, or sublicensable rights to create AI voice clones, digital replicas, or synthetic performances of the artist? ' +
            'Answer FALSE if the clause PROHIBITS digital replicas/clones or requires separate signed written consent.',
        criteria: {
            true: 'The contract grants broad, perpetual, irrevocable, or sublicensable rights to synthesize or clone the artist\'s voice or likeness.',
            false: 'The contract prohibits unauthorized voice/likeness cloning or requires separate written artist approval.',
        },
    },
    contains_artist_protective_prohibition: {
        type: 'noul' as const,
        instructions:
            'Does this clause act as a PROTECTIVE artist safeguard that explicitly forbids unauthorized AI voice cloning, digital replicas, or model training without separate written consent?',
        criteria: {
            true: 'The clause is protective of the artist and prohibits unauthorized AI voice/likeness/training uses.',
            false: 'The clause is not a protective prohibition (it either grants rights or is silent on protections).',
        },
    },
    overall_clause_risk: {
        type: 'score' as const,
        instructions:
            'Rate the overall AI voice, likeness, and model-training risk of this contract text for the recording artist from 0 (protective/safe) to 4 (severe/exploitative grant).',
        criteria: [
            'Protective or benign — explicitly prohibits unauthorized AI voice/likeness/training or has no AI/persona grant.',
            'Low risk — standard limited promotional name/likeness use during the term with no AI cloning or training.',
            'Moderate risk — references voice/likeness or digital uses with ambiguous scope that should be clarified.',
            'High risk — grants AI voice clone, digital replica, or model training rights without clear revocation or compensation bounds.',
            'Critical risk — grants perpetual, irrevocable, or sublicensable AI voice clone, digital replica, or model training rights.',
        ],
    },
} as const;

/**
 * TypeSafe System One (JEV) judgment to evaluate contract clauses for AI voice,
 * likeness, digital replica, and model-training risk while respecting negation
 * semantics (e.g. "No AI voice clone or model training is permitted").
 */
const CONTRACT_AI_GRANT_MIN = 0.60;
const CONTRACT_AI_MEDIUM_RISK_MIN = 1.25;

export async function judgeContractAIClauseProtection(
    contractText: string,
): Promise<ContractAIClauseJudgmentVerdict | null> {
    if (!judgmentsAvailable("judgeContractAIClauseProtection") || !contractText.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                contractText: contractText.slice(0, 4000),
            },
            questions: CONTRACT_AI_CLAUSE_QUESTIONS,
        });

        const answers = result.data?.answers;
        const trainProb = boundedJudgmentNumber(answers?.grants_unrestricted_ai_training, 'noul', 1);
        const cloneProb = boundedJudgmentNumber(answers?.grants_unrestricted_voice_likeness_clone, 'noul', 1);
        const protectProb = boundedJudgmentNumber(answers?.contains_artist_protective_prohibition, 'noul', 1);
        const riskScore = boundedJudgmentNumber(
            answers?.overall_clause_risk,
            'score',
            CONTRACT_AI_CLAUSE_QUESTIONS.overall_clause_risk.criteria.length - 1,
        );

        if (trainProb === null || cloneProb === null || protectProb === null || riskScore === null) {
            return null;
        }

        const grantsUnrestrictedAiTraining = trainProb >= CONTRACT_AI_GRANT_MIN;
        const grantsUnrestrictedVoiceLikenessClone = cloneProb >= CONTRACT_AI_GRANT_MIN;
        const containsArtistProtectiveProhibition = protectProb >= 0.65 &&
            trainProb <= 1 - CONTRACT_AI_GRANT_MIN && cloneProb <= 1 - CONTRACT_AI_GRANT_MIN &&
            riskScore < CONTRACT_AI_MEDIUM_RISK_MIN;

        let severity: 'low' | 'medium' | 'high' = 'low';
        if (grantsUnrestrictedAiTraining || grantsUnrestrictedVoiceLikenessClone || riskScore >= 2.75) {
            severity = 'high';
        } else if (!containsArtistProtectiveProhibition && riskScore >= CONTRACT_AI_MEDIUM_RISK_MIN) {
            severity = 'medium';
        }

        const flags: string[] = [];
        if (grantsUnrestrictedAiTraining) {
            flags.push('Jev confirmed contract grants AI/ML model training rights on artist assets.');
        }
        if (grantsUnrestrictedVoiceLikenessClone) {
            flags.push('Jev confirmed contract grants broad or perpetual AI voice/likeness replica rights.');
        }
        if (containsArtistProtectiveProhibition && flags.length === 0) {
            flags.push('Protective AI voice/likeness prohibition detected (unauthorized AI training/cloning barred).');
        }

        const rawConf = typeof answers?.overall_clause_risk === 'object' && answers?.overall_clause_risk !== null
            ? (answers.overall_clause_risk as { confidence?: unknown }).confidence
            : undefined;
        const confidence = typeof rawConf === 'number' && Number.isFinite(rawConf) && rawConf >= 0 && rawConf <= 1
            ? rawConf
            : null;

        if (confidence === null) return null;

        return {
            severity,
            grantsUnrestrictedAiTraining,
            grantsUnrestrictedVoiceLikenessClone,
            containsArtistProtectiveProhibition,
            clauseRiskScore: riskScore,
            flags,
            confidence,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'contract AI clause protection judgment', "judgeContractAIClauseProtection");
        return null;
    }
}

export type CreatorIncidentTypeChoice =
    | 'copyright_infringement'
    | 'voice_clone'
    | 'likeness_image'
    | 'artist_name_brand_confusion'
    | 'impersonation_fraud'
    | 'platform_policy_violation'
    | 'take_it_down_ncii'
    | 'uncertain';

export type CreatorTakedownRouteChoice =
    | 'dmca'
    | 'platform_digital_replica'
    | 'platform_impersonation'
    | 'trademark_brand_confusion'
    | 'dsp_duplicate_fraud'
    | 'take_it_down_ftc'
    | 'attorney_escalation';

export interface CreatorIncidentClassificationVerdict {
    incidentType: CreatorIncidentTypeChoice;
    route: CreatorTakedownRouteChoice;
    confidence: number;
}

export const CREATOR_INCIDENT_CLASSIFICATION_QUESTIONS = {
    incident_type: {
        type: 'choice' as const,
        instructions:
            'Classify this artist protection incident report into the single most accurate incident category.',
        criteria: {
            take_it_down_ncii: 'Nonconsensual intimate visual depiction (NCII) or sexually explicit deepfake.',
            voice_clone: 'Unauthorized AI voice clone, soundalike vocal synthesis, or synthetic singing impersonating the artist.',
            likeness_image: 'Unauthorized visual deepfake video or AI-generated likeness/photo of the artist.',
            artist_name_brand_confusion: 'Unauthorized use of artist stage name, trademark, brand, logo, or false DSP artist page attribution.',
            impersonation_fraud: 'Fake social account, scam profile, or fraudulent impersonation pretending to be the artist.',
            copyright_infringement: 'Unauthorized upload, rip, sample, or distribution of the artist\'s copyrighted sound recording or composition.',
            platform_policy_violation: 'General platform community guidelines or terms of service violation.',
            uncertain: 'Insufficient detail to classify into a specific right or policy category.',
        } satisfies Record<CreatorIncidentTypeChoice, string>,
    },
    takedown_route: {
        type: 'choice' as const,
        instructions:
            'Select the primary operational takedown or escalation route for this creator protection incident.',
        criteria: {
            take_it_down_ftc: 'TAKE IT DOWN Act platform removal process (for qualifying NCII depictions).',
            dmca: 'Standard DMCA copyright infringement takedown notice.',
            platform_digital_replica: 'Platform AI digital replica / synthetic voice-likeness removal process.',
            platform_impersonation: 'Platform impersonation and scam account reporting flow.',
            trademark_brand_confusion: 'Trademark, brand confusion, or false endorsement notice.',
            dsp_duplicate_fraud: 'DSP (Spotify/Apple Music) artist profile mismatch or fraudulent upload report.',
            attorney_escalation: 'Escalate to entertainment/IP legal counsel for complex or contested claims.',
        } satisfies Record<CreatorTakedownRouteChoice, string>,
    },
} as const;

export async function judgeCreatorIncidentClassification(input: {
    description: string;
    suspectedUrl?: string;
    platform?: string;
    nonconsensualIntimateImagery?: boolean;
}): Promise<CreatorIncidentClassificationVerdict | null> {
    if (!judgmentsAvailable("judgeCreatorIncidentClassification") || !input.description.trim()) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                description: input.description.slice(0, 1500),
                suspectedUrl: input.suspectedUrl ?? '',
                platform: input.platform ?? '',
                nonconsensualIntimateImagery: Boolean(input.nonconsensualIntimateImagery),
            },
            questions: CREATOR_INCIDENT_CLASSIFICATION_QUESTIONS,
        });

        const typeAns = result.data?.answers?.incident_type;
        const routeAns = result.data?.answers?.takedown_route;
        const typeChoice = typeof typeAns === 'string' ? typeAns : (typeAns as { choice?: unknown } | null)?.choice;
        const routeChoice = typeof routeAns === 'string' ? routeAns : (routeAns as { choice?: unknown } | null)?.choice;

        const validTypes = Object.keys(CREATOR_INCIDENT_CLASSIFICATION_QUESTIONS.incident_type.criteria) as CreatorIncidentTypeChoice[];
        const validRoutes = Object.keys(CREATOR_INCIDENT_CLASSIFICATION_QUESTIONS.takedown_route.criteria) as CreatorTakedownRouteChoice[];

        if (
            typeof typeChoice !== 'string' ||
            !validTypes.includes(typeChoice as CreatorIncidentTypeChoice) ||
            typeof routeChoice !== 'string' ||
            !validRoutes.includes(routeChoice as CreatorTakedownRouteChoice)
        ) {
            return null;
        }

        const rawConf = typeof typeAns === 'object' && typeAns !== null
            ? (typeAns as { confidence?: unknown }).confidence
            : undefined;
        const routeConfidence = typeof routeAns === 'object' && routeAns !== null
            ? (routeAns as { confidence?: unknown }).confidence
            : undefined;
        if (typeof rawConf !== 'number' || !Number.isFinite(rawConf) || rawConf < 0 || rawConf > 1 ||
            typeof routeConfidence !== 'number' || !Number.isFinite(routeConfidence) || routeConfidence < 0 || routeConfidence > 1) return null;
        const confidence = Math.min(rawConf, routeConfidence);

        return {
            incidentType: input.nonconsensualIntimateImagery ? 'take_it_down_ncii' : (typeChoice as CreatorIncidentTypeChoice),
            route: input.nonconsensualIntimateImagery ? 'take_it_down_ftc' : (routeChoice as CreatorTakedownRouteChoice),
            confidence,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'creator incident classification judgment', "judgeCreatorIncidentClassification");
        return null;
    }
}


// Judgment 82: Boardroom Executive Mission & Swarm Seating Intent
// ---------------------------------------------------------------------------

export type BoardroomExecutiveMission =
    | 'master_audit'
    | 'split_rights'
    | 'royalty_waterfall'
    | 'ddex_catalog'
    | 'campaign_swarm'
    | 'creative_sync';

export interface BoardroomExecutiveContext {
    prompt: string;
    activeAgents: string[];
    hasReferencedAssets: boolean;
    messageCount: number;
}

export interface BoardroomExecutiveVerdict {
    mission: BoardroomExecutiveMission;
    confidence: number;
    headline: string;
    actionLabel: string;
    recommendedAgents: string[];
    suggestedPrompt: string;
}
