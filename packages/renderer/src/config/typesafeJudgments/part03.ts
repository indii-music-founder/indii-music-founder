// Part 3 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { boundedConfidenceValue, judgmentsAvailable, noteJudgmentFailure, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import { COPYRIGHT_RISK_QUESTIONS } from '@/config/typesafeJudgments/part02';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

export interface CopyrightTriageVerdict {
    isHighRisk: boolean;
    hazardProbability: number;
    provenanceScore: number;
    status: 'needs_rights_review' | 'flagged_for_review';
    reason: string;
}

export async function judgeUploadCopyrightRisk(
    artistName: string,
    trackTitle: string,
    metadataSummary: string
): Promise<CopyrightTriageVerdict | null> {
    if (!judgmentsAvailable("judgeUploadCopyrightRisk")) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                artist: artistName.slice(0, 100),
                title: trackTitle.slice(0, 150),
                metadata: metadataSummary.slice(0, 600),
            },
            questions: COPYRIGHT_RISK_QUESTIONS,
        });

        const answers = result.data?.answers;
        const hazardAns = answers?.unauthorized_or_spam_hazard;
        const provAns = answers?.documentation_provenance;

        const hazardProb = boundedJudgmentNumber(hazardAns, 'noul', 1);
        const provScore = boundedJudgmentNumber(provAns, 'score', COPYRIGHT_RISK_QUESTIONS.documentation_provenance.criteria.length - 1);

        if (hazardProb === null || provScore === null) {
            return null;
        }

        const isHighRisk = hazardProb >= 0.45 || provScore <= 1.0;
        const status = isHighRisk ? 'flagged_for_review' : 'needs_rights_review';

        const reason = isHighRisk
            ? `Upload held for review: risk probability ${Math.round(hazardProb * 100)}%, provenance score ${provScore.toFixed(1)}/3.`
            : 'No elevated risk found in the supplied metadata; rights and provenance still require review.';

        return {
            isHighRisk,
            hazardProbability: hazardProb,
            provenanceScore: provScore,
            status,
            reason,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'copyright upload risk judgment', "judgeUploadCopyrightRisk");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 18: dynamic layout & component assembler (consumer: DynamicModuleContainer)
// ---------------------------------------------------------------------------

export type DynamicComponentKey =
    | 'StemInspector'
    | 'RoyaltySplitTable'
    | 'CampaignMonitor'
    | 'ReleaseTimeline';

export interface LayoutContextData {
    activeReleaseType?: 'single' | 'ep' | 'album';
    hasPendingSplits: boolean;
    unmatchedRoyaltiesCount: number;
    activeAdCampaigns: number;
}

export interface DynamicLayoutResult {
    orderedModules: DynamicComponentKey[];
    layoutVariant: 'compact' | 'expanded';
}

export const DYNAMIC_LAYOUT_QUESTION = {
    type: 'choice' as const,
    instructions:
        'Based on the artist project context (pending splits, unmatched royalties, active ad campaigns, and release type), ' +
        'choose the primary focus module that must be pinned to the top of the dashboard.',
    criteria: {
        RoyaltySplitTable: 'Unresolved splits or unmatched royalties need immediate legal and financial reconciliation.',
        CampaignMonitor: 'Active ad campaigns are running and require real-time spend / conversion monitoring.',
        ReleaseTimeline: 'Multi-track EP or Album production requires release milestone tracking.',
        StemInspector: 'Audio stems and mix assets are being prepared for pre-flight quality check.',
    },
};

export const DYNAMIC_LAYOUT_VARIANT_QUESTION = {
    type: 'choice' as const,
    instructions:
        'Determine whether this artist dashboard state should render in "compact" or "expanded" layout mode.',
    criteria: {
        compact: 'Single release, low complexity, or minimal open administrative tasks.',
        expanded: 'Complex album release, active advertising campaigns, or high volume of pending splits.',
    },
};

