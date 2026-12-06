// Part 10 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';
import type { PromptActionabilityInput, PromptActionabilityVerdict } from '@/config/typesafeJudgments/part09';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

export async function judgePromptActionability(
    input: PromptActionabilityInput
): Promise<PromptActionabilityVerdict> {
    const text = input.promptText.trim();
    const words = text.split(/\s+/).filter(Boolean);

    const hasActionVerb = /\b(make|generate|create|build|render|design|calculate|draft|split|mix|master|pitch)\b/i.test(text);
    const hasDetail = words.length >= 8 || /\b(for|in|style|palette|bpm|resolution|format|ratio)\b/i.test(text);

    let fallbackScore = 2;
    if (words.length < 3) fallbackScore = 1;
    else if (words.length >= 12 && hasActionVerb) fallbackScore = 4;
    else if (words.length >= 20) fallbackScore = 5;
    else if (hasActionVerb && hasDetail) fallbackScore = 3;

    const missing: string[] = [];
    if (!text.toLowerCase().includes('dimension') && !text.toLowerCase().includes('ratio') && /video|cover|artwork/i.test(text)) {
        missing.push('aspect ratio or resolution');
    }
    if (!/mood|vibe|style|genre/i.test(text)) {
        missing.push('aesthetic style or musical vibe');
    }
    if (!/title|name|track/i.test(text) && /cover|pitch|release/i.test(text)) {
        missing.push('track or project title');
    }

    const isReady = fallbackScore >= 3 && hasActionVerb;
    const suggestedAug = missing.length > 0
        ? `Try adding ${missing.join(', ')} to get production-grade output immediately.`
        : 'Prompt has strong specificity and clear execution parameters.';

    if (!judgmentsAvailable("judgePromptActionability")) {
        return {
            specificityScore: fallbackScore,
            hasDeliverable: hasActionVerb,
            missingParameters: missing,
            suggestedAugmentation: suggestedAug,
            isReadyForExecution: isReady,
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
                prompt: text.slice(0, 500),
                domain: input.domainContext || 'general',
            },
            questions: {
                specificity: {
                    type: 'score' as const,
                    instructions: 'Rate the specificity and operational readiness of this prompt across the ordered criteria levels from vague (lowest level) to exhaustive production brief (highest level).',
                    criteria: [
                        'Single words or ambiguous concept with no constraints.',
                        'Mentions intent but misses format, aesthetic, and context.',
                        'Acceptable instruction with basic genre/deliverable.',
                        'Detailed instruction with clear stylistic boundaries.',
                        'Flawless comprehensive brief ready for zero-shot execution.',
                    ],
                },
                has_deliverable: {
                    type: 'noul' as const,
                    instructions: 'Does this message ask to produce a concrete tangible deliverable or file asset?',
                    criteria: {
                        true: 'Explicit request to generate, draft, or output an asset.',
                        false: 'Conversational question, feedback inquiry, or chat greeting.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const specAns = ans?.specificity as { score?: unknown } | number | undefined;
        const delAns = ans?.has_deliverable as { noul?: unknown } | undefined;

        const specScore = oneIndexedScore(specAns, fallbackScore);
        const delProb = boundedJudgmentNumber(delAns, 'noul', 1);
        const resolvedHasDeliverable = delProb !== null && delProb > 0.5;

        return {
            specificityScore: Math.min(5, Math.max(1, Math.round(specScore))),
            hasDeliverable: resolvedHasDeliverable,
            missingParameters: missing,
            suggestedAugmentation: suggestedAug,
            isReadyForExecution: specScore >= 3 && resolvedHasDeliverable,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'prompt actionability judgment', "judgePromptActionability");
        return {
            specificityScore: fallbackScore,
            hasDeliverable: hasActionVerb,
            missingParameters: missing,
            suggestedAugmentation: suggestedAug,
            isReadyForExecution: isReady,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 61: 1-Click Artist DNA & Brand Identity Synthesizer (Domain: Core UX / Onboarding)
// ---------------------------------------------------------------------------

export type ArtistCareerArchetype =
    | 'solo_vocalist'
    | 'producer_beatmaker'
    | 'indie_band'
    | 'electronic_dj'
    | 'hiphop_mc'
    | 'sync_composer'
    | 'diy_label_operator'
    | 'session_instrumentalist';

export type AestheticStyleTag =
    | 'retro_synthwave'
    | 'minimalist_modernist'
    | 'cyberpunk_futuristic'
    | 'editorial_futurist'
    | 'grungy_analog_lofi'
    | 'warm_organic_earthy'
    | 'high_gloss_glamour'
    | 'dark_moody_cinematic'
    | 'playful_y2k_pastel';

export interface ArtistDnaInput {
    bioSnippet: string;
    lyricsOrTrackTheme?: string;
    socialHandle?: string;
}

export interface ArtistDnaVerdict {
    archetype: ArtistCareerArchetype;
    aestheticStyle: AestheticStyleTag;
    careerMaturityScore: number; // 1 to 5
    monetizationFocus: 'direct_to_fan' | 'streaming_scale' | 'sync_licensing' | 'live_touring' | 'merch_apparel';
    recommendedHexPalette: string[];
    executiveSummary: string;
}

export async function judgeArtistDnaOnboarding(
    input: ArtistDnaInput
): Promise<ArtistDnaVerdict> {
    const raw = `${input.bioSnippet} ${input.lyricsOrTrackTheme || ''}`.toLowerCase();

    let archetype: ArtistCareerArchetype = 'solo_vocalist';
    if (raw.includes('dj') || raw.includes('club') || raw.includes('techno') || raw.includes('rave') || raw.includes('house')) {
        archetype = 'electronic_dj';
    } else if (raw.includes('beat') || raw.includes('producer') || raw.includes('fl studio') || raw.includes('ableton')) {
        archetype = 'producer_beatmaker';
    } else if (raw.includes('band') || raw.includes('guitar') || raw.includes('drummer') || raw.includes('bass player')) {
        archetype = 'indie_band';
    } else if (raw.includes('rap') || raw.includes('bars') || raw.includes('mc') || raw.includes('hip-hop') || raw.includes('trap')) {
        archetype = 'hiphop_mc';
    } else if (raw.includes('film') || raw.includes('cue') || raw.includes('tv') || raw.includes('game') || raw.includes('score')) {
        archetype = 'sync_composer';
    } else if (raw.includes('label') || raw.includes('imprint') || raw.includes('roster')) {
        archetype = 'diy_label_operator';
    }

    let aesthetic: AestheticStyleTag = 'dark_moody_cinematic';
    let palette = ['#0f172a', '#334155', '#64748b', '#38bdf8', '#f8fafc'];
    if (raw.includes('synth') || raw.includes('neon') || raw.includes('80s') || raw.includes('retro')) {
        aesthetic = 'retro_synthwave';
        palette = ['#1e1b4b', '#4338ca', '#ec4899', '#06b6d4', '#f43f5e'];
    } else if (raw.includes('minimal') || raw.includes('clean') || raw.includes('modern')) {
        aesthetic = 'minimalist_modernist';
        palette = ['#09090b', '#27272a', '#71717a', '#d4d4d8', '#ffffff'];
    } else if (raw.includes('cyberpunk')) {
        aesthetic = 'cyberpunk_futuristic';
        palette = ['#020617', '#10b981', '#06b6d4', '#d946ef', '#f0abfc'];
    } else if (raw.includes('future') || raw.includes('matrix')) {
        aesthetic = 'editorial_futurist';
        palette = ['#111827', '#374151', '#9ca3af', '#d1d5db', '#f9fafb'];
    } else if (raw.includes('lofi') || raw.includes('lo-fi') || raw.includes('analog') || raw.includes('tape')) {
        aesthetic = 'grungy_analog_lofi';
        palette = ['#292524', '#78716c', '#b45309', '#d97706', '#fef3c7'];
    } else if (raw.includes('organic') || raw.includes('folk') || raw.includes('acoustic') || raw.includes('earth')) {
        aesthetic = 'warm_organic_earthy';
        palette = ['#1c1917', '#44403c', '#15803d', '#a16207', '#fafaf9'];
    }

    let maturity = 2;
    if (raw.includes('grammy') || raw.includes('millions') || raw.includes('world tour') || raw.includes('gold')) {
        maturity = 5;
    } else if (raw.includes('tour') || raw.includes('signed') || raw.includes('album') || raw.includes('listeners')) {
        maturity = 3;
    }

    let focus: ArtistDnaVerdict['monetizationFocus'] = 'direct_to_fan';
    if (archetype === 'sync_composer') focus = 'sync_licensing';
    else if (archetype === 'electronic_dj' || archetype === 'indie_band') focus = 'live_touring';
    else if (maturity >= 4) focus = 'streaming_scale';

    const fallbackSummary = `Calibrated DNA for ${archetype.replace('_', ' ')} with ${aesthetic.replace(/_/g, ' ')} visual identity.`;
    const aestheticCriteria = {
        retro_synthwave: '80s retro, neon grid, sunset magenta/cyan, analog synths.',
        minimalist_modernist: 'Clean lines, monochromatic palette, high whitespace, typography focus.',
        editorial_futurist: 'Architectural future, restrained materials, editorial framing and clean light.',
        grungy_analog_lofi: 'Tape hiss texture, vintage sepia, thrift aesthetic, warm grit.',
        warm_organic_earthy: 'Natural woods, forest greens, folk warmth, acoustic authenticity.',
        high_gloss_glamour: 'Editorial luxury, crisp flash studio lighting, pop polish.',
        dark_moody_cinematic: 'Detroit streetlights, deep shadows, cinematic noir, atmospheric tension.',
        playful_y2k_pastel: 'Bubblegum pop, colorful playful pastel, nostalgic millennium aesthetic.',
        ...(raw.includes('cyberpunk') ? { cyberpunk_futuristic: 'The artist explicitly requested this style.' } : {}),
    };

    if (!judgmentsAvailable("judgeArtistDnaOnboarding")) {
        return {
            archetype,
            aestheticStyle: aesthetic,
            careerMaturityScore: maturity,
            monetizationFocus: focus,
            recommendedHexPalette: palette,
            executiveSummary: fallbackSummary,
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
                bio: input.bioSnippet.slice(0, 500),
                lyrics: (input.lyricsOrTrackTheme || '').slice(0, 300),
                social: input.socialHandle || '',
            },
            questions: {
                archetype_choice: {
                    type: 'choice' as const,
                    instructions: 'Select the primary artist identity archetype from this bio and musical context.',
                    criteria: {
                        solo_vocalist: 'Solo singer, songwriter, or vocal-driven front person.',
                        producer_beatmaker: 'Instrumental creator, sound designer, beat producer.',
                        indie_band: 'Collaborative ensemble with live instruments and group dynamic.',
                        electronic_dj: 'Electronic dance producer, DJ, club performer.',
                        hiphop_mc: 'Rapper, lyricist, trap/hip-hop artist.',
                        sync_composer: 'Composer scoring for television, film, ads, video games.',
                        diy_label_operator: 'Artist running independent imprint with multiple roster releases.',
                        session_instrumentalist: 'Musician playing instruments for hire on records.',
                    },
                },
                aesthetic_choice: {
                    type: 'choice' as const,
                    instructions: 'Select the optimal visual aesthetic style for this artist brand identity.',
                    criteria: aestheticCriteria,
                },
                maturity_score: {
                    type: 'score' as const,
                    instructions: 'Score artist career maturity across the ordered criteria levels from bedroom beginner (lowest level) to established headliner (highest level).',
                    criteria: [
                        'Day 1 creator with unreleased demos.',
                        'Emerging DIY artist with 1-2 singles released.',
                        'Active independent with regional buzz and regular releases.',
                        'Established artist with thousands of monthly listeners and tour dates.',
                        'National/international touring artist with substantial catalog revenue.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const arcAns = ans?.archetype_choice as { choice?: unknown } | undefined;
        const aesAns = ans?.aesthetic_choice as { choice?: unknown } | undefined;
        const matAns = ans?.maturity_score as { score?: unknown } | number | undefined;

        const allowedOnboardingArchetypes: readonly ArtistCareerArchetype[] = [
            'solo_vocalist',
            'producer_beatmaker',
            'indie_band',
            'electronic_dj',
            'hiphop_mc',
            'sync_composer',
            'diy_label_operator',
            'session_instrumentalist',
        ];
        const resolvedArchetype = whitelistedChoice(arcAns, allowedOnboardingArchetypes) ?? archetype;
        const resolvedAesthetic = whitelistedChoice(aesAns, Object.keys(aestheticCriteria) as AestheticStyleTag[]) ?? aesthetic;
        const rawMat = oneIndexedScore(matAns, maturity);

        return {
            archetype: resolvedArchetype,
            aestheticStyle: resolvedAesthetic,
            careerMaturityScore: Math.min(5, Math.max(1, Math.round(rawMat))),
            monetizationFocus: focus,
            recommendedHexPalette: palette,
            executiveSummary: `System One synthesized artist profile: ${resolvedArchetype} with ${resolvedAesthetic} styling.`,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'artist DNA onboarding judgment', "judgeArtistDnaOnboarding");
        return {
            archetype,
            aestheticStyle: aesthetic,
            careerMaturityScore: maturity,
            monetizationFocus: focus,
            recommendedHexPalette: palette,
            executiveSummary: fallbackSummary,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 62: Stem Separation Acoustic Purity Inspector (Domain: Audio Engineering)
// ---------------------------------------------------------------------------

export interface StemPurityInput {
    stemType: 'vocals' | 'drums' | 'bass' | 'other';
    bleedDb: number; // dB of adjacent stem bleed (e.g. -28 dB is clean, -10 dB is heavy bleed)
    signalToDistortionDb: number; // SDR in dB (e.g. 14 dB is high fidelity, 4 dB has heavy artifacts)
    hasVocalArtifacts?: boolean;
}

export interface StemPurityVerdict {
    purityScore: number; // 1 to 5
    isRemixReady: boolean;
    hasSeverePhaseCancellation: boolean;
    recommendedRemedy: string;
}

export async function judgeStemSeparationAcousticPurity(
    input: StemPurityInput
): Promise<StemPurityVerdict> {
    const isCleanBleed = input.bleedDb <= -22;
    const isHighSdr = input.signalToDistortionDb >= 11;
    const isSeverePhase = input.signalToDistortionDb < 6 || input.bleedDb > -14;

    let fallbackScore = 3;
    if (isCleanBleed && isHighSdr && !input.hasVocalArtifacts) fallbackScore = 5;
    else if (isCleanBleed || isHighSdr) fallbackScore = 4;
    else if (isSeverePhase) fallbackScore = 1;
    else fallbackScore = 2;

    let remedy = 'Stem separation is studio pristine and ready for spatial remixing.';
    if (fallbackScore <= 2) {
        remedy = `High bleed detected (${input.bleedDb} dB). Apply high-pass filter or run secondary phase-aligned automated de-bleed pass.`;
    } else if (fallbackScore <= 3) {
        remedy = 'Acceptable for background backing tracks; minor chirping artifacts in high frequencies.';
    }

    if (!judgmentsAvailable("judgeStemSeparationAcousticPurity")) {
        return {
            purityScore: fallbackScore,
            isRemixReady: fallbackScore >= 3 && !isSeverePhase,
            hasSeverePhaseCancellation: isSeverePhase,
            recommendedRemedy: remedy,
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
                stemType: input.stemType,
                bleedDb: input.bleedDb,
                sdrDb: input.signalToDistortionDb,
                artifacts: input.hasVocalArtifacts || false,
            },
            questions: {
                purity_rating: {
                    type: 'score' as const,
                    instructions: 'Rate stem acoustic purity and phase integrity across the ordered criteria levels from garbled (lowest level) to isolated studio master (highest level).',
                    criteria: [
                        'Heavy phase cancellation, watery artifacts, severe crosstalk bleed.',
                        'Audible digital chirping and noticeable spill from other instruments.',
                        'Functional stem suitable for casual remixing with minor EQ required.',
                        'High fidelity isolation with minimal imperceptible bleed.',
                        'Commercial studio grade isolation ready for Dolby Atmos stems.',
                    ],
                },
                severe_phase_hazard: {
                    type: 'noul' as const,
                    instructions: 'Does this stem exhibit severe phase cancellation that causes frequency comb filtering when summed?',
                    criteria: {
                        true: 'Severe destructive phase interference detected.',
                        false: 'Stem sums coherently with master mix without severe phase cancellation.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const purAns = ans?.purity_rating as { score?: unknown } | number | undefined;
        const phsAns = ans?.severe_phase_hazard as { noul?: unknown } | undefined;

        const resolvedScore = oneIndexedScore(purAns, fallbackScore);
        const phaseProb = boundedJudgmentNumber(phsAns, 'noul', 1);
        const finalSeverePhase = isSeverePhase || phaseProb === null || phaseProb >= 0.5;

        return {
            purityScore: Math.min(5, Math.max(1, Math.round(resolvedScore))),
            isRemixReady: resolvedScore >= 3 && !finalSeverePhase,
            hasSeverePhaseCancellation: finalSeverePhase,
            recommendedRemedy: remedy,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'stem separation acoustic purity judgment', "judgeStemSeparationAcousticPurity");
        return {
            purityScore: fallbackScore,
            isRemixReady: fallbackScore >= 3 && !isSeverePhase,
            hasSeverePhaseCancellation: isSeverePhase,
            recommendedRemedy: remedy,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 63: Advance Recoupment Run Rate (Domain: Finance & Legal)
// ---------------------------------------------------------------------------

export interface ContractRecoupmentInput {
    advanceAmount: number;
    recoupedAmount: number;
    monthlyStreamingNetRevenue: number;
    /** Retained for caller compatibility; a release date does not establish when a contract term began. */
    monthsSinceRelease: number;
    /** Retained for caller compatibility; term length alone cannot determine recoupment risk. */
    contractTermMonths?: number;
}

export interface ContractRecoupmentVerdict {
    status: 'ADVANCE_COVERED' | 'RUN_RATE_AVAILABLE' | 'NO_CURRENT_STREAMING_RUN_RATE';
    /** Straight-line streaming-only scenario; null means no finite projection. */
    monthsToCoverRemainingAdvanceAtCurrentRate: number | null;
    projectionNote: string;
}

export async function judgeContractRecoupmentPace(
    input: ContractRecoupmentInput
): Promise<ContractRecoupmentVerdict> {
    const { advanceAmount, recoupedAmount, monthlyStreamingNetRevenue, monthsSinceRelease, contractTermMonths } = input;
    if (
        !Number.isFinite(advanceAmount) || advanceAmount < 0 ||
        !Number.isFinite(recoupedAmount) || recoupedAmount < 0 ||
        !Number.isFinite(monthlyStreamingNetRevenue) ||
        !Number.isFinite(monthsSinceRelease) || monthsSinceRelease < 0 ||
        (contractTermMonths !== undefined && (!Number.isFinite(contractTermMonths) || contractTermMonths <= 0))
    ) {
        throw new RangeError('Recoupment inputs must be finite, advances and elapsed months non-negative, and contract terms positive.');
    }

    const remainingAdvance = Math.max(0, advanceAmount - recoupedAmount);
    if (remainingAdvance === 0) {
        return {
            status: 'ADVANCE_COVERED',
            monthsToCoverRemainingAdvanceAtCurrentRate: 0,
            projectionNote: 'The recorded recoupment covers the advance. Check the contract ledger for other recoupable costs before treating royalties as payable.',
        };
    }

    // A model cannot infer contract terms or industry norms from these four numbers.
    // Only calculate the scenario where this entire monthly streaming net remains available for recoupment.
    const monthsAtCurrentRate = monthlyStreamingNetRevenue > 0
        ? Math.ceil(remainingAdvance / monthlyStreamingNetRevenue)
        : null;
    if (monthsAtCurrentRate === null || !Number.isFinite(monthsAtCurrentRate)) {
        return {
            status: 'NO_CURRENT_STREAMING_RUN_RATE',
            monthsToCoverRemainingAdvanceAtCurrentRate: null,
            projectionNote: 'No finite streaming-only projection is available at the current monthly net rate. Other revenue, costs, and contract terms are not assessed.',
        };
    }

    return {
        status: 'RUN_RATE_AVAILABLE',
        monthsToCoverRemainingAdvanceAtCurrentRate: monthsAtCurrentRate,
        projectionNote: `If the entire current monthly net streaming amount remains available for recoupment, the remaining advance would take ${monthsAtCurrentRate} months to cover. Other revenue, costs, and contract terms are not assessed.`,
    };
}

// ---------------------------------------------------------------------------
// Judgment 64: Direct-to-Fan Email Subject Line Copy Review (Domain: Marketing)
// ---------------------------------------------------------------------------

export interface EmailSubjectInput {
    subjectLine: string;
    campaignType: 'MERCH_DROP' | 'TOUR_ANNOUNCEMENT' | 'SINGLE_RELEASE' | 'EXCLUSIVE_CONTENT';
}

export interface EmailSubjectVerdict {
    copyQualityScore: number; // 1 to 5; qualitative copy review, not an open-rate estimate
    hasSpamStyleSignal: boolean;
    urgencyLevel: 'HEALTHY_ANTICIPATION' | 'OVERHYPED_SPAMMY' | 'PASSIVE_BLAND';
    suggestedSubjectLine: string;
}

export async function judgeDirectToFanEmailSubjectLine(
    input: EmailSubjectInput
): Promise<EmailSubjectVerdict> {
    const text = input.subjectLine.trim();

    const isAllCaps = text.length > 5 && text === text.toUpperCase();
    const spamWordMatch = /\b(free|act now|limited time|guaranteed|winner|urgent|buy now)\b|\$\$\$|100%/i.test(text);
    const hasSpamRisk = isAllCaps || spamWordMatch;

    let urgency: EmailSubjectVerdict['urgencyLevel'] = 'HEALTHY_ANTICIPATION';
    if (hasSpamRisk) urgency = 'OVERHYPED_SPAMMY';
    else if (text.length < 15 || !/new|drop|tonight|live|presave|ticket|vinyl/i.test(text)) urgency = 'PASSIVE_BLAND';

    let fallbackScore = 3;
    if (hasSpamRisk) {
        fallbackScore = 1;
    } else if (urgency === 'HEALTHY_ANTICIPATION' && text.length >= 25 && text.length <= 60) {
        fallbackScore = 5;
    } else if (urgency === 'PASSIVE_BLAND') {
        fallbackScore = 2;
    }

    const safeSuggestion = {
        MERCH_DROP: 'New merch is here',
        TOUR_ANNOUNCEMENT: 'New tour dates are here',
        SINGLE_RELEASE: 'Listen to the new single',
        EXCLUSIVE_CONTENT: 'An update for you',
    }[input.campaignType];
    const suggestion = hasSpamRisk ? safeSuggestion : text;

    if (!judgmentsAvailable("judgeDirectToFanEmailSubjectLine")) {
        return {
            copyQualityScore: fallbackScore,
            hasSpamStyleSignal: hasSpamRisk,
            urgencyLevel: urgency,
            suggestedSubjectLine: suggestion,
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
                subject: text.slice(0, 150),
                type: input.campaignType,
            },
            questions: {
                copy_quality: {
                    type: 'score' as const,
                    instructions: 'Rate the clarity and appeal of this subject line as copy. Do not predict open rates or email deliverability.',
                    criteria: [
                        'Confusing or pressuring copy.',
                        'Generic copy with little useful detail.',
                        'Clear, serviceable notification.',
                        'Specific, engaging artist-to-fan voice.',
                        'Especially clear and engaging copy.',
                    ],
                },
                spam_style_signal: {
                    type: 'noul' as const,
                    instructions: 'Does this subject line use obvious spam-style formatting or pressure language? Assess text only, not ISP filtering.',
                    criteria: {
                        true: 'Uses all caps, excessive punctuation, or pressure language.',
                        false: 'Does not show those text patterns.',
                    },
                },
            },
        });

        const ans = result.data?.answers;
        const scAns = ans?.copy_quality as { score?: unknown } | undefined;
        const spAns = ans?.spam_style_signal as { noul?: unknown } | undefined;
        const rawScore = scAns?.score;
        const rawSpamProb = spAns?.noul;
        const validScore = typeof rawScore === 'number' && Number.isFinite(rawScore) && rawScore >= 0 && rawScore <= 4;
        const validSpamProb = typeof rawSpamProb === 'number' && Number.isFinite(rawSpamProb) && rawSpamProb >= 0 && rawSpamProb <= 1;
        const resolvedScore = validScore ? rawScore + 1 : fallbackScore;
        const finalSpam = hasSpamRisk || (validSpamProb && rawSpamProb >= 0.5);

        return {
            copyQualityScore: finalSpam ? Math.min(2, Math.round(resolvedScore)) : Math.round(resolvedScore),
            hasSpamStyleSignal: finalSpam,
            urgencyLevel: finalSpam ? 'OVERHYPED_SPAMMY' : (resolvedScore >= 4 ? 'HEALTHY_ANTICIPATION' : 'PASSIVE_BLAND'),
            suggestedSubjectLine: finalSpam ? safeSuggestion : text,
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'direct-to-fan email subject line judgment', "judgeDirectToFanEmailSubjectLine");
        return {
            copyQualityScore: fallbackScore,
            hasSpamStyleSignal: hasSpamRisk,
            urgencyLevel: urgency,
            suggestedSubjectLine: suggestion,
        };
    }
}

// ---------------------------------------------------------------------------
// Judgment 65: Streaming Metrics Review Signal (Domain: Analytics)
// ---------------------------------------------------------------------------

export interface StreamingFraudInput {
    trackTitle: string;
    velocityRatio: number; // e.g. 5.5 = 5.5x normal daily streams
    skipRatePercent: number; // e.g. 82% skip before 30s
    primaryCountryCode: string;
    savesPerStreamRatio: number; // e.g. 0.002 saves per stream
}

export interface StreamingFraudVerdict {
    trafficReview: 'REVIEW_UNUSUAL_PATTERN' | 'NO_STRONG_PATTERN';
    observedSignals: Array<'VELOCITY_SPIKE' | 'HIGH_SKIP_RATE' | 'LOW_SAVE_RATE'>;
    actionGuidance: string;
}

export async function judgeStreamingFraudRisk(
    input: StreamingFraudInput
): Promise<StreamingFraudVerdict> {
    const { velocityRatio, skipRatePercent, savesPerStreamRatio } = input;
    if (
        !Number.isFinite(velocityRatio) || velocityRatio < 0 ||
        !Number.isFinite(skipRatePercent) || skipRatePercent < 0 || skipRatePercent > 100 ||
        !Number.isFinite(savesPerStreamRatio) || savesPerStreamRatio < 0 || savesPerStreamRatio > 1
    ) {
        throw new RangeError('Streaming velocity, skip rate, and save ratio must be finite and within their stated ranges.');
    }

    const observedSignals: StreamingFraudVerdict['observedSignals'] = [];
    if (velocityRatio > 4) observedSignals.push('VELOCITY_SPIKE');
    if (skipRatePercent > 75) observedSignals.push('HIGH_SKIP_RATE');
    if (savesPerStreamRatio < 0.005) observedSignals.push('LOW_SAVE_RATE');

    // Aggregate engagement cannot identify a playlist, prove artificial streams,
    // or predict a DSP enforcement decision. It can only prompt source review.
    const needsReview = observedSignals.includes('VELOCITY_SPIKE') &&
        (observedSignals.length > 1 || velocityRatio > 8);
    return {
        trafficReview: needsReview ? 'REVIEW_UNUSUAL_PATTERN' : 'NO_STRONG_PATTERN',
        observedSignals,
        actionGuidance: needsReview
            ? 'Review the traffic sources and any recent promotion in your provider analytics. If the spike remains unexplained, share the details with your distributor or label for investigation.'
            : 'These aggregate metrics do not establish the traffic source or rule out artificial streams. Check provider analytics if you see an unexplained change or receive a distributor notice.',
    };
}

// ---------------------------------------------------------------------------
// Judgment 66: Video Chunk Quality & Usability Gate (iPhone / B-Roll Slicer)
// Consumer: VideoEditor / VideoChunkSlicerCard / NLE Timeline
// ---------------------------------------------------------------------------

export interface VideoChunkInput {
    chunkId: string;
    startSeconds: number;
    endSeconds: number;
    averageMotionScore?: number; // 0 (tripod stable) to 100 (violent shake)
    brightnessScore?: number; // 0 (pitch dark) to 100 (overexposed), optimal ~45-65
    hasSubjectInFrame?: boolean;
    audioEnergyRms?: number; // 0.0 to 1.0 audio level
    description?: string;
}

export interface VideoChunkVerdict {
    classification: 'KEEP_LEAD_TAKE' | 'KEEP_BROLL' | 'DISCARD_SHAKY' | 'DISCARD_POOR_LIGHTING' | 'DISCARD_DEAD_AIR';
    usableScore: number; // 1 to 5
    isKeep: boolean;
    reason: string;
}

export async function judgeVideoChunkQuality(
    input: VideoChunkInput
): Promise<VideoChunkVerdict> {
    const motion = input.averageMotionScore ?? 30;
    const brightness = input.brightnessScore ?? 50;
    const hasSubject = input.hasSubjectInFrame ?? true;
    const audioRms = input.audioEnergyRms ?? 0.15;

    let classification: VideoChunkVerdict['classification'] = 'KEEP_BROLL';
    let usableScore = 3;
    let isKeep = true;
    let reason = 'Acceptable ambient B-roll footage.';

    if (brightness < 18) {
        classification = 'DISCARD_POOR_LIGHTING';
        usableScore = 1;
        isKeep = false;
        reason = 'Severe underexposure: visual details lost in shadow.';
    } else if (motion > 70) {
        classification = 'DISCARD_SHAKY';
        usableScore = 1;
        isKeep = false;
        reason = 'Excessive camera jitter: fails broadcast stabilization threshold.';
    } else if (audioRms < 0.02 && !hasSubject) {
        classification = 'DISCARD_DEAD_AIR';
        usableScore = 1;
        isKeep = false;
        reason = 'Static dead air: no subject or significant audio energy detected.';
    } else if (hasSubject && motion <= 45 && brightness >= 28 && brightness <= 85) {
        classification = 'KEEP_LEAD_TAKE';
        usableScore = 5;
        isKeep = true;
        reason = 'Prime performance take: stable camera, optimal lighting, and clear subject presence.';
    }

    if (!judgmentsAvailable("judgeVideoChunkQuality")) {
        return { classification, usableScore, isKeep, reason };
    }

    try {
        const functions = getFunctions();
        const judgeFn = httpsCallable<
            { state: Record<string, unknown>; questions: Record<string, unknown> },
            { answers: Record<string, unknown> }
        >(functions, 'typesafeJudge');

        const result = await judgeFn({
            state: {
                id: input.chunkId,
                start: input.startSeconds,
                end: input.endSeconds,
                motion,
                brightness,
                hasSubject,
                audioRms,
                description: input.description?.slice(0, 200) || 'Raw iPhone video slice',
            },
            questions: {
                class: {
                    type: 'choice' as const,
                    instructions: 'Evaluate this video clip chunk from raw footage. Choose whether to keep as lead take, keep as B-roll, or discard.',
                    criteria: {
                        KEEP_LEAD_TAKE: 'Stable camera, good lighting, clear artist performance or subject in focus.',
                        KEEP_BROLL: 'Usable cutaway, atmospheric backdrop, or ambient secondary b-roll take.',
                        DISCARD_SHAKY: 'Unusable due to violent shaking, dropped frames, or jarring hand motion.',
                        DISCARD_POOR_LIGHTING: 'Unusable due to extreme underexposure or washed out glare.',
                        DISCARD_DEAD_AIR: 'Empty camera facing floor, ceiling, or static uninteresting frame.',
                    },
                },
                score: {
                    type: 'score' as const,
                    instructions: 'Rate visual usability for a finished music video across the ordered criteria levels from unusable discard (lowest level) to flawless master take (highest level).',
                    criteria: [
                        'Unusable footage that must be discarded.',
                        'Weak footage with major defects.',
                        'Usable footage with ordinary quality.',
                        'Strong footage ready for the edit.',
                        'Flawless master take.',
                    ],
                },
            },
        });

        const ans = result.data?.answers;
        const allowedClasses: readonly VideoChunkVerdict['classification'][] = [
            'KEEP_LEAD_TAKE', 'KEEP_BROLL', 'DISCARD_SHAKY', 'DISCARD_POOR_LIGHTING', 'DISCARD_DEAD_AIR',
        ];
        const scoreAns = ans?.score as { score?: unknown } | undefined;

        const resolvedClass = whitelistedChoice(ans?.class, allowedClasses) ?? classification;
        const resolvedScore = Math.round(oneIndexedScore(scoreAns, usableScore));
        const resolvedKeep = resolvedClass === 'KEEP_LEAD_TAKE' || resolvedClass === 'KEEP_BROLL';

        return {
            classification: resolvedClass,
            usableScore: resolvedScore,
            isKeep: resolvedKeep,
            reason: resolvedKeep ? 'Validated by Jev Vision filter for music video timeline.' : 'Flagged for timeline pruning.',
        };
    } catch (err: unknown) {
        noteJudgmentFailure(err, 'video chunk quality judgment', "judgeVideoChunkQuality");
        return { classification, usableScore, isKeep, reason };
    }
}

// ---------------------------------------------------------------------------
// Judgment 67: Image Variation Batch Pre-Selector
// Consumer: Creative Studio / CandidateReview (4-batch generation)
// ---------------------------------------------------------------------------

export interface ImageVariationCandidateItem {
    id: string;
    label?: string;
    promptAlignmentSummary: string;
    compositionNotes?: string;
}

export interface TopImageVariationVerdict {
    topCandidateId: string;
    alignmentScore: number; // 1 to 5
    selectionRationale: string;
}
