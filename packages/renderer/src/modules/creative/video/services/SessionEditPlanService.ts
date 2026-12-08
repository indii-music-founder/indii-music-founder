/** Client for the long-recording edit plan callables (ISSUE-1817). */
import { httpsCallable } from 'firebase/functions';

import type { SessionEditPlan } from '@indii/shared';
import { functions } from '@/services/firebase';
import type { compileApprovalToTimeline } from '@/modules/creative/video/store/timelineCompile';

export type SegmentAction = 'keep' | 'reject' | 'blooper';
export interface SegmentDecision { segmentId: string; action: SegmentAction; acknowledgedLowConfidence: boolean }
export type ApprovalReceiptForTimeline = Parameters<typeof compileApprovalToTimeline>[0];

/** Sensible starting decision for a proposed segment. */
export function defaultDecision(segment: SessionEditPlan['segments'][number]): SegmentDecision {
    const unusable = segment.classification === 'failed_take' || segment.classification === 'setup';
    const keep = !unusable && (segment.isBestTake || (segment.confidence >= 0.7 && segment.classification !== 'unknown'));
    return { segmentId: segment.segmentId, action: keep ? 'keep' : 'reject', acknowledgedLowConfidence: false };
}

export async function generateSessionEditPlan(sessionId: string): Promise<SessionEditPlan> {
    const call = httpsCallable<{ sessionId: string }, { plan: SessionEditPlan; reused: boolean }>(functions, 'generateSessionEditPlan', { timeout: 150_000 });
    return (await call({ sessionId })).data.plan;
}

export async function approveSessionEditPlan(sessionId: string, planId: string, decisions: SegmentDecision[]): Promise<ApprovalReceiptForTimeline> {
    const call = httpsCallable<{ sessionId: string; planId: string; decisions: SegmentDecision[] }, { receipt: ApprovalReceiptForTimeline }>(functions, 'approveSessionEditPlan');
    return (await call({ sessionId, planId, decisions })).data.receipt;
}