export async function judgeDynamicDashboardLayout(
    context: LayoutContextData,
    availableModules: DynamicComponentKey[]
): Promise<DynamicLayoutResult | null> {
    if (!judgmentsAvailable("judgeDynamicDashboardLayout") || availableModules.length === 0) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { context, availableModules },
            questions: {
                primary_module: DYNAMIC_LAYOUT_QUESTION,
                layout_variant: DYNAMIC_LAYOUT_VARIANT_QUESTION,
            },
        });

        const primAns = result.data?.answers?.primary_module as { choice?: unknown } | undefined;
        const varAns = result.data?.answers?.layout_variant as { choice?: unknown } | undefined;

        if (typeof primAns?.choice !== 'string' ||
            !availableModules.includes(primAns.choice as DynamicComponentKey) ||
            (varAns?.choice !== 'compact' && varAns?.choice !== 'expanded')) return null;

        const primary = (context.hasPendingSplits || context.unmatchedRoyaltiesCount > 0) &&
            availableModules.includes('RoyaltySplitTable')
            ? 'RoyaltySplitTable'
            : primAns.choice as DynamicComponentKey;
        const variant = context.hasPendingSplits ? 'expanded' : varAns.choice;

        // Order modules placing primary first, then preserving remaining available modules
        const ordered = [primary, ...availableModules.filter((m) => m !== primary)];

        return {
            orderedModules: ordered,
            layoutVariant: variant,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'dynamic dashboard layout judgment', "judgeDynamicDashboardLayout");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 19: semantic catalog & metadata filtering (consumer: SemanticCatalogFilterService)
// ---------------------------------------------------------------------------

export interface TrackSearchItem {
    id: string;
    title: string;
    genre: string;
    moodTags: string[];
    bpm?: number;
}

export async function judgeSemanticCatalogFilter(
    query: string,
    items: TrackSearchItem[]
): Promise<string[] | null> {
    if (!judgmentsAvailable("judgeSemanticCatalogFilter") || !query.trim() || items.length === 0) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        // Evaluate up to 20 candidate items per batch
        const batch = items.slice(0, 20);
        const questions: Record<string, unknown> = {};

        for (const item of batch) {
            questions[`match_${item.id}`] = {
                type: 'noul',
                instructions:
                    `Does the music track "${item.title}" (genre: ${item.genre}, mood: ${item.moodTags.join(', ')}) ` +
                    `semantically match the user conceptual search query: "${query}"?`,
                criteria: {
                    true: 'The track conceptually matches the requested mood, style, or musical query.',
                    false: 'Unrelated track.',
                },
            };
        }

        const result = await judgeFn({
            state: { query: query.slice(0, 300) },
            questions,
        });

        const answers = result.data?.answers;
        if (!answers) return null;

        const matchedIds: string[] = [];
        for (const item of batch) {
            const probability = boundedJudgmentNumber(answers[`match_${item.id}`], 'noul', 1);
            if (probability === null) return null;
            if (probability > 0.5) {
                matchedIds.push(item.id);
            }
        }

        return matchedIds;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'semantic catalog filter judgment', "judgeSemanticCatalogFilter");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 20: instant palette & visual token extraction (no consumer in the app: DynamicThemeService, never imported, was removed in ISSUE-1794)
// ---------------------------------------------------------------------------

export interface ThemeTokens {
    surfaceHex: string;
    accentHex: string;
    textHex: string;
    waveformGradient: [string, string];
}

export interface ThemeDerivationMetadata {
    title: string;
    genre: string;
    subgenre?: string;
    moodDescriptors: string[];
}

