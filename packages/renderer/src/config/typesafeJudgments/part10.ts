// Part 10 of 16 of typesafeJudgments.ts, split by scripts/codemods/split-module.mjs.
// Import it through typesafeJudgments, not directly.
import { httpsCallable, getFunctions } from 'firebase/functions';
import { judgmentsAvailable, noteJudgmentFailure, oneIndexedScore, whitelistedChoice } from '@/config/typesafeJudgments/part01';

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

