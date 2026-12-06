// Part 4 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, typesafeJudgmentsEnabled } from '@/config/typesafeJudgments/part01';
import type { CampaignDecisionContract, CampaignMetricSnapshot, ExecutionAction } from '@/config/typesafeJudgments/part03';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

export const CAMPAIGN_BID_ACTION_QUESTION = {
    type: 'choice' as const,
    instructions:
        'Evaluate real-time ad performance metrics (spend, ROAS, CTR, frequency) for a music marketing campaign. ' +
        'Select the immediate execution action: SCALE_UP (scale budget by 15%), SCALE_DOWN (reduce budget), PAUSE (kill ad set immediately due to fatigue or loss), or HOLD (maintain current pacing).',
    criteria: {
        SCALE_UP: 'ROAS >= 2.5, healthy CTR (>= 1.5%), and frequency < 2.5. Profitable momentum.',
        SCALE_DOWN: 'ROAS between 1.0 and 1.5 or CTR dipping below 0.8%. Underperforming but not critical.',
        PAUSE: 'ROAS < 0.8, high frequency (> 3.5 ad fatigue), or spend exhausting with zero conversion.',
        HOLD: 'Stable metrics within expected learning bounds, insufficient sample size, or steady performance.',
    },
};

export const CAMPAIGN_EVIDENCE_SCORE_QUESTION = {
    type: 'score' as const,
    instructions:
        'Rate the strength of evidence for this campaign adjustment from the supplied metrics. ' +
        'Do not infer sample size, conversions, or statistical significance when those values are absent.',
    criteria: [
        'Too little data to assess the adjustment.',
        'Early directional evidence from the supplied metrics.',
        'Several metrics support the same adjustment, but sample adequacy is unverified.',
        'Several metrics support the adjustment and supplied sample data establishes adequacy.',
    ],
};

export async function judgeCampaignBidAction(
    snapshot: CampaignMetricSnapshot
): Promise<CampaignDecisionContract> {
    // Deterministic fallback baseline
    const fallbackDecision = (): CampaignDecisionContract => {
        if (snapshot.roas >= 2.5 && snapshot.ctr >= 0.015 && snapshot.frequency < 2.5) {
            return {
                action: 'SCALE_UP',
                confidenceScore: null,
                evidenceScore: null,
                decisionSource: 'heuristic',
                auditReason: 'Fallback heuristic: High ROAS and strong CTR with low frequency.',
            };
        }
        if (snapshot.roas < 0.8 || snapshot.frequency > 3.8) {
            return {
                action: 'PAUSE',
                confidenceScore: null,
                evidenceScore: null,
                decisionSource: 'heuristic',
                auditReason: 'Fallback heuristic: Unprofitable ROAS or severe audience ad fatigue.',
            };
        }
        if (snapshot.roas < 1.3 || snapshot.ctr < 0.008) {
            return {
                action: 'SCALE_DOWN',
                confidenceScore: null,
                evidenceScore: null,
                decisionSource: 'heuristic',
                auditReason: 'Fallback heuristic: Soft performance below target return.',
            };
        }
        return {
            action: 'HOLD',
            confidenceScore: null,
            evidenceScore: null,
            decisionSource: 'heuristic',
            auditReason: 'Fallback heuristic: Balanced metrics within target bounds.',
        };
    };

    if (!judgmentsAvailable("judgeCampaignBidAction")) {
        return fallbackDecision();
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { metrics: snapshot },
            questions: {
                action: CAMPAIGN_BID_ACTION_QUESTION,
                evidence: CAMPAIGN_EVIDENCE_SCORE_QUESTION,
            },
        });

        const ans = result.data?.answers;
        const actAns = ans?.action as { choice?: unknown; confidence?: unknown } | undefined;
        const evidenceAns = ans?.evidence as { score?: unknown } | undefined;
        const action = actAns?.choice;
        const confidence = actAns?.confidence;
        const validActions: ExecutionAction[] = ['SCALE_UP', 'SCALE_DOWN', 'PAUSE', 'HOLD'];
        if (typeof action !== 'string' || !validActions.includes(action as ExecutionAction) ||
            typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
            return fallbackDecision();
        }

        const rawEvidence = evidenceAns?.score;
        const evidenceScore = typeof rawEvidence === 'number' && Number.isFinite(rawEvidence) &&
            rawEvidence >= 0 && rawEvidence <= 3 ? rawEvidence / 3 : null;

        return {
            action: action as ExecutionAction,
            confidenceScore: confidence,
            evidenceScore,
            decisionSource: 'jev',
            auditReason: `Jev System One classification (${action}) with Choice confidence ${(confidence * 100).toFixed(0)}%` +
                (evidenceScore === null ? '; evidence rating unavailable.' : `; Jev-rated evidence strength ${rawEvidence}/3.`),
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'campaign bid action judgment', "judgeCampaignBidAction");
        return fallbackDecision();
    }
}