export const THEME_PALETTES: Record<string, ThemeTokens> = {
    'amber-vinyl': {
        surfaceHex: '#1c1611',
        accentHex: '#d97706',
        textHex: '#fef3c7',
        waveformGradient: ['#b45309', '#f59e0b'],
    },
    'editorial-cobalt': {
        surfaceHex: '#101827',
        accentHex: '#6d8ce8',
        textHex: '#e8ecf8',
        waveformGradient: ['#355d9b', '#8f9ac0'],
    },
    'midnight-lofi': {
        surfaceHex: '#121118',
        accentHex: '#8b5cf6',
        textHex: '#ede9fe',
        waveformGradient: ['#6d28d9', '#c084fc'],
    },
    'acid-house': {
        surfaceHex: '#0f140d',
        accentHex: '#84cc16',
        textHex: '#ecfccb',
        waveformGradient: ['#65a30d', '#eab308'],
    },
    'grunge-charcoal': {
        surfaceHex: '#171717',
        accentHex: '#ef4444',
        textHex: '#fee2e2',
        waveformGradient: ['#b91c1c', '#737373'],
    },
    'dream-pastel': {
        surfaceHex: '#1a1016',
        accentHex: '#ec4899',
        textHex: '#fce7f3',
        waveformGradient: ['#db2777', '#38bdf8'],
    },
    'detroit-industrial': {
        surfaceHex: '#18181b',
        accentHex: '#f97316',
        textHex: '#ffedd5',
        waveformGradient: ['#ea580c', '#52525b'],
    },
};

export const THEME_PALETTE_QUESTION = {
    type: 'choice' as const,
    instructions:
        'Select the ONE aesthetic color palette that best embodies the musical mood and genre of this track.',
    criteria: {
        'amber-vinyl': 'Warm analog vinyl, acoustic soul, organic instruments, retro warmth.',
        'editorial-cobalt': 'Cool blue editorial color, clean contrast, energetic electronic rhythm.',
        'midnight-lofi': 'Chill lo-fi study beats, jazzy piano, mellow late night vibes.',
        'acid-house': 'High-energy electronic, acid basslines, 90s warehouse rave.',
        'grunge-charcoal': 'Raw garage rock, punk, industrial metal, moody dark grit.',
        'dream-pastel': 'Ethereal dream pop, shoegaze, bright hyperpop, playful melody.',
        'detroit-industrial': 'Raw Detroit techno, energetic urban grit, punchy contrast.',
    },
};

export async function judgeAestheticThemeDerivation(
    metadata: ThemeDerivationMetadata
): Promise<ThemeTokens | null> {
    if (!judgmentsAvailable("judgeAestheticThemeDerivation")) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { metadata },
            questions: { palette: THEME_PALETTE_QUESTION },
        });

        const ans = result.data?.answers?.palette as { choice?: unknown } | undefined;
        if (!ans || typeof ans.choice !== 'string') return null;

        const choice = ans.choice;
        return Object.hasOwn(THEME_PALETTE_QUESTION.criteria, choice)
            ? THEME_PALETTES[choice] ?? null
            : null;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'theme derivation judgment', "judgeAestheticThemeDerivation");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 21: async pipeline decision router & triage (consumer: SubmissionTriageService)
// ---------------------------------------------------------------------------

export type TriageDecision = 'AUTO_APPROVE' | 'FLAG_FOR_AUDIT' | 'REJECT_SILENT';

export interface SubmissionPayload {
    submissionId: string;
    metadataCompleteness: number; // 0.0 - 1.0
    audioFormat: string;
    sampleRate: number;
    contactProvided: boolean;
    notes: string;
}

export const TRIAGE_DECISION_QUESTION = {
    type: 'choice' as const,
    instructions:
        'Evaluate this release submission payload for automated distribution ingest. ' +
        'Choose whether to AUTO_APPROVE, FLAG_FOR_AUDIT, or REJECT_SILENT.',
    criteria: {
        AUTO_APPROVE: 'Audio spec meets broadcast requirements (>=44.1kHz WAV/FLAC), metadata is comprehensive, contact is verified.',
        FLAG_FOR_AUDIT: 'Promising submission but requires human check on split documentation or audio master quality.',
        REJECT_SILENT: 'Low-quality spam, missing audio format, corrupt metadata, or disposable uncontactable source.',
    },
};

export async function judgeSubmissionTriage(
    payload: SubmissionPayload
): Promise<TriageDecision | null> {
    if (!judgmentsAvailable("judgeSubmissionTriage")) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { payload },
            questions: { triage: TRIAGE_DECISION_QUESTION },
        });

        const ans = result.data?.answers?.triage as { choice?: unknown } | undefined;
        if (!ans || typeof ans.choice !== 'string') return null;

        const valid: TriageDecision[] = ['AUTO_APPROVE', 'FLAG_FOR_AUDIT', 'REJECT_SILENT'];
        const choice = ans.choice as TriageDecision;
        return valid.includes(choice) ? choice : null;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'submission triage judgment', "judgeSubmissionTriage");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 22: creative candidate preselect / top pick (consumer: CandidateReview)
