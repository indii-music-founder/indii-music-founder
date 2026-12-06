// Part 8 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import type { RightsStreamType, SplitAgreementInput, SplitClearanceVerdict } from '@/config/typesafeJudgments/part07';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

/**
 * TypeSafe System One (Jev) split sheet rights auditor:
 * Validates collaboration agreements, enforces master vs publishing separation,
 * and ensures producer work-for-hire contracts are in place before release.
 */
export async function judgeSplitSheetRightsClearance(
    input: SplitAgreementInput
): Promise<SplitClearanceVerdict> {
    let fallbackStream: RightsStreamType = 'BOTH_EQUAL_SYNCED';
    let fallbackRequiresProducerAgreement = false;
    let fallbackScore = 4;

    if (input.role === 'SONGWRITER' || input.role === 'TOPLINER') {
        fallbackStream = 'COMPOSITION_PUBLISHING_ONLY';
        fallbackScore = 4;
    } else if (input.role === 'MIX_ENGINEER') {
        fallbackStream = 'MASTER_SOUND_RECORDING_ONLY';
        fallbackScore = 4;
    } else if (input.role === 'PRODUCER') {
        if (!input.hasWrittenProducerAgreement) {
            fallbackStream = 'AMBIGUOUS_HIGH_DISPUTE_RISK';
            fallbackRequiresProducerAgreement = true;
            fallbackScore = 2;
        } else {
            fallbackStream = 'BOTH_EQUAL_SYNCED';
            fallbackRequiresProducerAgreement = false;
            fallbackScore = 5;
        }
    } else if (input.role === 'FEATURED_ARTIST') {
        fallbackStream = 'MASTER_SOUND_RECORDING_ONLY';
        fallbackScore = 4;
    }

    if (!judgmentsAvailable("judgeSplitSheetRightsClearance")) {
        return {
            rightsStream: fallbackStream,
            requiresProducerAgreementBeforeRelease: fallbackRequiresProducerAgreement,
            disputeResistanceScore: fallbackScore,
            legalAdvisoryBlurb: fallbackRequiresProducerAgreement
                ? `CRITICAL LEGAL RISK: ${input.collaboratorName} is listed as PRODUCER without a signed Producer Agreement or Work-for-Hire release.`
                : `Deterministic rights clearance: ${input.collaboratorName} assigned to ${fallbackStream} (${input.claimedPercentage}%).`,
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
                collaborator: input.collaboratorName,
                role: input.role,
                share: input.claimedPercentage,
                hasWrittenAgreement: input.hasWrittenProducerAgreement,
                notes: input.notes || 'None provided',
            },
            questions: {
                rights_stream: {
                    type: 'choice' as const,
                    instructions:
                        'Classify the legal intellectual property rights stream applicable to this collaborator share: ' +
                        'MASTER_SOUND_RECORDING_ONLY, COMPOSITION_PUBLISHING_ONLY, BOTH_EQUAL_SYNCED, or AMBIGUOUS_HIGH_DISPUTE_RISK.',
                    criteria: {
                        MASTER_SOUND_RECORDING_ONLY: 'Applies exclusively to digital master streaming payouts, sound recording sync, and distributor revenue.',
                        COMPOSITION_PUBLISHING_ONLY: 'Applies exclusively to underlying songwriting, PRO performance royalties (ASCAP/BMI), and mechanicals (MLC).',
                        BOTH_EQUAL_SYNCED: 'Explicit equal share across both sound recording master and composition publishing.',
                        AMBIGUOUS_HIGH_DISPUTE_RISK: 'Vague or conflicting terms that risk legal disputes over ownership or publishing claims.',
                    },
                },
                needs_contract: {
                    type: 'noul' as const,
                    instructions: 'Is a formal signed Producer Agreement or Work-for-Hire copyright assignment contract required before this song can be safely released?',
                },
                dispute_score: {
                    type: 'score' as const,
                    instructions: 'Rate the dispute resistance and legal clarity of this split arrangement across the ordered criteria levels from severe dispute trap (lowest level) to airtight legal clarity (highest level).',
                    criteria: [
                        'Severe dispute trap; missing critical release agreements or ambiguous ownership.',
                        'High risk of publishing claim conflicts or royalty clawbacks.',
                        'Standard informal split sheet with baseline risk.',
                        'Clear role delineation with documented agreed shares.',
                        'Airtight documentation with signed work-for-hire releases and verified PRO credentials.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedStreams: readonly RightsStreamType[] = [
            'MASTER_SOUND_RECORDING_ONLY',
            'COMPOSITION_PUBLISHING_ONLY',
            'BOTH_EQUAL_SYNCED',
            'AMBIGUOUS_HIGH_DISPUTE_RISK',
        ];
        const conAns = ans?.needs_contract as { noul?: unknown } | number | undefined;
        const disAns = ans?.dispute_score as { score?: unknown } | number | undefined;

        const resolvedStream = whitelistedChoice(ans?.rights_stream, allowedStreams) ?? fallbackStream;
        const needsContractProb = boundedJudgmentNumber(conAns, 'noul', 1);
        const requiresAgreement = fallbackRequiresProducerAgreement ||
            (needsContractProb !== null && needsContractProb > 0.5);
        const resolvedDispute = oneIndexedScore(disAns, fallbackScore);

        return {
            rightsStream: resolvedStream,
            requiresProducerAgreementBeforeRelease: requiresAgreement,
            disputeResistanceScore: Math.max(1, Math.min(5, Math.round(resolvedDispute) || fallbackScore)),
            legalAdvisoryBlurb: requiresAgreement
                ? `Legal advisory: Producer agreement required for ${input.collaboratorName} prior to DSP delivery (dispute score: ${resolvedDispute}/5).`
                : `Review the proposed ${resolvedStream} split of ${input.claimedPercentage}% for ${input.collaboratorName}.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'split sheet rights clearance judgment', "judgeSplitSheetRightsClearance");
        return {
            rightsStream: fallbackStream,
            requiresProducerAgreementBeforeRelease: fallbackRequiresProducerAgreement,
            disputeResistanceScore: fallbackScore,
            legalAdvisoryBlurb: `Fallback legal guidance for ${input.collaboratorName}: ${fallbackStream}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 51: Universal Module Error Diagnosis & Self-Healing (consumer: ModuleErrorBoundary)
// ---------------------------------------------------------------------------

export type SelfHealingAction =
    | 'RETRY_NETWORK'
    | 'RELOAD_MODULE_CACHE'
    | 'REGENERATE_ASSET'
    | 'SWITCH_AUDIO_OUTPUT'
    | 'SAFE_FALLBACK_RENDER'
    | 'CONTACT_SUPPORT';

export interface AppErrorDiagnosticInput {
    moduleName: string;
    errorMessage: string;
    errorStackSnippet?: string;
    isOffline: boolean;
}

export interface ErrorRemediationVerdict {
    remedyAction: SelfHealingAction;
    isTransient: boolean;
    severityScore: number; // 1 to 5
    artistFriendlyExplanation: string;
    actionButtonText: string;
}

/**
 * TypeSafe System One (Jev) universal error diagnosis and self-healing action router:
 * Translates raw JavaScript exceptions and audio pipeline crashes into plain-English artist explanations
 * and actionable 1-click self-healing remediation buttons.
 */
export async function judgeUniversalErrorRemediation(
    input: AppErrorDiagnosticInput
): Promise<ErrorRemediationVerdict> {
    const err = input.errorMessage.toLowerCase();
    const stack = (input.errorStackSnippet || '').toLowerCase();

    let fallbackAction: SelfHealingAction = 'SAFE_FALLBACK_RENDER';
    let fallbackTransient = true;
    let fallbackSeverity = 3;
    let fallbackExpl = 'An unexpected studio glitch occurred. We can reset the workspace safely without losing your work.';
    let fallbackBtn = 'Reset Workspace';

    if (input.isOffline || err.includes('network') || err.includes('fetch') || err.includes('timeout') || err.includes('503') || err.includes('500')) {
        fallbackAction = 'RETRY_NETWORK';
        fallbackTransient = true;
        fallbackSeverity = 2;
        fallbackExpl = 'A momentary network connection interruption stopped this action from reaching the cloud.';
        fallbackBtn = 'Retry Connection';
    } else if (err.includes('audio') || err.includes('webaudio') || err.includes('buffer') || err.includes('samplerate') || stack.includes('audio')) {
        fallbackAction = 'SWITCH_AUDIO_OUTPUT';
        fallbackTransient = true;
        fallbackSeverity = 3;
        fallbackExpl = 'The browser audio engine encountered a sample-rate or device conflict.';
        fallbackBtn = 'Restart Audio Engine';
    } else if (err.includes('webgl') || err.includes('canvas') || err.includes('image') || err.includes('texture') || err.includes('corrupt')) {
        fallbackAction = 'REGENERATE_ASSET';
        fallbackTransient = true;
        fallbackSeverity = 3;
        fallbackExpl = 'The visual render engine stumbled on an incomplete or corrupt graphic asset.';
        fallbackBtn = 'Regenerate Asset';
    } else if (err.includes('quota') || err.includes('storage') || err.includes('cache') || err.includes('memory') || err.includes('out of')) {
        fallbackAction = 'RELOAD_MODULE_CACHE';
        fallbackTransient = true;
        fallbackSeverity = 3;
        fallbackExpl = 'Local browser memory or cache reached capacity for this module.';
        fallbackBtn = 'Clear Module Cache';
    }

    if (!judgmentsAvailable("judgeUniversalErrorRemediation")) {
        return {
            remedyAction: fallbackAction,
            isTransient: fallbackTransient,
            severityScore: fallbackSeverity,
            artistFriendlyExplanation: fallbackExpl,
            actionButtonText: fallbackBtn,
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
                module: input.moduleName,
                error: input.errorMessage.slice(0, 300),
                stack: (input.errorStackSnippet || '').slice(0, 300),
                offline: input.isOffline,
            },
            questions: {
                remedy: {
                    type: 'choice' as const,
                    instructions:
                        'Select the ONE most effective 1-click self-healing remedy action for the artist: ' +
                        'RETRY_NETWORK, RELOAD_MODULE_CACHE, REGENERATE_ASSET, SWITCH_AUDIO_OUTPUT, ' +
                        'SAFE_FALLBACK_RENDER, or CONTACT_SUPPORT.',
                    criteria: {
                        RETRY_NETWORK: 'Temporary connectivity drop, cloud API timeout, or offline state.',
                        RELOAD_MODULE_CACHE: 'Corrupt local browser cache, stale Zustand slice, or memory accumulation.',
                        REGENERATE_ASSET: 'Visual canvas crash, unreadable texture, or corrupt media buffer.',
                        SWITCH_AUDIO_OUTPUT: 'WebAudio hardware mismatch, sample-rate buffer lock, or muted DAC.',
                        SAFE_FALLBACK_RENDER: 'Complex UI state deadlock recoverable by safe default container render.',
                        CONTACT_SUPPORT: 'Unrecoverable security rule or database schema permission denial.',
                    },
                },
                transient: {
                    type: 'noul' as const,
                    instructions: 'Is this error transient and safely recoverable without permanent loss of artist project data?',
                },
                severity_score: {
                    type: 'score' as const,
                    instructions: 'Rate the severity and workflow disruption of this crash across the ordered criteria levels from minor cosmetic hiccup (lowest level) to catastrophic blocking crash (highest level).',
                    criteria: [
                        'Minor cosmetic glitch with zero data risk.',
                        'Transient network blip that resolves automatically.',
                        'Module halted but unblockable with single action button.',
                        'Significant workflow blockage requiring workspace reload.',
                        'Catastrophic project failure requiring support intervention.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const remAns = ans?.remedy as { choice?: unknown } | undefined;
        const traAns = ans?.transient as { noul?: unknown } | number | undefined;
        const sevAns = ans?.severity_score as { score?: unknown } | number | undefined;

        const traProb = boundedJudgmentNumber(traAns, 'noul', 1);
        const resolvedSev = oneIndexedScore(sevAns, fallbackSeverity);

        const actionButtons: Record<SelfHealingAction, string> = {
            RETRY_NETWORK: 'Retry Connection',
            RELOAD_MODULE_CACHE: 'Clear Cache & Reload',
            REGENERATE_ASSET: 'Regenerate Asset',
            SWITCH_AUDIO_OUTPUT: 'Restart Audio Engine',
            SAFE_FALLBACK_RENDER: 'Reset to Safe View',
            CONTACT_SUPPORT: 'Contact Support',
        };

        const choice = remAns?.choice;
        const resolvedAction = typeof choice === 'string' && Object.hasOwn(actionButtons, choice)
            ? choice as SelfHealingAction
            : fallbackAction;

        return {
            remedyAction: resolvedAction,
            isTransient: traProb === null || traProb === 0.5 ? fallbackTransient : traProb > 0.5,
            severityScore: Math.max(1, Math.min(5, Math.round(resolvedSev) || fallbackSeverity)),
            artistFriendlyExplanation: `System One diagnosed ${input.moduleName}: ${resolvedAction} recommended (severity: ${resolvedSev}/5).`,
            actionButtonText: actionButtons[resolvedAction] || fallbackBtn,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'universal error remediation judgment', "judgeUniversalErrorRemediation");
        return {
            remedyAction: fallbackAction,
            isTransient: fallbackTransient,
            severityScore: fallbackSeverity,
            artistFriendlyExplanation: fallbackExpl,
            actionButtonText: fallbackBtn,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 52: Likeness Selfie Enrolment Quality (consumer: Creative / LikenessService)
// ---------------------------------------------------------------------------

export type LikenessEnrolmentStatus =
    | 'READY_FOR_TRAINING'
    | 'NEEDS_BETTER_LIGHTING'
    | 'OBSTRUCTED_FACE'
    | 'RESOLUTION_TOO_LOW';

export interface LikenessPhotoInput {
    fileName: string;
    width: number;
    height: number;
    hasFaceDetected: boolean;
    lightingConfidence: number; // 0 to 1
    hasAccessories: boolean; // glasses, hats, masks
}

export interface LikenessEnrolmentVerdict {
    status: LikenessEnrolmentStatus;
    faceClarityScore: number; // 1 to 5
    isObstructed: boolean;
    advisoryNotes: string;
}

/**
 * TypeSafe System One (Jev) portrait likeness enrollment auditor:
 * Evaluates selfie and headshot uploads for resolution, obstruction, and clarity
 * before running generative likeness training.
 */
export async function judgeLikenessEnrolmentSuitability(
    input: LikenessPhotoInput
): Promise<LikenessEnrolmentVerdict> {
    let fallbackStatus: LikenessEnrolmentStatus = 'READY_FOR_TRAINING';
    let fallbackClarity = 4;
    let fallbackObstructed = input.hasAccessories;

    if (!input.hasFaceDetected) {
        fallbackStatus = 'OBSTRUCTED_FACE';
        fallbackClarity = 1;
        fallbackObstructed = true;
    } else if (input.width < 512 || input.height < 512) {
        fallbackStatus = 'RESOLUTION_TOO_LOW';
        fallbackClarity = 2;
    } else if (input.lightingConfidence < 0.4) {
        fallbackStatus = 'NEEDS_BETTER_LIGHTING';
        fallbackClarity = 2;
    } else if (input.hasAccessories) {
        fallbackStatus = 'OBSTRUCTED_FACE';
        fallbackClarity = 3;
    }

    if (fallbackStatus !== 'READY_FOR_TRAINING' || !judgmentsAvailable("judgeLikenessEnrolmentSuitability")) {
        return {
            status: fallbackStatus,
            faceClarityScore: fallbackClarity,
            isObstructed: fallbackObstructed,
            advisoryNotes: fallbackStatus === 'READY_FOR_TRAINING'
                ? 'Portrait meets resolution, clarity, and framing requirements for AI likeness training.'
                : `Likeness enrollment caution: ${fallbackStatus}.`,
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
                fileName: input.fileName,
                dimensions: `${input.width}x${input.height}`,
                hasFace: input.hasFaceDetected,
                lightingConfidence: input.lightingConfidence,
                accessories: input.hasAccessories,
            },
            questions: {
                status: {
                    type: 'choice' as const,
                    instructions:
                        'Evaluate this portrait photograph for AI face-consistency training suitability: ' +
                        'READY_FOR_TRAINING, NEEDS_BETTER_LIGHTING, OBSTRUCTED_FACE, or RESOLUTION_TOO_LOW.',
                    criteria: {
                        READY_FOR_TRAINING: 'Sharp focus, visible facial landmarks, even lighting, no heavy obstructions.',
                        NEEDS_BETTER_LIGHTING: 'Severe underexposure, harsh glare, deep shadows obscuring eyes or facial contours.',
                        OBSTRUCTED_FACE: 'Sunglasses, face mask, heavy hands/props, or extreme profile angle blocking key features.',
                        RESOLUTION_TOO_LOW: 'Pixelated, blurry, or low-resolution image under training threshold.',
                    },
                },
                obstructed: {
                    type: 'noul' as const,
                    instructions: 'Is the subject face significantly obscured or obstructed by accessories, shadows, or angle?',
                },
                clarity_score: {
                    type: 'score' as const,
                    instructions: 'Rate the facial fidelity and training suitability across the ordered criteria levels from unusable (lowest level) to flawless reference portrait (highest level).',
                    criteria: [
                        'Unusable image without recognizable clear facial geometry.',
                        'Low quality with significant artifacts or blur.',
                        'Acceptable reference with minor lighting/angle imperfections.',
                        'High-quality clear portrait with good contrast.',
                        'Studio-grade reference with perfect clarity and neutral lighting.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const staAns = ans?.status as { choice?: unknown } | undefined;
        const obsAns = ans?.obstructed as { noul?: unknown } | number | undefined;
        const claAns = ans?.clarity_score as { score?: unknown } | number | undefined;

        const status = staAns?.choice;
        const obsProb = boundedJudgmentNumber(obsAns, 'noul', 1);
        const obstructed = status === 'OBSTRUCTED_FACE' || (obsProb !== null && obsProb > 0.5);
        const resolvedStatus = obstructed ? 'OBSTRUCTED_FACE'
            : status === 'NEEDS_BETTER_LIGHTING' || status === 'RESOLUTION_TOO_LOW' ? status : fallbackStatus;
        const resolvedClarity = oneIndexedScore(claAns, fallbackClarity);

        return {
            status: resolvedStatus,
            faceClarityScore: Math.max(1, Math.min(5, Math.round(resolvedClarity) || fallbackClarity)),
            isObstructed: obstructed,
            advisoryNotes: `System One likeness audit: ${resolvedStatus} (clarity score: ${resolvedClarity}/5).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'likeness enrolment suitability judgment', "judgeLikenessEnrolmentSuitability");
        return {
            status: fallbackStatus,
            faceClarityScore: fallbackClarity,
            isObstructed: fallbackObstructed,
            advisoryNotes: `Fallback likeness audit: ${fallbackStatus}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 53: Persona Posture Presets (consumer: Settings / Boardroom)
// ---------------------------------------------------------------------------

export type PersonaPosturePreset =
    | 'MAJOR_LABEL_SHARK'
    | 'SCRAPPY_INDIE_DIY'
    | 'NURTURING_MENTOR'
    | 'ACADEMIC_PURIST'
    | 'STREET_HUSTLER';

export interface PersonaPostureInput {
    philosophyDescription: string;
    riskTolerance: 'CONSERVATIVE' | 'MODERATE' | 'AGGRESSIVE';
    communicationStyle: 'FORMAL' | 'CASUAL' | 'BLUNT';
}

export interface PersonaPostureVerdict {
    recommendedPreset: PersonaPosturePreset;
    alignmentScore: number; // 1 to 5
    postureSummary: string;
    calibratedFaders: {
        riskTolerance: number; // 0 to 100
        brevity: number; // 0 to 100
        directness: number; // 0 to 100
        formality: number; // 0 to 100
        reasoningTransparency: number; // 0 to 100
    };
}

export const PERSONA_POSTURE_FADER_MAP: Record<PersonaPosturePreset, { riskTolerance: number; brevity: number; directness: number; formality: number; reasoningTransparency: number }> = {
    MAJOR_LABEL_SHARK: { riskTolerance: 90, brevity: 70, directness: 85, formality: 80, reasoningTransparency: 40 },
    SCRAPPY_INDIE_DIY: { riskTolerance: 80, brevity: 50, directness: 75, formality: 20, reasoningTransparency: 70 },
    NURTURING_MENTOR: { riskTolerance: 30, brevity: 35, directness: 25, formality: 40, reasoningTransparency: 90 },
    ACADEMIC_PURIST: { riskTolerance: 20, brevity: 20, directness: 50, formality: 90, reasoningTransparency: 95 },
    STREET_HUSTLER: { riskTolerance: 95, brevity: 85, directness: 90, formality: 10, reasoningTransparency: 30 },
};

/**
 * TypeSafe System One (Jev) board persona posture calibrator:
 * Replaces 40 complex fader dials with 5 calibrated artist management archetypes.
 */
export async function judgePersonaPosturePreset(
    input: PersonaPostureInput
): Promise<PersonaPostureVerdict> {
    const desc = input.philosophyDescription.toLowerCase();

    let fallbackPreset: PersonaPosturePreset = 'SCRAPPY_INDIE_DIY';
    if (desc.includes('shark') || desc.includes('major') || desc.includes('aggressive') || (input.riskTolerance === 'AGGRESSIVE' && input.communicationStyle === 'FORMAL')) {
        fallbackPreset = 'MAJOR_LABEL_SHARK';
    } else if (desc.includes('mentor') || desc.includes('teach') || desc.includes('learn') || desc.includes('gentle') || input.riskTolerance === 'CONSERVATIVE') {
        fallbackPreset = 'NURTURING_MENTOR';
    } else if (desc.includes('academic') || desc.includes('theory') || desc.includes('technical') || desc.includes('precise')) {
        fallbackPreset = 'ACADEMIC_PURIST';
    } else if (desc.includes('street') || desc.includes('hustle') || desc.includes('direct') || input.communicationStyle === 'BLUNT') {
        fallbackPreset = 'STREET_HUSTLER';
    }

    const fallbackFaders = PERSONA_POSTURE_FADER_MAP[fallbackPreset];

    if (!judgmentsAvailable("judgePersonaPosturePreset")) {
        return {
            recommendedPreset: fallbackPreset,
            alignmentScore: 4,
            postureSummary: `Deterministic persona posture: ${fallbackPreset} configured for ${input.communicationStyle} communication.`,
            calibratedFaders: fallbackFaders,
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
                philosophy: input.philosophyDescription.slice(0, 300),
                risk: input.riskTolerance,
                style: input.communicationStyle,
            },
            questions: {
                preset: {
                    type: 'choice' as const,
                    instructions:
                        'Select the optimal management boardroom persona posture for this musician: ' +
                        'MAJOR_LABEL_SHARK, SCRAPPY_INDIE_DIY, NURTURING_MENTOR, ACADEMIC_PURIST, or STREET_HUSTLER.',
                    criteria: {
                        MAJOR_LABEL_SHARK: 'Aggressive commercial dealmaker focusing on scale, leverage, and maximum monetization.',
                        SCRAPPY_INDIE_DIY: 'Authentic independent artist ally emphasizing ownership, community direct-to-fan, and thrift.',
                        NURTURING_MENTOR: 'Encouraging educational guide explaining business mechanics patiently step-by-step.',
                        ACADEMIC_PURIST: 'Deep technical rigor in acoustics, copyright law, and formal industry documentation.',
                        STREET_HUSTLER: 'Fast, terse, street-level guerrilla marketing and viral momentum.',
                    },
                },
                alignment: {
                    type: 'score' as const,
                    instructions: 'Score how accurately this posture preset matches the artist description across the ordered criteria levels from poor fit (lowest level) to flawless alignment (highest level).',
                    criteria: [
                        'Conflicting philosophy and mismatched tone.',
                        'Plausible generic fit with slight friction.',
                        'Solid alignment covering the primary communication goals.',
                        'Strong resonance with the artist career ethos.',
                        'Spot-on philosophical mirror that completely aligns team guidance.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const preAns = ans?.preset as { choice?: unknown } | undefined;
        const aliAns = ans?.alignment as { score?: unknown } | number | undefined;

        const allowedPresets = Object.keys(PERSONA_POSTURE_FADER_MAP) as PersonaPosturePreset[];
        const resolvedPreset = whitelistedChoice(preAns, allowedPresets) ?? fallbackPreset;
        const resolvedAlign = oneIndexedScore(aliAns, 4);

        return {
            recommendedPreset: resolvedPreset,
            alignmentScore: Math.max(1, Math.min(5, Math.round(resolvedAlign) || 4)),
            postureSummary: `System One calibrated boardroom team to ${resolvedPreset} (alignment score: ${resolvedAlign}/5).`,
            calibratedFaders: PERSONA_POSTURE_FADER_MAP[resolvedPreset] || fallbackFaders,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'persona posture preset judgment', "judgePersonaPosturePreset");
        return {
            recommendedPreset: fallbackPreset,
            alignmentScore: 4,
            postureSummary: `Fallback posture: ${fallbackPreset}.`,
            calibratedFaders: fallbackFaders,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 54: Tax Document Compliance (consumer: Finance / TaxFormUploadPage)
// ---------------------------------------------------------------------------

export type TaxComplianceStatus =
    | 'VALID_W9_COMPLETE'
    | 'VALID_W8BEN_COMPLETE'
    | 'MISSING_REQUIRED_TIN'
    | 'MISSING_SIGNATURE'
    | 'REQUIRES_MANUAL_REVIEW'
    | 'INVALID_DOCUMENT';

const TAX_COMPLIANCE_STATUSES: ReadonlySet<string> = new Set<TaxComplianceStatus>([
    'VALID_W9_COMPLETE', 'VALID_W8BEN_COMPLETE', 'MISSING_REQUIRED_TIN',
    'MISSING_SIGNATURE', 'REQUIRES_MANUAL_REVIEW', 'INVALID_DOCUMENT',
]);

export interface TaxDocumentInput {
    documentTitle: string;
    declaredFormType: 'W9' | 'W8BEN' | 'UNKNOWN';
    hasExtractedTinOrSsn: boolean;
    hasSignaturePresent: boolean;
    extractedLegalName: string;
    countryOfCitizenship?: string;
}

export interface TaxComplianceVerdict {
    status: TaxComplianceStatus;
    isWithholdingExempt: boolean;
    missingRequiredTin: boolean;
    complianceScore: number; // 1 to 5
    validationBlurb: string;
}

/**
 * TypeSafe System One (Jev) tax compliance verifier:
 * Audits uploaded W-9 and W-8BEN forms before royalty payouts to ensure IRS compliance.
 */
export async function judgeTaxFormCompliance(
    input: TaxDocumentInput
): Promise<TaxComplianceVerdict> {
    let fallbackStatus: TaxComplianceStatus = 'VALID_W9_COMPLETE';
    let fallbackScore = 5;

    if (input.declaredFormType === 'UNKNOWN') {
        fallbackStatus = 'INVALID_DOCUMENT';
        fallbackScore = 1;
    } else if (!input.hasExtractedTinOrSsn) {
        fallbackStatus = 'MISSING_REQUIRED_TIN';
        fallbackScore = 2;
    } else if (!input.hasSignaturePresent) {
        fallbackStatus = 'MISSING_SIGNATURE';
        fallbackScore = 2;
    } else if (input.declaredFormType === 'W8BEN') {
        fallbackStatus = 'VALID_W8BEN_COMPLETE';
        fallbackScore = 5;
    }

    const missingTin = !input.hasExtractedTinOrSsn;
    const isExempt = fallbackStatus === 'VALID_W9_COMPLETE' || fallbackStatus === 'VALID_W8BEN_COMPLETE';

    if (!judgmentsAvailable("judgeTaxFormCompliance")) {
        return {
            status: isExempt ? 'REQUIRES_MANUAL_REVIEW' : fallbackStatus,
            isWithholdingExempt: false,
            missingRequiredTin: missingTin,
            complianceScore: fallbackScore,
            validationBlurb: isExempt
                ? 'Tax form fields are present; manual verification is required before disbursement.'
                : `Tax compliance hold: ${fallbackStatus}.`,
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
                doc: input.documentTitle,
                form: input.declaredFormType,
                hasTin: input.hasExtractedTinOrSsn,
                hasSig: input.hasSignaturePresent,
                name: input.extractedLegalName,
                country: input.countryOfCitizenship || 'US',
            },
            questions: {
                status: {
                    type: 'choice' as const,
                    instructions:
                        'Validate the compliance status of this uploaded tax document: ' +
                        'VALID_W9_COMPLETE, VALID_W8BEN_COMPLETE, MISSING_REQUIRED_TIN, MISSING_SIGNATURE, or INVALID_DOCUMENT.',
                    criteria: {
                        VALID_W9_COMPLETE: 'Official Form W-9 with valid legal name, business classification, 9-digit TIN/SSN, and digital signature.',
                        VALID_W8BEN_COMPLETE: 'Official Form W-8BEN with foreign residency, foreign tax identifier, and certification signature.',
                        MISSING_REQUIRED_TIN: 'Form is recognized but the SSN/EIN/TIN box is blank or invalid.',
                        MISSING_SIGNATURE: 'Form is filled but lacks a valid certification signature or date.',
                        INVALID_DOCUMENT: 'The uploaded file is not an official tax document (e.g. invoice, receipt, photo ID).',
                    },
                },
                missing_tin: {
                    type: 'noul' as const,
                    instructions: 'Is the required Taxpayer Identification Number (SSN, EIN, or FTIN) missing from this document?',
                },
                compliance_score: {
                    type: 'score' as const,
                    instructions: 'Score the legal compliance and audit-readiness across the ordered criteria levels from unusable/reject (lowest level) to ironclad IRS compliant (highest level).',
                    criteria: [
                        'Unusable or unrelated file.',
                        'Defective form requiring mandatory correction.',
                        'Partially filled document requiring manual review.',
                        'Substantially compliant with minor formatting note.',
                        'Ironclad compliance ready for immediate disbursement.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const staAns = ans?.status as { choice?: unknown } | undefined;
        const tinAns = ans?.missing_tin as { noul?: unknown } | number | undefined;
        const comAns = ans?.compliance_score as { score?: unknown } | number | undefined;

        const selectedStatus = staAns?.choice;
        const tinProb = boundedJudgmentNumber(tinAns, 'noul', 1);
        const compScore = boundedJudgmentNumber(comAns, 'score', 4);
        if (typeof selectedStatus !== 'string' || !TAX_COMPLIANCE_STATUSES.has(selectedStatus) || tinProb === null || compScore === null) {
            return {
                status: isExempt ? 'REQUIRES_MANUAL_REVIEW' : fallbackStatus,
                isWithholdingExempt: false,
                missingRequiredTin: missingTin,
                complianceScore: fallbackScore,
                validationBlurb: 'Tax form judgment requires manual review before disbursement.',
            };
        }
        const modelStatus = selectedStatus as TaxComplianceStatus;
        const modelMissingTin = tinProb >= 0.5;
        const resolvedStatus = !isExempt ? fallbackStatus
            : modelMissingTin ? 'MISSING_REQUIRED_TIN'
                : modelStatus;
        const fieldsAppearComplete = isExempt && !modelMissingTin &&
            (resolvedStatus === 'VALID_W9_COMPLETE' || resolvedStatus === 'VALID_W8BEN_COMPLETE') &&
            resolvedStatus === fallbackStatus;

        return {
            status: fieldsAppearComplete ? 'REQUIRES_MANUAL_REVIEW' : resolvedStatus,
            isWithholdingExempt: false,
            missingRequiredTin: missingTin || modelMissingTin,
            complianceScore: Math.max(1, Math.min(5, Math.round(compScore + 1) || fallbackScore)),
            validationBlurb: fieldsAppearComplete
                ? `Tax form fields appear complete for ${input.extractedLegalName}; manual verification is required before disbursement.`
                : `Tax compliance alert: ${resolvedStatus} (disbursement on hold).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'tax form compliance judgment', "judgeTaxFormCompliance");
        return {
            status: isExempt ? 'REQUIRES_MANUAL_REVIEW' : fallbackStatus,
            isWithholdingExempt: false,
            missingRequiredTin: missingTin,
            complianceScore: fallbackScore,
            validationBlurb: 'Tax form judgment unavailable; manual review required before disbursement.',
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 55: Distribution Blocker Guidance (consumer: Distribution / SubmitReleaseModal)
// ---------------------------------------------------------------------------

export type DistributionBlockerType =
    | 'MISSING_QC_FINGERPRINT'
    | 'NON_COMPLIANT_COVER_ART'
    | 'UNREGISTERED_ISRC'
    | 'MISSING_COLLABORATOR_SPLITS'
    | 'TERRITORY_CONFLICT'
    | 'REQUIRES_RELEASE_REVIEW'
    | 'READY_FOR_DELIVERY';

export const DISTRIBUTION_BLOCKERS: ReadonlySet<string> = new Set<DistributionBlockerType>([
    'MISSING_QC_FINGERPRINT', 'NON_COMPLIANT_COVER_ART', 'UNREGISTERED_ISRC',
    'MISSING_COLLABORATOR_SPLITS', 'TERRITORY_CONFLICT', 'READY_FOR_DELIVERY',
]);

export interface DistributionPreFlightInput {
    releaseTitle: string;
    hasFingerprint: boolean;
    coverArtWidth: number;
    coverArtHeight: number;
    hasIsrc: boolean;
    hasSplitsDocumented: boolean;
    territoriesDeclaredCount: number;
}

export interface DistributionBlockerVerdict {
    blocker: DistributionBlockerType;
    isReady: boolean;
    readinessScore: number; // 1 to 5
    unblockActionUrl: string;
    guidanceBlurb: string;
}
