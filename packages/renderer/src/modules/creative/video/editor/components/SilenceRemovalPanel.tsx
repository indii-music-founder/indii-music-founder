/** Remove silences: detect, preview, keep any, confirm (ISSUE-1839). */
import React, { useMemo, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Wand2 } from 'lucide-react';

import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { clampSilenceOptions } from '@/modules/creative/video/editing/silenceDetection';
import { proposeSilenceCuts, speechClips, type SilenceProposal } from '@/modules/creative/video/editing/speech';
import { cutTimelineRanges } from '@/modules/creative/video/editing/timelineCuts';
import { applyCaptions } from '@/modules/creative/video/editing/captions';
import { toast } from '@/core/context/ToastContext';

type Proposal = SilenceProposal;

export function SilenceRemovalPanel() {
    const project = useVideoEditorStore(state => state.project);
    const selectedClipId = useVideoEditorStore(state => state.selectedClipId);
    const [min, setMin] = useState(0.5);
    const [padding, setPadding] = useState(0.02);
    const [scope, setScope] = useState<'all' | 'selected'>('all');
    const [busy, setBusy] = useState<string | null>(null);
    const [proposals, setProposals] = useState<Proposal[] | null>(null);
    const fps = project.fps || 30;

    const candidates = useMemo(() => speechClips(project.clips).filter(clip => scope === 'all' || clip.id === selectedClipId
        || (clip.linkGroupId !== undefined && project.clips.find(c => c.id === selectedClipId)?.linkGroupId === clip.linkGroupId)), [project.clips, scope, selectedClipId]);

    const detect = async () => {
        const options = clampSilenceOptions({ minSilenceSeconds: min, paddingSeconds: padding });
        if (candidates.length === 0) { toast.error('No clips with sound to check.'); return; }
        try {
            const found = await proposeSilenceCuts(candidates, fps, options.minSilenceSeconds, options.paddingSeconds,
                index => setBusy(`Listening to clip ${index + 1} of ${candidates.length}…`));
            setProposals(found);
            if (found.length === 0) toast.info('No pauses longer than the minimum were found.');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Could not analyze the audio.');
        } finally {
            setBusy(null);
        }
    };

    const confirm = () => {
        if (!proposals) return;
        const chosen = proposals.filter(p => !p.keep);
        const state = useVideoEditorStore.getState();
        const hadCaptions = state.project.clips.some(clip => clip.captionOfClipId);
        let next = state.project;
        // Cut each clip with its own ranges so unrelated clips under the same frames are
        // untouched; later clips first, so a cut never shifts ranges still to apply.
        const startOf = (id: string) => next.clips.find(clip => clip.id === id)?.startFrame ?? 0;
        const order = [...new Set(chosen.map(p => p.clipId))].sort((a, b) => startOf(b) - startOf(a));
        for (const clipId of order) {
            next = cutTimelineRanges(next, [clipId], chosen.filter(p => p.clipId === clipId).map(p => p.range), uuidv4).project;
        }
        if (hadCaptions) next = applyCaptions(next, uuidv4).project;
        state.setProject(next);
        const seconds = chosen.reduce((sum, p) => sum + (p.range.end - p.range.start), 0) / fps;
        toast.success(`Removed ${chosen.length} pauses (${seconds.toFixed(1)} s). Undo brings them back.`);
        setProposals(null);
    };

    const total = proposals?.filter(p => !p.keep).reduce((sum, p) => sum + (p.range.end - p.range.start), 0) ?? 0;

    return (
        <div className="space-y-3 p-3" data-testid="silence-removal-panel">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Wand2 size={14} /> Remove silences</h3>
            <label className="block text-[11px] text-neutral-400">Minimum pause: {min.toFixed(2)} s
                <input type="range" min={0.05} max={3} step={0.05} value={min} onChange={e => setMin(Number(e.target.value))} className="w-full" aria-label="Minimum silence duration" />
            </label>
            <label className="block text-[11px] text-neutral-400">Padding: {padding.toFixed(2)} s
                <input type="range" min={0} max={0.5} step={0.01} value={padding} onChange={e => setPadding(Number(e.target.value))} className="w-full" aria-label="Padding" />
            </label>
            <div className="flex gap-2 text-[11px]">
                <label><input type="radio" checked={scope === 'all'} onChange={() => setScope('all')} /> Whole timeline</label>
                <label><input type="radio" checked={scope === 'selected'} onChange={() => setScope('selected')} disabled={!selectedClipId} /> Selected clip</label>
            </div>
            {!proposals && (
                <button type="button" disabled={Boolean(busy)} onClick={() => void detect()} className="w-full rounded bg-white py-1.5 text-xs font-semibold text-black disabled:opacity-40">
                    {busy ?? 'Find pauses'}
                </button>
            )}
            {proposals && (
                <div className="space-y-2">
                    <p className="text-[11px] text-neutral-300">{proposals.filter(p => !p.keep).length} cuts · {(total / fps).toFixed(1)} s. Untick any pause to keep it.</p>
                    <ul className="max-h-64 space-y-1 overflow-y-auto">
                        {proposals.map((p, index) => (
                            <li key={`${p.clipId}-${p.range.start}`} className="flex items-center gap-2 text-[11px] text-neutral-300">
                                <input type="checkbox" checked={!p.keep} aria-label={`Cut pause at ${(p.range.start / fps).toFixed(2)} seconds`}
                                    onChange={() => setProposals(list => list!.map((item, i) => (i === index ? { ...item, keep: !item.keep } : item)))} />
                                <button type="button" className="underline" onClick={() => useVideoEditorStore.getState().setCurrentTime(p.range.start)}>
                                    {(p.range.start / fps).toFixed(2)} s
                                </button>
                                <span className="text-neutral-500">{((p.range.end - p.range.start) / fps).toFixed(2)} s</span>
                            </li>
                        ))}
                    </ul>
                    <div className="flex gap-2">
                        <button type="button" onClick={confirm} className="flex-1 rounded bg-white py-1.5 text-xs font-semibold text-black">Confirm</button>
                        <button type="button" onClick={() => setProposals(null)} className="flex-1 rounded border border-neutral-700 py-1.5 text-xs text-neutral-300">Cancel</button>
                    </div>
                </div>
            )}
        </div>
    );
}