// ---------------------------------------------------------------------------

export interface CandidateItem {
    id: string;
    prompt: string;
    url?: string;
}

export interface CandidatePreselectResult {
    selectedIndex: number;
    confidence: number;
    recommendedId: string;
}

export const CANDIDATE_PRESELECT_QUESTION = {
    type: 'choice' as const,
    instructions:
        'A creator generated multiple visual image variations for a music brief. ' +
        'Select the ONE candidate (candidate_0, candidate_1, candidate_2, or candidate_3) that ' +
        'best achieves the artist intent, prompt alignment, and composition quality.',
    criteria: {
        candidate_0: 'Candidate 0 is the strongest aesthetic and prompt match.',
        candidate_1: 'Candidate 1 is the strongest aesthetic and prompt match.',
        candidate_2: 'Candidate 2 is the strongest aesthetic and prompt match.',
        candidate_3: 'Candidate 3 is the strongest aesthetic and prompt match.',
    },
};

export async function judgeCandidatePreselect(
    prompt: string,
    candidates: CandidateItem[]
): Promise<CandidatePreselectResult | null> {
    if (!judgmentsAvailable("judgeCandidatePreselect") || !candidates || candidates.length === 0) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const candidateSummaries = candidates.slice(0, 4).map((c, i) => ({
            index: i,
            id: c.id,
            prompt: c.prompt,
        }));

        const result = await judgeFn({
            state: { prompt, candidates: candidateSummaries },
            questions: { bestCandidate: CANDIDATE_PRESELECT_QUESTION },
        });

        const ans = result.data?.answers?.bestCandidate as { choice?: unknown; confidence?: unknown } | undefined;
        if (!ans || typeof ans.choice !== 'string') return null;

        const match = ans.choice.match(/^candidate_(\d+)$/);
        if (!match) return null;
        const idx = parseInt(match[1], 10);
        if (idx < 0 || idx >= candidateSummaries.length) return null;
        const confidence = boundedConfidenceValue(ans);
        if (confidence === null || confidence < 0.5) return null;

        return {
            selectedIndex: idx,
            confidence,
            recommendedId: candidates[idx].id,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'candidate preselect judgment', "judgeCandidatePreselect");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 23: video director reshoot requirement (consumer: VideoDirector)
// ---------------------------------------------------------------------------

export interface VideoReshootInput {
    prompt: string;
    critique: string;
    score1to10?: number;
}

export interface VideoReshootDecision {
    shouldReshoot: boolean;
    aestheticScore: number; // 0..3
    primaryDefect: 'NONE' | 'BLURRY_OR_LOW_RES' | 'SUBJECT_MISMATCH' | 'LIGHTING_DEFECT' | 'GLITCH_ARTIFACT';
}

export const VIDEO_RESHOOT_NOUL_QUESTION = {
    type: 'noul' as const,
    instructions:
        'Does this video critique describe a critical rendering failure or total thematic mismatch that strictly requires an expensive Veo 3.1 video reshoot? ' +
        'Answer 1.0 (True) ONLY if the video is unusable/broken; answer 0.0 (False) if it is acceptable or needs minor prompt tuning.',
};

export const VIDEO_AESTHETIC_SCORE_QUESTION = {
    type: 'score' as const,
    instructions:
        'Score the visual and cinematic quality of this clip based on the director critique. ' +
        '0 = unusable/glitched, 1 = low quality/flawed, 2 = solid/acceptable, 3 = broadcast/cinematic masterpiece.',
    criteria: ['Unusable or glitched.', 'Low quality with visible flaws.', 'Solid and acceptable.', 'Broadcast-quality cinematic work.'],
};

export const VIDEO_DEFECT_CHOICE_QUESTION = {
    type: 'choice' as const,
    instructions: 'Identify the primary visual defect reported in this critique.',
    criteria: {
        NONE: 'No major defect; clip is usable.',
        BLURRY_OR_LOW_RES: 'Severe blurriness, lack of focus, low resolution.',
        SUBJECT_MISMATCH: 'Subject does not match the prompt description at all.',
        LIGHTING_DEFECT: 'Completely blown out or pitch black unintelligible lighting.',
        GLITCH_ARTIFACT: 'Severe AI morphing, warped anatomy, unnatural tearing artifacts.',
    },
};

export async function judgeVideoReshootRequirement(
    input: VideoReshootInput
): Promise<VideoReshootDecision | null> {
    if (!judgmentsAvailable("judgeVideoReshootRequirement")) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { input },
            questions: {
                reshootNeeded: VIDEO_RESHOOT_NOUL_QUESTION,
                aestheticQuality: VIDEO_AESTHETIC_SCORE_QUESTION,
                defect: VIDEO_DEFECT_CHOICE_QUESTION,
            },
        });

        const ans = result.data?.answers;
        const choice = ans?.defect as { choice?: unknown } | undefined;

        const reshootProb = boundedJudgmentNumber(ans?.reshootNeeded, 'noul', 1);
        const aestheticScore = boundedJudgmentNumber(ans?.aestheticQuality, 'score', VIDEO_AESTHETIC_SCORE_QUESTION.criteria.length - 1);
        if (reshootProb === null || aestheticScore === null ||
            typeof choice?.choice !== 'string' ||
            !Object.hasOwn(VIDEO_DEFECT_CHOICE_QUESTION.criteria, choice.choice)) return null;
        const defect = choice.choice as VideoReshootDecision['primaryDefect'];

        // Reshoot strictly if reshoot probability >= 0.75 AND aesthetic quality < 1.5
        const shouldReshoot = reshootProb >= 0.75 && aestheticScore < 1.5;

        return {
            shouldReshoot,
            aestheticScore,
            primaryDefect: defect,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'video reshoot judgment', "judgeVideoReshootRequirement");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 24: module crash triage & self-healing (consumer: ModuleErrorBoundary)