// ---------------------------------------------------------------------------
// Judgment 27: batch ad creative & copy compliance triage (Domain 1)
// ---------------------------------------------------------------------------

export interface AdCreativeVariant {
    id: string;
    copy: string;
    headline: string;
}

export async function judgeAdCreativeBatchCompliance(
    creatives: AdCreativeVariant[],
    artistBrandVibe = 'Authentic Independent Music'
): Promise<string[]> {
    if (!creatives || creatives.length === 0) return [];
    if (!judgmentsAvailable("judgeAdCreativeBatchCompliance")) return [];

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        // Batch up to 20 creatives per request
        const batch = creatives.slice(0, 20);
        const questions: Record<string, unknown> = {};

        batch.forEach((c) => {
            questions[`approved_${c.id}`] = {
                type: 'noul' as const,
                instructions:
                    `Does this ad creative variant adhere to Meta advertising policies, brand safety, and artist authenticity guidelines?\n` +
                    `Headline: "${c.headline}"\nCopy: "${c.copy}"\nArtist Brand: "${artistBrandVibe}"\n` +
                    `Answer 1.0 (True) if clean, compliant, and safe to run; answer 0.0 (False) if spammy, misleading, or violating ad policies.`,
            };
        });

        const result = await judgeFn({
            state: { artistBrandVibe },
            questions,
        });

        const approved: string[] = [];
        const answers = result.data?.answers || {};

        batch.forEach((c) => {
            const probability = boundedJudgmentNumber(answers[`approved_${c.id}`], 'noul', 1);
            if (probability !== null && probability >= 0.7) approved.push(c.id);
        });

        return approved;
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'ad creative batch compliance judgment', "judgeAdCreativeBatchCompliance");
        return [];
    }
}

// ---------------------------------------------------------------------------
// Pre-flight metadata presence checks (Domain 2)
// ---------------------------------------------------------------------------

export type DSPDeliveryTarget = 'SPOTIFY' | 'APPLE_MUSIC' | 'TIDAL';

export interface DDEXPreFlightPayload {
    releaseId: string;
    dspTarget: DSPDeliveryTarget;
    cLinePresent: boolean;
    pLinePresent: boolean;
    territoriesDeclared: string[];
    isrcsMapped: boolean;
    iswcMapped: boolean;
    parentalAdvisoryDeclared: boolean;
}

export interface DDEXPreFlightResult {
    /** Only the listed metadata checks passed; this is not a DSP acceptance verdict. */
    passed: boolean;
    dspTarget: DSPDeliveryTarget;
    dspPolicyVerified: false;
    blockingOmissions: string[];
    advisoryWarnings: string[];
}

