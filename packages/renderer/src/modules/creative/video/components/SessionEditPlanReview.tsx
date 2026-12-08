/**
 * Long-recording edit plan review (ISSUE-1817): asks the server to propose an
 * edit plan for a finished session, lets the user keep, reject, or mark each
 * segment as a blooper, records the approval, and compiles it onto the
 * timeline. Low-confidence segments must be acknowledged before they can be
 * kept, which the server also enforces.
 */
import React, { useState } from 'react';

import type { SessionEditPlan, VideoSession } from '@indii/shared';
import { useStore } from '@/core/store';
import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { compileApprovalToTimeline } from '@/modules/creative/video/store/timelineCompile';
import { VideoVersionService } from '@/modules/creative/video/services/VideoVersionService';
import { approveSessionEditPlan, defaultDecision, generateSessionEditPlan, type SegmentAction, type SegmentDecision } from '@/modules/creative/video/services/SessionEditPlanService';

type Action = SegmentAction;
type Decision = SegmentDecision;

const seconds = (us: number) => (us / 1_000_000).toFixed(1);

export function SessionEditPlanReview({ session }: { session: VideoSession }) {
    const uid = useStore(state => state.user?.uid);
    const [plan, setPlan] = useState<SessionEditPlan | null>(null);
    const [decisions, setDecisions] = useState<Record<string, Decision>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);

    const generate = async () => {
        setBusy('Finding the best takes…');
        setError(null);
        try {
            const proposed = await generateSessionEditPlan(session.sessionId);
            setPlan(proposed);
            setDecisions(Object.fromEntries(proposed.segments.map(segment => [segment.segmentId, defaultDecision(segment)])));
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not build an edit plan.');
        } finally {
            setBusy(null);
        }
    };

    const approve = async () => {
        if (!plan || !uid) return;
        const list = plan.segments.map(segment => decisions[segment.segmentId]!);
        const unacknowledged = plan.segments.filter(segment => segment.confidence < 0.7 && decisions[segment.segmentId]?.action !== 'reject' && !decisions[segment.segmentId]?.acknowledgedLowConfidence);
        if (unacknowledged.length > 0) { setError(`Confirm the ${unacknowledged.length} low-confidence segment(s) you are keeping, or reject them.`); return; }
        if (!list.some(decision => decision.action !== 'reject')) { setError('Keep at least one segment.'); return; }
        setBusy('Approving and placing on the timeline…');
        setError(null);
        try {
            const receipt = await approveSessionEditPlan(session.sessionId, plan.planId, list);
            const state = useVideoEditorStore.getState();
            const compiled = compileApprovalToTimeline(
                receipt,
                plan,
                session as unknown as Parameters<typeof compileApprovalToTimeline>[2],
                state.project,
                uid,
            );
            await VideoVersionService.aroundAiChange('AI edit plan applied', () => useVideoEditorStore.getState().project, () => {
                useVideoEditorStore.getState().setProject(compiled);
            });
            const kept = list.filter(decision => decision.action !== 'reject').length;
            setDone(`${kept} segment${kept === 1 ? '' : 's'} placed on the timeline.`);
        } catch (cause) {
            setError(cause instanceof Error ? cause.message : 'Could not apply the edit plan.');
        } finally {
            setBusy(null);
        }
    };

    if (done) return <p className="mt-3 rounded bg-emerald-950/60 p-2 text-emerald-200" role="status">{done}</p>;

    return (
        <div className="mt-3 space-y-2" data-testid="session-edit-plan-review">
            {!plan && (
                <button type="button" disabled={Boolean(busy)} onClick={() => void generate()} className="w-full rounded-lg bg-white px-3 py-2 text-xs font-bold text-black disabled:opacity-40">
                    {busy ?? 'Find the best takes'}
                </button>
            )}
            {plan && (
                <>
                    <p className="text-[11px] text-gray-400">Choose what goes on the timeline. Nothing is cut from your original.</p>
                    <ul className="max-h-72 space-y-1 overflow-y-auto">
                        {plan.segments.map(segment => {
                            const decision = decisions[segment.segmentId]!;
                            const low = segment.confidence < 0.7;
                            return (
                                <li key={segment.segmentId} className="rounded border border-white/10 p-2 text-[11px]">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="text-gray-300">{seconds(segment.proxyStartUs)}–{seconds(segment.proxyEndUs)} s · {segment.classification.replace('_', ' ')}{segment.isBestTake ? ' · best take' : ''}</span>
                                        <select aria-label={`Decision for segment at ${seconds(segment.proxyStartUs)} seconds`} value={decision.action}
                                            onChange={e => setDecisions(d => ({ ...d, [segment.segmentId]: { ...decision, action: e.target.value as Action } }))}
                                            className="rounded bg-gray-900 px-1">
                                            <option value="keep">Keep</option>
                                            <option value="blooper">Blooper</option>
                                            <option value="reject">Leave out</option>
                                        </select>
                                    </div>
                                    {segment.transcriptText && <p className="mt-1 line-clamp-2 text-gray-500">{segment.transcriptText}</p>}
                                    {segment.qualityFlags.length > 0 && <p className="mt-1 text-amber-300">{segment.qualityFlags.join(', ').replace(/_/g, ' ')}</p>}
                                    {low && decision.action !== 'reject' && (
                                        <label className="mt-1 flex items-center gap-1 text-amber-200">
                                            <input type="checkbox" checked={decision.acknowledgedLowConfidence}
                                                onChange={e => setDecisions(d => ({ ...d, [segment.segmentId]: { ...decision, acknowledgedLowConfidence: e.target.checked } }))} />
                                            Low confidence ({Math.round(segment.confidence * 100)}%) — keep anyway
                                        </label>
                                    )}
                                </li>
                            );
                        })}
                    </ul>
                    <button type="button" disabled={Boolean(busy)} onClick={() => void approve()} className="w-full rounded-lg bg-emerald-600 px-3 py-2 text-xs font-bold text-white disabled:opacity-40">
                        {busy ?? 'Approve and add to timeline'}
                    </button>
                </>
            )}
            {error && <p role="alert" className="rounded bg-red-950/70 p-2 text-red-200">{error}</p>}
        </div>
    );
}