// ---------------------------------------------------------------------------

export interface CrashTriageInput {
    moduleName: string;
    errorMessage: string;
    componentStack?: string;
}

export type CrashRootCause =
    | 'NETWORK_OFFLINE'
    | 'CHUNK_STALE'
    | 'STATE_CORRUPTION'
    | 'AUTH_EXPIRED'
    | 'UNKNOWN';

export type CrashRecommendedAction =
    | 'RELOAD_MODULE'
    | 'REFRESH_PAGE'
    | 'REAUTHENTICATE'
    | 'RESET_LOCAL_CACHE'
    | 'CONTACT_SUPPORT';

export interface CrashTriageResult {
    rootCause: CrashRootCause;
    isRetryable: boolean;
    recommendedAction: CrashRecommendedAction;
    userGuidance: string;
}

export const CRASH_ROOT_CAUSE_QUESTION = {
    type: 'choice' as const,
    instructions: 'Classify the technical root cause of this application crash into one category.',
    criteria: {
        NETWORK_OFFLINE: 'Failed network requests, fetch failures, DNS or offline connectivity dropouts.',
        CHUNK_STALE: 'Vite dynamic import failures, missing JS chunks after a deployment, module script load failures.',
        STATE_CORRUPTION: 'Undefined property access on null state, schema mismatch, corrupt localStorage/Zustand slice.',
        AUTH_EXPIRED: 'Token expired, 401 unauthorized, permission denied, session invalidation.',
        UNKNOWN: 'Unclassified JavaScript error or unexpected condition.',
    },
};

export const CRASH_RETRYABLE_QUESTION = {
    type: 'noul' as const,
    instructions:
        'Is this error transient and likely to resolve upon immediate retry without data loss? ' +
        'Answer 1.0 (True) for network blips and chunk reloads; answer 0.0 (False) for fatal code syntax errors.',
};