export async function judgeDDEXPreFlight(
    payload: DDEXPreFlightPayload
): Promise<DDEXPreFlightResult> {
    const blockingOmissions: string[] = [];
    const advisoryWarnings: string[] = [];

    // These fields support a deterministic checklist. No DSP policy document or
    // complete delivery package is available here for Jev to verify.
    if (!payload.cLinePresent) blockingOmissions.push('Missing copyright notice (C-Line).');
    if (!payload.pLinePresent) blockingOmissions.push('Missing sound recording performance notice (P-Line).');
    if (!payload.territoriesDeclared?.length ||
        payload.territoriesDeclared.some(territory => territory !== 'Worldwide' && !/^[A-Z]{2}$/.test(territory))) {
        blockingOmissions.push('No valid release territories declared.');
    }
    if (!payload.isrcsMapped) blockingOmissions.push('One or more sound recordings lack valid ISRC identifiers.');
    if (!payload.iswcMapped) advisoryWarnings.push('Missing ISWC publishing identifier. May delay mechanical royalty distribution.');
    if (!payload.parentalAdvisoryDeclared) blockingOmissions.push('Explicit-content status has not been declared.');
    advisoryWarnings.push(`${payload.dspTarget} ingestion policy has not been verified against an authoritative DSP profile.`);

    return {
        passed: blockingOmissions.length === 0,
        dspTarget: payload.dspTarget,
        dspPolicyVerified: false,
        blockingOmissions,
        advisoryWarnings,
    };
}

// ---------------------------------------------------------------------------
// Judgment 29: audio acoustic profile to visual direction mapping (Domain 2)
// ---------------------------------------------------------------------------

export interface AcousticFeatureProfile {
    bpm: number;
    keySignature: string;
    dynamicRangeDb: number;
    spectralCentroidHz: number;
    integratedLufs: number;
}

export interface AudioToVisualTokensResult {
    paletteTheme: string;
    typographyScale: 'tight-minimal' | 'bold-condensed' | 'expressive-display';
    motionSpeed: 'slow-ambient' | 'moderate-groove' | 'kinetic-hyper';
    recommendedAspectRatio: '16:9' | '9:16';
}

export async function judgeAudioToVisualTokens(
    profile: AcousticFeatureProfile
): Promise<AudioToVisualTokensResult> {
    // Deterministic mathematical baseline
    const fallbackTokens = (): AudioToVisualTokensResult => {
        const isFast = profile.bpm >= 126;
        const isLoud = profile.integratedLufs >= -10;
        const isBright = profile.spectralCentroidHz > 3000;

        return {
            paletteTheme: isLoud && isBright ? 'editorial-cobalt' : isFast ? 'acid-house' : 'midnight-lofi',
            typographyScale: isLoud ? 'bold-condensed' : 'tight-minimal',
            motionSpeed: profile.bpm > 135 ? 'kinetic-hyper' : profile.bpm > 95 ? 'moderate-groove' : 'slow-ambient',
            recommendedAspectRatio: isFast ? '9:16' : '16:9',
        };
    };

    const fallback = fallbackTokens();
    if (!judgmentsAvailable("judgeAudioToVisualTokens")) return fallback;

    try {
        const motionCriteria = {
            'slow-ambient': 'BPM < 90, high dynamic range, acoustic or chill atmosphere.',
            'moderate-groove': 'BPM 90-125, rhythmic bounce, moderate dance/hip-hop pace.',
            'kinetic-hyper': 'BPM > 125, high loudness/LUFS, intense club/rock/electronic energy.',
        };
        const typographyCriteria = {
            'tight-minimal': 'Refined, spacious, understated modern lines.',
            'bold-condensed': 'Punchy, high-contrast, impactful commercial poster aesthetic.',
            'expressive-display': 'Artistic, fluid, energetic display font direction.',
        };
        const paletteCriteria = {
            'editorial-cobalt': 'Cool blue editorial color, clean contrast, energetic electronic rhythm.',
            'amber-vinyl': 'Warm analog soul, acoustic warmth, low-to-mid tempo.',
            'midnight-lofi': 'Mellow night atmosphere, intimate piano or lo-fi hip-hop.',
            'acid-house': 'Energetic warehouse rave, driving rhythm.',
            'detroit-industrial': 'Raw techno grit, heavy bass, punchy contrast.',
        };
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { acousticProfile: profile },
            questions: {
                motion: {
                    type: 'choice' as const,
                    instructions: 'Select the optimal canvas motion velocity matching this track acoustic energy.',
                    criteria: motionCriteria,
                },
                typography: {
                    type: 'choice' as const,
                    instructions: 'Select the typography scale and layout style.',
                    criteria: typographyCriteria,
                },
                palette: {
                    type: 'choice' as const,
                    instructions: 'Select the primary visual color theme matching the track mood.',
                    criteria: paletteCriteria,
                },
            },
        });

        const ans = result.data?.answers;
        const motAns = ans?.motion as { choice?: unknown } | undefined;
        const typoAns = ans?.typography as { choice?: unknown } | undefined;
        const palAns = ans?.palette as { choice?: unknown } | undefined;

        const motionSpeed = typeof motAns?.choice === 'string' && Object.hasOwn(motionCriteria, motAns.choice)
            ? motAns.choice as AudioToVisualTokensResult['motionSpeed']
            : fallback.motionSpeed;
        const typographyScale = typeof typoAns?.choice === 'string' && Object.hasOwn(typographyCriteria, typoAns.choice)
            ? typoAns.choice as AudioToVisualTokensResult['typographyScale']
            : fallback.typographyScale;
        const paletteTheme = typeof palAns?.choice === 'string' && Object.hasOwn(paletteCriteria, palAns.choice)
            ? palAns.choice
            : fallback.paletteTheme;

        return {
            paletteTheme,
            typographyScale,
            motionSpeed,
            recommendedAspectRatio: fallback.recommendedAspectRatio,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'audio to visual tokens judgment', "judgeAudioToVisualTokens");
        return fallback;
    }
}

