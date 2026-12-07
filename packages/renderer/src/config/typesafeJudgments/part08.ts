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