export const CRASH_ACTION_QUESTION = {
    type: 'choice' as const,
    instructions: 'Choose the best, least disruptive recovery action for the user.',
    criteria: {
        RELOAD_MODULE: 'Reset the module boundary state and re-render.',
        REFRESH_PAGE: 'Full browser reload to fetch fresh bundles and assets.',
        REAUTHENTICATE: 'Prompt the artist to sign in again.',
        RESET_LOCAL_CACHE: 'Clear ephemeral session storage or cache.',
        CONTACT_SUPPORT: 'Unhandled bug requiring engineering review.',
    },
};

export async function judgeCrashTriage(
    input: CrashTriageInput
): Promise<CrashTriageResult | null> {
    if (!judgmentsAvailable("judgeCrashTriage")) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { input },
            questions: {
                cause: CRASH_ROOT_CAUSE_QUESTION,
                retryable: CRASH_RETRYABLE_QUESTION,
                action: CRASH_ACTION_QUESTION,
            },
        });

        const ans = result.data?.answers;
        const causeAns = ans?.cause as { choice?: unknown } | undefined;
        const retryAns = ans?.retryable as { noul?: unknown } | undefined;
        const actionAns = ans?.action as { choice?: unknown } | undefined;

        const allowedRootCauses: readonly CrashRootCause[] = [
            'NETWORK_OFFLINE', 'CHUNK_STALE', 'STATE_CORRUPTION', 'AUTH_EXPIRED', 'UNKNOWN',
        ];
        const allowedActions: readonly CrashRecommendedAction[] = [
            'RELOAD_MODULE', 'REFRESH_PAGE', 'REAUTHENTICATE', 'RESET_LOCAL_CACHE', 'CONTACT_SUPPORT',
        ];
        const rootCause = whitelistedChoice(causeAns, allowedRootCauses) ?? 'UNKNOWN';
        const retryProbability = boundedJudgmentNumber(retryAns, 'noul', 1);
        const recommendedAction = whitelistedChoice(actionAns, allowedActions);
        if (retryProbability === null || retryProbability === 0.5 || !recommendedAction) return null;
        const isRetryable = retryProbability > 0.5;

        const GUIDANCE_MAP: Record<CrashRootCause, string> = {
            NETWORK_OFFLINE: 'A network connection drop interrupted this action. Check your internet connection and try again.',
            CHUNK_STALE: 'indii was updated with new features in the background. A quick page refresh will reload the newest code.',
            STATE_CORRUPTION: 'Temporary workspace data caused an unexpected state. Reopening this section should restore default settings.',
            AUTH_EXPIRED: 'Your session has expired. Please sign in again to continue working safely.',
            UNKNOWN: 'An unexpected issue occurred. Check the previous action’s outcome before trying again.',
        };

        return {
            rootCause,
            isRetryable,
            recommendedAction,
            userGuidance: GUIDANCE_MAP[rootCause] || GUIDANCE_MAP.UNKNOWN,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'crash triage judgment', "judgeCrashTriage");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 25: collaborative split sheet verification (consumer: SplitSheetEscrow)
// ---------------------------------------------------------------------------

export interface SplitSheetCollaboratorInput {
    name: string;
    role: string;
    splitPct: number;
}

export interface SplitSheetVerificationResult {
    rightsScope: 'MASTER_AND_PUBLISHING' | 'MASTER_ONLY' | 'PUBLISHING_ONLY' | 'AMBIGUOUS';
    needsProducerAgreement: boolean;
    splitRiskLevel: number; // 0..3 (0=safe, 3=critical)
    advisories: string[];
}

export const SPLIT_RIGHTS_SCOPE_QUESTION = {
    type: 'choice' as const,
    instructions: 'Determine the intellectual property rights scope represented by these collaborators and roles.',
    criteria: {
        MASTER_AND_PUBLISHING: 'Both master recording artists/engineers and songwriting/composition credits are present.',
        MASTER_ONLY: 'Strictly sound recording artists, featured vocalists, or mixing engineers.',
        PUBLISHING_ONLY: 'Strictly lyricists, composers, and topliners.',
        AMBIGUOUS: 'Roles are generic (e.g. "Collaborator") and rights ownership is unclear.',
    },
};