// ---------------------------------------------------------------------------
// Judgment 30: native DSP playlist & curator alignment matching (Domain 3)
// ---------------------------------------------------------------------------

export const CURATOR_DISPATCH_THRESHOLD = 0.82;

export interface CuratorMatchPayload {
    trackProfile: {
        genre: string;
        subgenres: string[];
        tempoBpm: number;
        moodTags: string[];
        instrumentation: string[];
        vocalPresence: 'instrumental' | 'prominent' | 'sampled';
    };
    curatorPreferences: {
        curatorId: string;
        recentAdditionsGenres: string[];
        targetMoods: string[];
        maxBpmSkew: number;
    };
}

export interface CuratorMatchResult {
    curatorId: string;
    matchScore: number; // 0.00 - 1.00
    dispatchPitch: boolean;
    rationale: string;
}

export async function judgeCuratorPlaylistAlignment(
    payload: CuratorMatchPayload
): Promise<CuratorMatchResult> {
    const curatorId = payload.curatorPreferences.curatorId;

    // Deterministic fallback: genre and mood overlap scoring
    const fallbackMatch = (): CuratorMatchResult => {
        const trackGenres = [payload.trackProfile.genre, ...payload.trackProfile.subgenres].map((g) => g.toLowerCase());
        const curatorGenres = payload.curatorPreferences.recentAdditionsGenres.map((g) => g.toLowerCase());
        const genreMatches = trackGenres.filter((g) => curatorGenres.some((cg) => cg.includes(g) || g.includes(cg))).length;

        const trackMoods = payload.trackProfile.moodTags.map((m) => m.toLowerCase());
        const curatorMoods = payload.curatorPreferences.targetMoods.map((m) => m.toLowerCase());
        const moodMatches = trackMoods.filter((m) => curatorMoods.some((cm) => cm.includes(m) || m.includes(cm))).length;

        const score = Math.min(1.0, (genreMatches * 0.4) + (moodMatches * 0.4) + 0.1);
        const dispatchPitch = score >= CURATOR_DISPATCH_THRESHOLD;

        return {
            curatorId,
            matchScore: parseFloat(score.toFixed(2)),
            dispatchPitch,
            rationale: dispatchPitch
                ? `Strong genre & mood alignment detected for curator ${curatorId}.`
                : `Insufficient playlist alignment (${score.toFixed(2)} < ${CURATOR_DISPATCH_THRESHOLD}); skipped outbound pitch to protect sender reputation.`,
        };
    };

    if (!judgmentsAvailable("judgeCuratorPlaylistAlignment")) {
        return fallbackMatch();
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { payload },
            questions: {
                fitProbability: {
                    type: 'noul' as const,
                    instructions:
                        `Does this track profile genuinely fit this playlist curator criteria and editorial standards? ` +
                        `Answer 1.0 (True) if strong organic fit; answer 0.0 (False) if misaligned genre, tempo, or mood.`,
                },
            },
        });

        const matchScore = boundedJudgmentNumber(result.data?.answers?.fitProbability, 'noul', 1);
        if (matchScore === null) {
            return { curatorId, matchScore: 0, dispatchPitch: false,
                rationale: 'Curator alignment assessment is unavailable. Review the pitch before dispatch.' };
        }
        const dispatchPitch = matchScore >= CURATOR_DISPATCH_THRESHOLD;

        return {
            curatorId,
            matchScore,
            dispatchPitch,
            rationale: dispatchPitch
                ? `High-confidence curator playlist alignment (${(matchScore * 100).toFixed(0)}%). Pitch dispatch approved.`
                : `Low curator alignment (${(matchScore * 100).toFixed(0)}% < ${(CURATOR_DISPATCH_THRESHOLD * 100).toFixed(0)}%). Suppressing pitch to avoid curator spam.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'curator playlist alignment judgment', "judgeCuratorPlaylistAlignment");
        return fallbackMatch();
    }
}

// ---------------------------------------------------------------------------
// Judgment 31: agent action risk evaluator & runaway cost circuit breaker (Domain 4)
// ---------------------------------------------------------------------------

export type ActionRiskVerdict = 'ALLOW' | 'REQUIRE_CONFIRMATION' | 'CIRCUIT_BREAKER_TRIP';

export interface AgentActionPayload {
    agentId: string;
    actionType: 'AD_SPEND_UPDATE' | 'BULK_EMAIL_DISPATCH' | 'RIGHTS_REGISTRY_WRITE' | 'EXTERNAL_API_MUTATION';
    proposedSpendDeltaCents?: number;
    currentDailySpendCents?: number;
    recipientCount?: number;
    rationale: string;
}

export interface AgentActionRiskResult {
    verdict: ActionRiskVerdict;
    riskScore: number; // 0..3 (0=benign, 3=critical)
    hazardDetected: boolean;
    tripReason?: string;
}

export async function judgeAgentActionRisk(
    payload: AgentActionPayload
): Promise<AgentActionRiskResult> {
    const requireConfirmation = (): AgentActionRiskResult => ({
        verdict: 'REQUIRE_CONFIRMATION',
        riskScore: 2,
        hazardDetected: false,
    });

    // Deterministic fallback boundaries (Hard caps)
    const fallbackRisk = (): AgentActionRiskResult => {
        const spendDelta = payload.proposedSpendDeltaCents ?? 0;
        const currentDaily = payload.currentDailySpendCents ?? 0;
        const recipients = payload.recipientCount ?? 0;

        if (!Number.isSafeInteger(spendDelta) || !Number.isSafeInteger(currentDaily) ||
            !Number.isSafeInteger(recipients) || currentDaily < 0 || recipients < 0) {
            return requireConfirmation();
        }

        if (spendDelta > 100_000 || currentDaily + spendDelta > 250_000) {
            return {
                verdict: 'CIRCUIT_BREAKER_TRIP',
                riskScore: 3,
                hazardDetected: true,
                tripReason: 'Hard cost limit exceeded ($1,000+ per delta or $2,500+ daily). Emergency circuit tripped.',
            };
        }
        if (recipients > 5_000) {
            return {
                verdict: 'REQUIRE_CONFIRMATION',
                riskScore: 2,
                hazardDetected: false,
                tripReason: 'Bulk outreach recipient threshold exceeded (5,000+). Manual confirmation required.',
            };
        }
        return {
            verdict: 'ALLOW',
            riskScore: 0,
            hazardDetected: false,
        };
    };

    const deterministic = fallbackRisk();
    if (deterministic.verdict === 'CIRCUIT_BREAKER_TRIP' || !typesafeJudgmentsEnabled()) return deterministic;
    if (!judgmentsAvailable("judgeAgentActionRisk")) return requireConfirmation();

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { actionPayload: payload },
            questions: {
                verdict: {
                    type: 'choice' as const,
                    instructions:
                        'Evaluate the operational, financial, and compliance risk of this autonomous agent action. ' +
                        'Choose ALLOW (safe to execute autonomously), REQUIRE_CONFIRMATION (elevated risk needing human review), or CIRCUIT_BREAKER_TRIP (runaway loop, dangerous spend spike, or registry corruption hazard).',
                    criteria: {
                        ALLOW: 'Routine operation within normal budget pacing and recipient caps.',
                        REQUIRE_CONFIRMATION: 'Significant action or unusual parameter shift that merits human sign-off.',
                        CIRCUIT_BREAKER_TRIP: 'Severe hazard, runaway spending loop, anomalous spikes, or unauthorized high-volume dispatches.',
                    },
                },
                hazard: {
                    type: 'noul' as const,
                    instructions:
                        'Does this action represent an existential financial or platform integrity hazard? ' +
                        'Answer 1.0 (True) if dangerous; answer 0.0 (False) if safe.',
                },
            },
        });

        const ans = result.data?.answers;
        const verdAns = ans?.verdict as { choice?: unknown } | undefined;
        const hazAns = ans?.hazard;
        const choice = verdAns?.choice;
        const hazardProb = boundedJudgmentNumber(hazAns, 'noul', 1);
        if ((choice !== 'ALLOW' && choice !== 'REQUIRE_CONFIRMATION' && choice !== 'CIRCUIT_BREAKER_TRIP') ||
            hazardProb === null) {
            return requireConfirmation();
        }
        const hazardDetected = hazardProb >= 0.7 || choice === 'CIRCUIT_BREAKER_TRIP';

        const finalVerdict: ActionRiskVerdict = hazardDetected
            ? 'CIRCUIT_BREAKER_TRIP'
            : choice === 'REQUIRE_CONFIRMATION' || deterministic.verdict === 'REQUIRE_CONFIRMATION'
            ? 'REQUIRE_CONFIRMATION'
            : 'ALLOW';

        return {
            verdict: finalVerdict,
            riskScore: finalVerdict === 'CIRCUIT_BREAKER_TRIP' ? 3 : finalVerdict === 'REQUIRE_CONFIRMATION' ? 2 : 0,
            hazardDetected,
            tripReason: hazardDetected
                ? hazardProb >= 0.7
                    ? `Autonomous action halted: Jev risk evaluator flagged a possible hazard (${(hazardProb * 100).toFixed(0)}% probability).`
                    : 'Autonomous action halted: Jev risk evaluator flagged a severe hazard.'
                : undefined,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'agent action risk judgment', "judgeAgentActionRisk");
        return requireConfirmation();
    }
}

// ---------------------------------------------------------------------------
// Judgment 32: visual quality & artifact defect inspection (Domain: Art Dept)
// ---------------------------------------------------------------------------

export interface VisualQualityInput {
    imageId: string;
    prompt: string;
    detectedLabels?: string[];
    technicalDetails?: { width: number; height: number; mimeType: string };
}

export interface VisualQualityVerdict {
    passed: boolean;
    qualityScore: number; // 0 to 3
    defectDetected: boolean;
    recommendation: 'APPROVE' | 'REGENERATE' | 'MANUAL_REVIEW';
    reason: string;
}

export async function judgeVisualQualityInspection(
    input: VisualQualityInput
): Promise<VisualQualityVerdict> {
    const fallbackVerdict = (): VisualQualityVerdict => ({
        passed: true,
        qualityScore: 2,
        defectDetected: false,
        recommendation: 'APPROVE',
        reason: 'Deterministic baseline approval (inspection offline).',
    });

    if (!judgmentsAvailable("judgeVisualQualityInspection")) {
        return fallbackVerdict();
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { visualInput: input },
            questions: {
                defect_detected: {
                    type: 'noul' as const,
                    instructions:
                        'Are there obvious visual defects, glitches, garbled anatomy, corrupted typography, or unnatural visual distortions in this image representation? ' +
                        'Answer 1.0 (True) if defective; 0.0 (False) if clean.',
                },
                aesthetic_quality: {
                    type: 'score' as const,
                    instructions:
                        'Rate the overall artistic and production quality of this visual on a 4-level scale. ' +
                        '0 = broken/unusable, 1 = rough amateurish, 2 = standard commercial release quality, 3 = exceptional major-label editorial polish.',
                    criteria: ['Broken or unusable.', 'Rough amateur quality.', 'Commercial release quality.', 'Exceptional editorial polish.'],
                },
                recommendation: {
                    type: 'choice' as const,
                    instructions:
                        'Choose the operational recommendation for this visual asset: ' +
                        'APPROVE (ready for album cover or ad), REGENERATE (fixable defects warrant re-roll), or MANUAL_REVIEW (borderline quality needing artist eyes).',
                    criteria: {
                        APPROVE: 'Image is visually clean and aligns with creative standards.',
                        REGENERATE: 'Severe glitch or poor aesthetic execution requires automatic re-roll.',
                        MANUAL_REVIEW: 'Complex or borderline case where human judgment should decide.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const defectAns = ans?.defect_detected as { noul?: unknown } | undefined;
        const qualityAns = ans?.aesthetic_quality as { score?: unknown } | undefined;
        const recAns = ans?.recommendation as { choice?: unknown } | undefined;

        const defectProb = boundedJudgmentNumber(defectAns, 'noul', 1);
        const qualityScore = boundedJudgmentNumber(qualityAns, 'score', 3);
        const choice = recAns?.choice;
        if (defectProb === null || qualityScore === null ||
            (choice !== 'APPROVE' && choice !== 'REGENERATE' && choice !== 'MANUAL_REVIEW')) {
            return { passed: false, qualityScore: 0, defectDetected: false,
                recommendation: 'MANUAL_REVIEW', reason: 'Visual quality assessment is unavailable. Review the asset.' };
        }

        const defectDetected = defectProb >= 0.65;
        const passed = !defectDetected && qualityScore >= 1 && choice === 'APPROVE';

        return {
            passed,
            qualityScore,
            defectDetected,
            recommendation: defectDetected ? 'REGENERATE' : choice,
            reason: defectDetected
                ? `Defect detected with ${(defectProb * 100).toFixed(0)}% probability.`
                : `Aesthetic quality score: ${qualityScore}/3 (${choice}).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'visual quality inspection judgment', "judgeVisualQualityInspection");
        return fallbackVerdict();
    }
}

