// Part 5 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore } from '@/config/typesafeJudgments/part01';
import { boundedJudgmentNumber } from '@/config/typesafeJudgments/part12';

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