export const SPLIT_PRODUCER_AGREEMENT_QUESTION = {
    type: 'noul' as const,
    instructions:
        'Does this split distribution include a producer or beatmaker with a share of at least 15% that should be flagged for producer agreement review? ' +
        'Use the supplied roles and shares. This review flag does not establish legal obligations or transfer rights.',
};

export const SPLIT_RISK_SCORE_QUESTION = {
    type: 'score' as const,
    instructions:
        'Score the legal and financial dispute risk of this split sheet. ' +
        '0 = crystal clear industry-standard splits, 1 = minor ambiguity, 2 = missing roles or unverified shares, 3 = severe dispute hazard.',
    criteria: ['Clear industry-standard splits.', 'Minor ambiguity.', 'Missing roles or unverified shares.', 'Severe dispute hazard.'],
};

export async function judgeSplitSheetVerification(
    collaborators: SplitSheetCollaboratorInput[],
    trackTitle?: string
): Promise<SplitSheetVerificationResult | null> {
    if (!judgmentsAvailable("judgeSplitSheetVerification") || !collaborators || collaborators.length === 0) return null;

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { collaborators, trackTitle: trackTitle || 'Untitled' },
            questions: {
                scope: SPLIT_RIGHTS_SCOPE_QUESTION,
                producerReq: SPLIT_PRODUCER_AGREEMENT_QUESTION,
                risk: SPLIT_RISK_SCORE_QUESTION,
            },
        });

        const ans = result.data?.answers;
        const scopeAns = ans?.scope as { choice?: unknown } | undefined;
        const prodAns = ans?.producerReq as { noul?: unknown } | undefined;
        const riskAns = ans?.risk as { score?: unknown } | undefined;

        const scope = scopeAns?.choice;
        const producerProbability = prodAns?.noul;
        const riskScore = riskAns?.score;
        if (
            scope !== 'MASTER_AND_PUBLISHING' && scope !== 'MASTER_ONLY' &&
            scope !== 'PUBLISHING_ONLY' && scope !== 'AMBIGUOUS'
        ) return null;
        if (
            typeof producerProbability !== 'number' || !Number.isFinite(producerProbability) ||
            producerProbability < 0 || producerProbability > 1
        ) return null;
        if (
            typeof riskScore !== 'number' || !Number.isFinite(riskScore) ||
            riskScore < 0 || riskScore > 3
        ) return null;

        const rightsScope = scope;
        if (producerProbability === 0.5) return null;
        const needsProducerAgreement = producerProbability > 0.5;
        const splitRiskLevel = riskScore;

        const advisories: string[] = [];
        if (needsProducerAgreement) {
            advisories.push('Review a producer agreement with the collaborators and confirm the intended rights and revenue shares.');
        }
        if (rightsScope === 'AMBIGUOUS') {
            advisories.push('Collaborator roles are unassigned. Clarify Master vs Publishing splits before releasing funds.');
        }

        return {
            rightsScope,
            needsProducerAgreement,
            splitRiskLevel,
            advisories,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'split sheet verification judgment', "judgeSplitSheetVerification");
        return null;
    }
}

// ---------------------------------------------------------------------------
// Judgment 26: real-time ad campaign bid/budget adjustment (Domain 1)
// ---------------------------------------------------------------------------

export interface CampaignMetricSnapshot {
    campaignId: string;
    spendToDateCents: number;
    roas: number;
    ctr: number;
    frequency: number;
    targetGenreAudience: string;
}

export type ExecutionAction = 'SCALE_UP' | 'SCALE_DOWN' | 'PAUSE' | 'HOLD';

export interface CampaignDecisionContract {
    action: ExecutionAction;
    /** Jev Choice confidence; absent for deterministic heuristic decisions. */
    confidenceScore: number | null;
    /** Normalized Jev-rated evidence strength; not Choice confidence or a statistical test. */
    evidenceScore: number | null;
    decisionSource: 'jev' | 'heuristic';
    auditReason: string;
}