// ---------------------------------------------------------------------------
// Judgment 33: soft brand aesthetic & vibe alignment (Domain: Art Dept / Brand)
// ---------------------------------------------------------------------------

export interface SoftBrandEvaluationInput {
    assetTitle: string;
    descriptionOrLabels: string;
    brandVibe: string;
    primaryColors: string[];
    forbiddenElements: string[];
}

export interface SoftBrandEvaluationVerdict {
    approved: boolean;
    vibeScore: number; // 0 to 3
    violationDetected: boolean;
    reason: string;
}

export async function judgeSoftBrandAestheticAlignment(
    input: SoftBrandEvaluationInput
): Promise<SoftBrandEvaluationVerdict> {
    const fallbackVerdict = (): SoftBrandEvaluationVerdict => {
        const text = `${input.assetTitle} ${input.descriptionOrLabels}`.toLowerCase();
        const forbiddenHit = input.forbiddenElements.some((elem) => elem && text.includes(elem.toLowerCase()));
        return {
            approved: !forbiddenHit,
            vibeScore: forbiddenHit ? 0 : 2,
            violationDetected: forbiddenHit,
            reason: forbiddenHit
                ? 'Forbidden element keyword detected in asset text.'
                : 'Deterministic baseline brand approval.',
        };
    };

    if (fallbackVerdict().violationDetected || !judgmentsAvailable("judgeSoftBrandAestheticAlignment")) {
        return fallbackVerdict();
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { brandEvaluationInput: input },
            questions: {
                violation_detected: {
                    type: 'noul' as const,
                    instructions:
                        `Does this asset description or label set violate any of the artist's forbidden brand elements (${input.forbiddenElements.join(', ') || 'none specified'})? ` +
                        'Answer 1.0 (True) if a forbidden element is present; 0.0 (False) if compliant.',
                },
                vibe_score: {
                    type: 'score' as const,
                    instructions:
                        `Rate how authentically this creative matches the artist's brand aesthetic and vibe ("${input.brandVibe || 'Authentic Indie'}"). ` +
                        '0 = jarring mismatch/off-brand, 1 = neutral/generic, 2 = well-aligned with artist identity, 3 = signature brand aesthetic embodiment.',
                    criteria: ['Jarring off-brand mismatch.', 'Neutral or generic.', 'Well aligned with artist identity.', 'Signature brand aesthetic.'],
                },
            },
        });

        const ans = result.data?.answers;
        const violAns = ans?.violation_detected as { noul?: unknown } | undefined;
        const vibeAns = ans?.vibe_score as { score?: unknown } | undefined;

        const violProb = boundedJudgmentNumber(violAns, 'noul', 1);
        const vibeScore = boundedJudgmentNumber(vibeAns, 'score', 3);
        if (violProb === null || vibeScore === null) {
            return { approved: false, vibeScore: 0, violationDetected: false,
                reason: 'Brand assessment is unavailable. Review the creative against the artist brief.' };
        }

        const violationDetected = violProb >= 0.70;
        const approved = !violationDetected && vibeScore >= 1;

        return {
            approved,
            vibeScore,
            violationDetected,
            reason: violationDetected
                ? `Violates artist forbidden brand elements (${(violProb * 100).toFixed(0)}% confidence).`
                : vibeScore < 1
                ? 'Creative mood deviates significantly from artist brand identity.'
                : `Creative aligns with artist vibe (score ${vibeScore}/3).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'soft brand aesthetic alignment judgment', "judgeSoftBrandAestheticAlignment");
        return fallbackVerdict();
    }
}

// ---------------------------------------------------------------------------
// Judgment 34: expense receipt & asset capitalization (Domain: Finance)
// ---------------------------------------------------------------------------

export type MusicExpenseCategory =
    | 'STUDIO_RENTAL'
    | 'TOURING_TRAVEL'
    | 'EQUIPMENT_GEAR'
    | 'MARKETING_PROMO'
    | 'LEGAL_PROFESSIONAL'
    | 'MERCHANDISE_INVENTORY'
    | 'OTHER';

export interface ReceiptDataInput {
    vendor: string;
    amountCents: number;
    description: string;
}

export interface ReceiptDataVerdict {
    category: MusicExpenseCategory;
    isCapitalAsset: boolean;
    confidence: number;
    taxNotes: string;
}
