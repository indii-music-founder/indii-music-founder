// Part 5 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { boundedConfidenceValue, judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import type { MusicExpenseCategory, ReceiptDataInput, ReceiptDataVerdict } from '@/config/typesafeJudgments/part04';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

export async function judgeReceiptDataVerification(
    input: ReceiptDataInput
): Promise<ReceiptDataVerdict> {
    const fallbackVerdict = (): ReceiptDataVerdict => {
        const text = `${input.vendor} ${input.description}`.toLowerCase();
        let cat: MusicExpenseCategory = 'OTHER';
        if (text.includes('guitar') || text.includes('mic') || text.includes('synth') || text.includes('gear') || text.includes('interface') || text.includes('speaker') || text.includes('pedal')) cat = 'EQUIPMENT_GEAR';
        else if (text.includes('studio') || text.includes('recording') || text.includes('session') || text.includes('mix') || text.includes('master')) cat = 'STUDIO_RENTAL';
        else if (text.includes('flight') || text.includes('hotel') || text.includes('uber') || text.includes('gas') || text.includes('tour')) cat = 'TOURING_TRAVEL';
        else if (text.includes('ad') || text.includes('facebook') || text.includes('meta') || text.includes('promo') || text.includes('pr')) cat = 'MARKETING_PROMO';
        else if (text.includes('law') || text.includes('legal') || text.includes('attorney') || text.includes('cpa')) cat = 'LEGAL_PROFESSIONAL';
        else if (text.includes('shirt') || text.includes('vinyl') || text.includes('merch') || text.includes('hoodie')) cat = 'MERCHANDISE_INVENTORY';

        const isCapital = input.amountCents >= 250_000 && cat === 'EQUIPMENT_GEAR';
        return {
            category: cat,
            isCapitalAsset: isCapital,
            confidence: 0.7,
            taxNotes: isCapital ? 'Section 179 capital property (> $2,500).' : 'Deductible business expense (Schedule C).',
        };
    };

    if (!judgmentsAvailable("judgeReceiptDataVerification")) {
        return fallbackVerdict();
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { receiptInput: input },
            questions: {
                category: {
                    type: 'choice' as const,
                    instructions:
                        'Categorize this music business expense into the most appropriate tax accounting category: ' +
                        'STUDIO_RENTAL, TOURING_TRAVEL, EQUIPMENT_GEAR, MARKETING_PROMO, LEGAL_PROFESSIONAL, MERCHANDISE_INVENTORY, or OTHER.',
                    criteria: {
                        STUDIO_RENTAL: 'Recording studio time, rehearsal room rental, tracking and mastering sessions.',
                        TOURING_TRAVEL: 'Hotels, airlines, rental vans, fuel, and travel per-diem while on tour.',
                        EQUIPMENT_GEAR: 'Instruments, studio monitors, audio interfaces, microphones, and production hardware.',
                        MARKETING_PROMO: 'Social media ads, publicist retainers, playlist pitching campaigns, and promotional assets.',
                        LEGAL_PROFESSIONAL: 'Music attorney fees, trademark registration, accountant fees, and copyright filings.',
                        MERCHANDISE_INVENTORY: 'Apparel manufacturing, vinyl pressing runs, CD fabrication, and tour merch inventory.',
                        OTHER: 'Miscellaneous general operating expenditures.',
                    },
                },
                is_capital: {
                    type: 'noul' as const,
                    instructions:
                        'Under IRS regulations, is this purchase durable equipment or hardware costing over $2,500 that must be capitalized or depreciated (Section 179)? ' +
                        'Answer 1.0 (True) if capital asset; 0.0 (False) if routine deductible operating expense.',
                },
            },
        });

        const ans = result.data?.answers;
        const catAns = ans?.category as { choice?: unknown; confidence?: unknown } | undefined;
        const choice = catAns?.choice;
        const capProb = boundedJudgmentNumber(ans?.is_capital, 'noul', 1);
        const confidence = catAns?.confidence;
        if (typeof confidence !== 'number' || !Number.isFinite(confidence) || confidence < 0 || confidence > 1 ||
            capProb === null || (choice !== 'STUDIO_RENTAL' && choice !== 'TOURING_TRAVEL' &&
            choice !== 'EQUIPMENT_GEAR' && choice !== 'MARKETING_PROMO' && choice !== 'LEGAL_PROFESSIONAL' &&
            choice !== 'MERCHANDISE_INVENTORY' && choice !== 'OTHER')) {
            return { category: 'OTHER', isCapitalAsset: false, confidence: 0,
                taxNotes: 'Receipt classification is unavailable. Review its category and tax treatment.' };
        }
        const isCapital = capProb >= 0.60;

        return {
            category: choice,
            isCapitalAsset: isCapital,
            confidence,
            taxNotes: isCapital
                ? 'Potential capital asset. Review applicable tax treatment with supporting records.'
                : 'Proposed operating expense classification. Review business purpose and applicable tax treatment.',
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'receipt data verification judgment', "judgeReceiptDataVerification");
        return fallbackVerdict();
    }
}

// ---------------------------------------------------------------------------
// Judgment 35: royalty statement anomaly & clawback triage (Domain: Finance)
// ---------------------------------------------------------------------------

export type StatementAnomalyType =
    | 'BOT_STREAM_SPIKE'
    | 'DSP_CLAWBACK'
    | 'RATE_COMPRESSION'
    | 'CATALOG_METADATA_MISMATCH'
    | 'ORGANIC_VIRAL_SURGE';

export interface StatementAnomalyInput {
    trackTitle: string;
    isrc?: string;
    platform: string;
    territory: string;
    streams: number;
    revenueUsd: number;
    historicalAverageRevenueUsd?: number;
    flagReason: string;
}

export interface StatementAnomalyVerdict {
    classification: StatementAnomalyType;
    fraudRiskScore: number; // 0 to 3
    actionRecommended: 'INVESTIGATE' | 'DISPUTE' | 'ACCEPT_SURGE' | 'RECONCILE_METADATA';
    summary: string;
}

export async function judgeStatementAnomalyTriage(
    input: StatementAnomalyInput
): Promise<StatementAnomalyVerdict> {
    const fallbackVerdict = (): StatementAnomalyVerdict => {
        if (input.revenueUsd < 0) {
            return {
                classification: 'DSP_CLAWBACK',
                fraudRiskScore: 1,
                actionRecommended: 'DISPUTE',
                summary: 'Negative earnings row detected — distributor audit clawback or refund.',
            };
        }
        if (input.streams > 10_000 && input.revenueUsd < 5) {
            return {
                classification: 'BOT_STREAM_SPIKE',
                fraudRiskScore: 3,
                actionRecommended: 'INVESTIGATE',
                summary: 'High stream volume with near-zero payout — potential botting hazard.',
            };
        }
        return {
            classification: 'ORGANIC_VIRAL_SURGE',
            fraudRiskScore: 0,
            actionRecommended: 'ACCEPT_SURGE',
            summary: 'High streaming activity consistent with organic momentum.',
        };
    };

    if (!judgmentsAvailable("judgeStatementAnomalyTriage")) {
        return fallbackVerdict();
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { anomalyInput: input },
            questions: {
                classification: {
                    type: 'choice' as const,
                    instructions:
                        'Diagnose the root cause of this financial royalty statement anomaly: ' +
                        'BOT_STREAM_SPIKE (artificial stream inflation), DSP_CLAWBACK (negative earnings reversal), ' +
                        'RATE_COMPRESSION (sudden per-stream payout drop), CATALOG_METADATA_MISMATCH (unrecognized ISRC or title), ' +
                        'or ORGANIC_VIRAL_SURGE (genuine listener influx).',
                    criteria: {
                        BOT_STREAM_SPIKE: 'Spike in stream volume without corresponding engagement, originating from known bot territories.',
                        DSP_CLAWBACK: 'Negative royalty settlement indicating refund or DSP audit deduction.',
                        RATE_COMPRESSION: 'Effective payout per stream fell far below platform standard rate.',
                        CATALOG_METADATA_MISMATCH: 'Line item cannot be resolved against artist catalog metadata.',
                        ORGANIC_VIRAL_SURGE: 'Natural viral growth from playlist placements or social media momentum.',
                    },
                },
                fraud_risk: {
                    type: 'score' as const,
                    instructions:
                        'Score the platform/distributor takedown or strike risk on a 0 to 3 scale: ' +
                        '0 = safe/organic, 1 = minor clawback, 2 = elevated warning, 3 = severe takedown hazard.',
                    criteria: ['Safe organic activity.', 'Minor clawback risk.', 'Elevated warning risk.', 'Severe takedown hazard.'],
                },
                action: {
                    type: 'choice' as const,
                    instructions:
                        'Select the recommended operational action for the artist: ' +
                        'INVESTIGATE, DISPUTE, ACCEPT_SURGE, or RECONCILE_METADATA.',
                    criteria: {
                        INVESTIGATE: 'Halt payout allocations pending manual review of DSP traffic sources.',
                        DISPUTE: 'File formal statement inquiry with distributor regarding unexpected deduction.',
                        ACCEPT_SURGE: 'Recognize revenue and credit marketing team for viral momentum.',
                        RECONCILE_METADATA: 'Map unlinked ISRC to canonical track in catalog.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const allowedClassifications: readonly StatementAnomalyType[] = [
            'BOT_STREAM_SPIKE',
            'DSP_CLAWBACK',
            'RATE_COMPRESSION',
            'CATALOG_METADATA_MISMATCH',
            'ORGANIC_VIRAL_SURGE',
        ];
        const allowedActions = ['INVESTIGATE', 'DISPUTE', 'ACCEPT_SURGE', 'RECONCILE_METADATA'] as const;

        const classification = whitelistedChoice(ans?.classification, allowedClassifications);
        const fraudRiskScore = boundedJudgmentNumber(ans?.fraud_risk, 'score', 3);
        const actionRecommended = whitelistedChoice(ans?.action, allowedActions);
        if (classification === null || fraudRiskScore === null || actionRecommended === null) {
            return fallbackVerdict();
        }

        return {
            classification,
            fraudRiskScore,
            actionRecommended,
            summary: `Jev triage: ${classification} (Risk ${fraudRiskScore}/3, Action: ${actionRecommended}).`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'statement anomaly triage judgment', "judgeStatementAnomalyTriage");
        return fallbackVerdict();
    }
}

// ---------------------------------------------------------------------------
// Judgment 36: next best module / action prediction (Domain: Core UX / Shell)
// ---------------------------------------------------------------------------

export type IndiiModuleTarget =
    | 'creative'
    | 'distribution'
    | 'marketing'
    | 'finance'
    | 'publicist'
    | 'dashboard'
    | 'social';

export interface ArtistWorkflowContext {
    currentModule: string;
    recentAction?: string;
    unreleasedTrackCount: number;
    hasActiveCampaign: boolean;
    pendingSplitCount: number;
    hasUnreadStatements: boolean;
}

export interface NextBestActionVerdict {
    nextModule: IndiiModuleTarget;
    callToAction: string;
    confidence: number;
    rationale: string;
}

export async function judgeNextBestAction(
    context: ArtistWorkflowContext
): Promise<NextBestActionVerdict> {
    const fallbackVerdict = (): NextBestActionVerdict => {
        if (context.pendingSplitCount > 0) {
            return {
                nextModule: 'finance',
                callToAction: 'Finalize pending collaborator split sheets',
                confidence: 0.85,
                rationale: 'Unfinalized splits block release distribution.',
            };
        }
        if (context.unreleasedTrackCount > 0) {
            return {
                nextModule: 'distribution',
                callToAction: 'Complete metadata and submit release to DSPs',
                confidence: 0.80,
                rationale: 'Unreleased mastered track ready for delivery.',
            };
        }
        return {
            nextModule: 'creative',
            callToAction: 'Generate promotional assets in Creative Studio',
            confidence: 0.70,
            rationale: 'Keep visual momentum active between release cycles.',
        };
    };

    if (!judgmentsAvailable("judgeNextBestAction")) {
        return fallbackVerdict();
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { artistContext: context },
            questions: {
                next_module: {
                    type: 'choice' as const,
                    instructions:
                        'Given the artist workflow context, choose the single highest-priority next module for the artist to work in: ' +
                        'creative, distribution, marketing, finance, publicist, dashboard, or social.',
                    criteria: {
                        creative: 'Design artwork, video visualizers, and merchandise mockups.',
                        distribution: 'Validate metadata and distribute unreleased tracks to Spotify and Apple Music.',
                        marketing: 'Build ad campaigns, drive pre-saves, and grow streaming audience.',
                        finance: 'Clear legal split sheets, review royalties, and manage revenue ledger.',
                        publicist: 'Pitch unreleased songs to verified playlist curators and music journalists.',
                        dashboard: 'Review overall health and metrics.',
                        social: 'Create social post schedules and engage fan community.',
                    },
                },
            },
        });

        const ctaMap: Record<IndiiModuleTarget, string> = {
            creative: 'Create visuals for your next release in Creative Studio',
            distribution: 'Distribute your finished music to DSPs',
            marketing: 'Launch audience growth campaigns in Marketing',
            finance: 'Review collaborator split contracts and revenue',
            publicist: 'Pitch your upcoming music to playlist curators',
            dashboard: 'View your release metrics and health dashboard',
            social: 'Manage social engagement and fan drops',
        };
        const allowedModules = Object.keys(ctaMap) as IndiiModuleTarget[];

        const ans = result.data?.answers;
        const modAns = ans?.next_module;
        const choice = whitelistedChoice(modAns, allowedModules);
        const conf = boundedConfidenceValue(modAns);
        if (choice === null || conf === null || conf < 0.5) {
            return fallbackVerdict();
        }

        return {
            nextModule: choice,
            callToAction: ctaMap[choice],
            confidence: conf,
            rationale: `System One predicted optimal workflow progression to ${choice}.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'next best action judgment', "judgeNextBestAction");
        return fallbackVerdict();
    }
}

// ---------------------------------------------------------------------------
// Judgment 37: artist career DNA profile synthesis (Domain: Core UX / Onboarding)
// ---------------------------------------------------------------------------

export type CareerArchetype =
    | 'SOLO_RELEASE_ARTIST'
    | 'BEATMAKER_PRODUCER'
    | 'TOURING_BAND'
    | 'BOUTIQUE_LABEL';

export type MonetizationFocus =
    | 'STREAMING_SOCIAL'
    | 'DIRECT_TO_FAN'
    | 'SYNC_LICENSING'
    | 'LIVE_TOURING';

export interface ArtistProfileInput {
    bioOrDescription: string;
    genres: string[];
    artistName?: string;
    externalLinks?: string[];
}

export interface ArtistCareerDNAVerdict {
    careerArchetype: CareerArchetype;
    monetizationFocus: MonetizationFocus;
    suggestedModules: IndiiModuleTarget[];
    identitySummary: string;
}

export async function judgeArtistCareerDNA(
    input: ArtistProfileInput
): Promise<ArtistCareerDNAVerdict> {
    const text = `${input.bioOrDescription} ${input.genres.join(' ')}`.toLowerCase();

    let archetype: CareerArchetype = 'SOLO_RELEASE_ARTIST';
    if (text.includes('producer') || text.includes('beats') || text.includes('beatmaker')) archetype = 'BEATMAKER_PRODUCER';
    else if (text.includes('band') || text.includes('tour') || text.includes('live shows')) archetype = 'TOURING_BAND';
    else if (text.includes('label') || text.includes('records') || text.includes('roster')) archetype = 'BOUTIQUE_LABEL';

    let focus: MonetizationFocus = 'STREAMING_SOCIAL';
    if (text.includes('merch') || text.includes('vinyl') || text.includes('patron')) focus = 'DIRECT_TO_FAN';
    else if (text.includes('sync') || text.includes('film') || text.includes('tv') || text.includes('licensing')) focus = 'SYNC_LICENSING';
    else if (text.includes('tour') || text.includes('concert') || text.includes('ticket')) focus = 'LIVE_TOURING';

    const defaultModules: Record<CareerArchetype, IndiiModuleTarget[]> = {
        SOLO_RELEASE_ARTIST: ['creative', 'distribution', 'marketing', 'publicist'],
        BEATMAKER_PRODUCER: ['finance', 'distribution', 'creative'],
        TOURING_BAND: ['marketing', 'finance', 'creative', 'social'],
        BOUTIQUE_LABEL: ['distribution', 'finance', 'marketing'],
    };

    if (!judgmentsAvailable("judgeArtistCareerDNA")) {
        return {
            careerArchetype: archetype,
            monetizationFocus: focus,
            suggestedModules: defaultModules[archetype],
            identitySummary: `Deterministic profile: ${archetype} focusing on ${focus}.`,
        };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: { profileInput: input },
            questions: {
                archetype: {
                    type: 'choice' as const,
                    instructions:
                        'Determine the artist primary career archetype based on their bio, genres, and background: ' +
                        'SOLO_RELEASE_ARTIST (solo vocalist/rapper/songwriter), BEATMAKER_PRODUCER (track producer and beat leasing), ' +
                        'TOURING_BAND (multi-member live performing group), or BOUTIQUE_LABEL (independent imprint or collective).',
                    criteria: {
                        SOLO_RELEASE_ARTIST: 'Solo performer releasing songs under their own name.',
                        BEATMAKER_PRODUCER: 'Producer creating instrumentals, beats, or producing for others.',
                        TOURING_BAND: 'Ensemble or band prioritizing live concerts, tours, and merch.',
                        BOUTIQUE_LABEL: 'Entity managing multiple artists or catalog rights.',
                    },
                },
                monetization: {
                    type: 'choice' as const,
                    instructions:
                        'Identify the primary monetization focus that will yield the fastest growth for this artist: ' +
                        'STREAMING_SOCIAL, DIRECT_TO_FAN, SYNC_LICENSING, or LIVE_TOURING.',
                    criteria: {
                        STREAMING_SOCIAL: 'Maximizing DSP plays, algorithm triggers, and short-form video sounds.',
                        DIRECT_TO_FAN: 'Selling physical vinyl, high-margin apparel, and VIP memberships.',
                        SYNC_LICENSING: 'Placing music in television, films, video games, and commercials.',
                        LIVE_TOURING: 'Selling concert tickets, festival appearances, and live performance fees.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const archAns = ans?.archetype as { choice?: unknown } | undefined;
        const monAns = ans?.monetization as { choice?: unknown } | undefined;

        const allowedArchetypes: readonly CareerArchetype[] = [
            'SOLO_RELEASE_ARTIST', 'BEATMAKER_PRODUCER', 'TOURING_BAND', 'BOUTIQUE_LABEL',
        ];
        const allowedFocuses: readonly MonetizationFocus[] = [
            'STREAMING_SOCIAL', 'DIRECT_TO_FAN', 'SYNC_LICENSING', 'LIVE_TOURING',
        ];
        const resolvedArch = whitelistedChoice(archAns, allowedArchetypes) ?? archetype;
        const resolvedMon = whitelistedChoice(monAns, allowedFocuses) ?? focus;

        return {
            careerArchetype: resolvedArch,
            monetizationFocus: resolvedMon,
            suggestedModules: defaultModules[resolvedArch] || defaultModules.SOLO_RELEASE_ARTIST,
            identitySummary: `System One synthesized ${resolvedArch} oriented toward ${resolvedMon}.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'artist career DNA judgment', "judgeArtistCareerDNA");
        return {
            careerArchetype: archetype,
            monetizationFocus: focus,
            suggestedModules: defaultModules[archetype],
            identitySummary: `Fallback profile: ${archetype} focusing on ${focus}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 38: Session Chunk Triage (consumer: Session Breakdown / ISSUE-1177 / Video Director)
// ---------------------------------------------------------------------------

export type ChunkTriageAction =
    | 'KEEP_PERFORMANCE'
    | 'KEEP_B_ROLL'
    | 'DISCARD_DEAD_TIME'
    | 'DISCARD_FALSE_START'
    | 'DISCARD_CAMERA_DROP';

export interface SessionChunkEvidence {
    chunkId: string;
    startTimeSeconds: number;
    endTimeSeconds: number;
    transcriptSnippet: string;
    cameraMotionEnergy: 'low' | 'moderate' | 'high' | 'erratic';
    audioClarityScore: number; // 0.0 - 1.0 from DSP
    matchingSongSection?: 'VERSE' | 'CHORUS' | 'BRIDGE' | 'OUTRO' | 'NONE';
}

export interface ChunkTriageVerdict {
    action: ChunkTriageAction;
    isUsable: boolean;
    visualHookEnergy: number; // 1 to 5
    rationale: string;
}

/**
 * TypeSafe System One (Jev) triage for raw long-form recording chunks:
 * Classifies whether a 3-10s clip is a valid performance take, b-roll, or dead time/false start/camera drop.
 */
export async function judgeSessionChunkTriage(
    evidence: SessionChunkEvidence
): Promise<ChunkTriageVerdict> {
    const isErratic = evidence.cameraMotionEnergy === 'erratic';
    const hasLyrics = Boolean(
        evidence.transcriptSnippet &&
        evidence.transcriptSnippet.trim().length > 3 &&
        evidence.matchingSongSection &&
        evidence.matchingSongSection !== 'NONE'
    );
    const lowClarity = evidence.audioClarityScore < 0.25;

    let fallbackAction: ChunkTriageAction = 'KEEP_PERFORMANCE';
    let fallbackUsable = true;
    let fallbackHook = 3;

    if (isErratic || lowClarity) {
        fallbackAction = 'DISCARD_CAMERA_DROP';
        fallbackUsable = false;
        fallbackHook = 1;
    } else if (hasLyrics) {
        fallbackAction = 'KEEP_PERFORMANCE';
        fallbackUsable = true;
        fallbackHook = evidence.matchingSongSection === 'CHORUS' ? 5 : 4;
    } else if (evidence.cameraMotionEnergy === 'low' && evidence.audioClarityScore >= 0.4) {
        fallbackAction = 'KEEP_B_ROLL';
        fallbackUsable = true;
        fallbackHook = 3;
    } else {
        fallbackAction = 'DISCARD_DEAD_TIME';
        fallbackUsable = false;
        fallbackHook = 1;
    }

    if (!judgmentsAvailable("judgeSessionChunkTriage")) {
        return {
            action: fallbackAction,
            isUsable: fallbackUsable,
            visualHookEnergy: fallbackHook,
            rationale: `Deterministic DSP baseline: classified as ${fallbackAction}.`,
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
                chunkId: evidence.chunkId,
                durationSeconds: Math.max(0, evidence.endTimeSeconds - evidence.startTimeSeconds),
                transcriptSnippet: evidence.transcriptSnippet.slice(0, 300),
                cameraMotion: evidence.cameraMotionEnergy,
                audioClarity: Math.round(evidence.audioClarityScore * 100),
                songSection: evidence.matchingSongSection || 'NONE',
            },
            questions: {
                action: {
                    type: 'choice' as const,
                    instructions:
                        'A music video editor is cutting raw iPhone footage into a music video. ' +
                        'Choose the action for this video chunk: ' +
                        'KEEP_PERFORMANCE (artist singing/rapping in frame), ' +
                        'KEEP_B_ROLL (candid, instrument, or atmosphere shots), ' +
                        'DISCARD_DEAD_TIME (waiting, idle tuning, silence), ' +
                        'DISCARD_FALSE_START (restarted take, lyric flub), or ' +
                        'DISCARD_CAMERA_DROP (blurry, dropped phone, obscured lens).',
                    criteria: {
                        KEEP_PERFORMANCE: 'Active, deliberate vocal or instrumental performance matching the song.',
                        KEEP_B_ROLL: 'Visually compelling background or atmospheric cutaway without lyric lip-sync.',
                        DISCARD_DEAD_TIME: 'Musician idle, waiting for cue, checking messages, or tuning.',
                        DISCARD_FALSE_START: 'Musician starts performing but stops or stumbles within seconds.',
                        DISCARD_CAMERA_DROP: 'Wild camera swing, pocket darkness, obscured lens, or extreme motion blur.',
                    },
                },
                is_usable: {
                    type: 'noul' as const,
                    instructions: 'Is this video chunk visually and sonically stable enough to include in a finished artist video?',
                },
                hook_energy: {
                    type: 'score' as const,
                    instructions: 'Rate the visual and performance intensity of this clip across the ordered criteria levels from flat/static (lowest level) to peak charisma/energy (highest level).',
                    criteria: [
                        'Static, flat, unengaging or unusable.',
                        'Low energy background action.',
                        'Standard engaging performance or clean b-roll.',
                        'High energy, dynamic movement or intense vocal delivery.',
                        'Peak emotional or visual climax suitable for chorus drops.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const actAns = ans?.action as { choice?: unknown } | undefined;
        const usableAns = ans?.is_usable as { noul?: unknown } | number | undefined;
        const hookAns = ans?.hook_energy as { score?: unknown } | number | undefined;

        const choice = actAns?.choice;
        const resolvedAction = choice === 'KEEP_PERFORMANCE' || choice === 'KEEP_B_ROLL' ||
            choice === 'DISCARD_DEAD_TIME' || choice === 'DISCARD_FALSE_START' || choice === 'DISCARD_CAMERA_DROP'
            ? choice
            : fallbackAction;
        const usability = boundedJudgmentNumber(usableAns, 'noul', 1);
        const resolvedHook = oneIndexedScore(hookAns, fallbackHook);

        return {
            action: resolvedAction,
            isUsable: usability === null || usability === 0.5 ? fallbackUsable : usability > 0.5,
            visualHookEnergy: Math.max(1, Math.min(5, Math.round(resolvedHook) || fallbackHook)),
            rationale: `System One classified ${resolvedAction} with hook energy ${resolvedHook}.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'session chunk triage judgment', "judgeSessionChunkTriage");
        return {
            action: fallbackAction,
            isUsable: fallbackUsable,
            visualHookEnergy: fallbackHook,
            rationale: `Fallback baseline: ${fallbackAction}.`,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 39: Video Beat Cut Pacing (consumer: HyperFrames Compiler / ISSUE-1180)
// ---------------------------------------------------------------------------

export type CutFrequency =
    | 'CUT_ON_EVERY_BEAT'
    | 'CUT_ON_HALF_BAR'
    | 'CUT_ON_FULL_BAR'
    | 'HOLD_MULTI_BAR';

export type CutTransitionStyle =
    | 'HARD_CUT'
    | 'SMOOTH_CROSSFADE'
    | 'WHIP_PAN'
    | 'FLASH_CUT';

export interface BeatCutPacingInput {
    tempoBpm: number;
    genre: string;
    songSection: 'INTRO' | 'VERSE' | 'PRE_CHORUS' | 'CHORUS' | 'BRIDGE' | 'DROP' | 'OUTRO';
    energyLevel: 'ambient' | 'moderate' | 'high' | 'frenetic';
}

export interface BeatCutPacingVerdict {
    cutFrequency: CutFrequency;
    transitionStyle: CutTransitionStyle;
    snapToTransients: boolean;
    recommendedBeatsPerCut: number;
}

/**
 * TypeSafe System One (Jev) resolution of video editing rhythm:
 * Computes how fast to cut between performance clips and b-roll according to song tempo and energy.
 */
export async function judgeVideoBeatCutPacing(
    input: BeatCutPacingInput
): Promise<BeatCutPacingVerdict> {
    const isHighEnergy = input.energyLevel === 'high' || input.energyLevel === 'frenetic' || input.songSection === 'CHORUS' || input.songSection === 'DROP';
    const isFast = input.tempoBpm >= 125;

    let fallbackFrequency: CutFrequency = 'CUT_ON_FULL_BAR';
    let fallbackStyle: CutTransitionStyle = 'HARD_CUT';
    let fallbackSnap = true;
    let fallbackBeats = 4;

    if (isHighEnergy && isFast) {
        fallbackFrequency = 'CUT_ON_HALF_BAR';
        fallbackStyle = input.energyLevel === 'frenetic' ? 'FLASH_CUT' : 'HARD_CUT';
        fallbackSnap = true;
        fallbackBeats = 2;
    } else if (input.energyLevel === 'ambient' || input.songSection === 'INTRO') {
        fallbackFrequency = 'HOLD_MULTI_BAR';
        fallbackStyle = 'SMOOTH_CROSSFADE';
        fallbackSnap = false;
        fallbackBeats = 8;
    }

    if (!judgmentsAvailable("judgeVideoBeatCutPacing")) {
        return {
            cutFrequency: fallbackFrequency,
            transitionStyle: fallbackStyle,
            snapToTransients: fallbackSnap,
            recommendedBeatsPerCut: fallbackBeats,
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
                bpm: input.tempoBpm,
                genre: input.genre,
                section: input.songSection,
                energy: input.energyLevel,
            },
            questions: {
                cut_frequency: {
                    type: 'choice' as const,
                    instructions:
                        'Select the editing cut cadence for this music video section: ' +
                        'CUT_ON_EVERY_BEAT (rapid-fire montages), ' +
                        'CUT_ON_HALF_BAR (dynamic 2-beat cuts), ' +
                        'CUT_ON_FULL_BAR (standard 4-beat measure cuts), or ' +
                        'HOLD_MULTI_BAR (cinematic wide holds for 8+ beats).',
                    criteria: {
                        CUT_ON_EVERY_BEAT: 'Ultra-fast cuts synchronized to every quarter-note beat or snare roll.',
                        CUT_ON_HALF_BAR: 'Fast pacing cutting every two beats during active hooks or verses.',
                        CUT_ON_FULL_BAR: 'Standard musical cut on the downbeat of each measure (4 beats in 4/4).',
                        HOLD_MULTI_BAR: 'Long sustained shot holding across multiple bars for emotional atmosphere.',
                    },
                },
                transition_style: {
                    type: 'choice' as const,
                    instructions: 'Select the optimal visual transition: HARD_CUT, SMOOTH_CROSSFADE, WHIP_PAN, or FLASH_CUT.',
                    criteria: {
                        HARD_CUT: 'Instant frame cut on the musical transient.',
                        SMOOTH_CROSSFADE: 'Soft dissolution between takes for ambient or ballad textures.',
                        WHIP_PAN: 'Fast motion blur camera whip connecting dynamic camera movements.',
                        FLASH_CUT: 'Single-frame white/color flash on explosive drum impacts.',
                    },
                },
                snap_transients: {
                    type: 'noul' as const,
                    instructions: 'Should cuts strictly lock to drum transients and vocal onsets rather than exact geometric grid divisions?',
                },
            },
        });

        const ans = result.data?.answers;
        const freqAns = ans?.cut_frequency as { choice?: unknown } | undefined;
        const styleAns = ans?.transition_style as { choice?: unknown } | undefined;
        const snapAns = ans?.snap_transients as { noul?: unknown } | number | undefined;

        const beatsMap: Record<CutFrequency, number> = {
            CUT_ON_EVERY_BEAT: 1,
            CUT_ON_HALF_BAR: 2,
            CUT_ON_FULL_BAR: 4,
            HOLD_MULTI_BAR: 8,
        };

        const frequency = freqAns?.choice;
        const resolvedFreq = typeof frequency === 'string' && Object.hasOwn(beatsMap, frequency)
            ? frequency as CutFrequency
            : fallbackFrequency;
        const style = styleAns?.choice;
        const resolvedStyle = style === 'HARD_CUT' || style === 'SMOOTH_CROSSFADE' ||
            style === 'WHIP_PAN' || style === 'FLASH_CUT' ? style : fallbackStyle;
        const snapProb = boundedJudgmentNumber(snapAns, 'noul', 1);

        return {
            cutFrequency: resolvedFreq,
            transitionStyle: resolvedStyle,
            snapToTransients: snapProb === null || snapProb === 0.5 ? fallbackSnap : snapProb > 0.5,
            recommendedBeatsPerCut: beatsMap[resolvedFreq] || fallbackBeats,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'video beat cut pacing judgment', "judgeVideoBeatCutPacing");
        return {
            cutFrequency: fallbackFrequency,
            transitionStyle: fallbackStyle,
            snapToTransients: fallbackSnap,
            recommendedBeatsPerCut: fallbackBeats,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 40: Lyric Visual Metaphor Synthesis (consumer: Creative Studio / Whisk)
// ---------------------------------------------------------------------------

export type MetaphorCategory =
    | 'LITERAL_SCENE'
    | 'POETIC_METAPHOR'
    | 'ABSTRACT_TEXTURE'
    | 'EMOTIONAL_PORTRAIT'
    | 'ENVIRONMENT_LANDSCAPE';

export interface LyricVisualPromptInput {
    lyricLine: string;
    artistAestheticVibe: string;
    genre: string;
}

export interface LyricVisualPromptVerdict {
    category: MetaphorCategory;
    avoidLiteralCliche: boolean;
    cinematicDensityScore: number; // 1 (minimal) to 5 (hyper-dense)
    suggestedVisualKeywords: string[];
}
