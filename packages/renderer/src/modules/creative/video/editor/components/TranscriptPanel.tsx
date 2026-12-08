/**
 * Transcript editing, captions and subtitle export (ISSUE-1838, ISSUE-1847).
 * Select words and press Delete to cut them from the video; click a word to
 * jump there; Correct fixes a misheard word without touching the video.
 */
import React, { useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Captions, Download, FileText } from 'lucide-react';

import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { applyCaptions, removeCaptions, timelineWords, toSrt, toVtt } from '@/modules/creative/video/editing/captions';
import { cutTimelineRanges } from '@/modules/creative/video/editing/timelineCuts';
import { transcriptSelectionToCuts, wordKey } from '@/modules/creative/video/editing/effects';
import { transcribeClipMedia, type TranscribeProgress } from '@/modules/creative/video/services/TranscriptionService';
import { speechClips } from '@/modules/creative/video/editing/speech';
import { downloadBlob } from '@/utils/download';
import { toast } from '@/core/context/ToastContext';

const progressText = (p: TranscribeProgress): string => {
    const part = p.chunks > 1 ? ` (part ${p.chunk} of ${p.chunks})` : '';
    switch (p.stage) {
        case 'decoding': return 'Reading audio…';
        case 'uploading': return `Uploading audio${part}…`;
        case 'transcribing': return `Transcribing${part}…`;
        case 'aligning': return 'Aligning words…';
    }
};

export function TranscriptPanel() {
    const project = useVideoEditorStore(state => state.project);
    const currentTime = useVideoEditorStore(state => state.currentTime);
    const [busy, setBusy] = useState<string | null>(null);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [correcting, setCorrecting] = useState<{ key: string; text: string } | null>(null);
    const anchor = useRef<number | null>(null);
    const fps = project.fps || 30;

    const words = useMemo(() => timelineWords(project), [project]);
    const untranscribed = useMemo(() => speechClips(project.clips).filter(clip => clip.type !== 'audio' || !clip.captionOfClipId).filter(clip =>
        !clip.transcript || clip.transcript.sourceUri !== clip.src), [project.clips]);
    const hasCaptions = project.clips.some(clip => clip.captionOfClipId);

    const transcribe = async () => {
        const sources = new Map<string, string[]>();
        for (const clip of untranscribed) sources.set(clip.src!, [...(sources.get(clip.src!) ?? []), clip.id]);
        try {
            for (const [src, clipIds] of sources) {
                const transcript = await transcribeClipMedia(src, p => setBusy(progressText(p)));
                const state = useVideoEditorStore.getState();
                // Every piece cut from the same media shares the transcript (source time).
                state.setProject({
                    ...state.project,
                    clips: state.project.clips.map(clip => (clipIds.includes(clip.id) || clip.src === src ? { ...clip, transcript } : clip)),
                });
            }
            toast.success('Transcript ready.');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Transcription failed.');
        } finally {
            setBusy(null);
        }
    };

    const toggle = (key: string, index: number, shift: boolean) => {
        setSelected(previous => {
            const next = new Set(shift ? previous : []);
            if (shift && anchor.current !== null) {
                const [a, b] = [Math.min(anchor.current, index), Math.max(anchor.current, index)];
                for (let i = a; i <= b; i += 1) next.add(wordKey(words[i]!.clipId, words[i]!.wordIndex));
            } else if (previous.has(key) && previous.size === 1) {
                next.delete(key);
            } else {
                next.add(key);
            }
            return next;
        });
        if (!shift) anchor.current = index;
        useVideoEditorStore.getState().setCurrentTime(words[index]!.start);
    };

    const deleteSelected = () => {
        if (selected.size === 0) return;
        const state = useVideoEditorStore.getState();
        const { clipIds, ranges } = transcriptSelectionToCuts(state.project, [...selected]);
        const hadCaptions = state.project.clips.some(clip => clip.captionOfClipId);
        let next = cutTimelineRanges(state.project, clipIds, ranges, uuidv4).project;
        if (hadCaptions) next = applyCaptions(next, uuidv4).project;
        state.setProject(next);
        setSelected(new Set());
        toast.success(`Cut ${ranges.length} part${ranges.length === 1 ? '' : 's'} from the video.`);
    };

    const saveCorrection = () => {
        if (!correcting) return;
        const [clipId, indexText] = correcting.key.split(':');
        const index = Number(indexText);
        const state = useVideoEditorStore.getState();
        const clip = state.project.clips.find(candidate => candidate.id === clipId);
        if (!clip?.transcript || !correcting.text.trim()) { setCorrecting(null); return; }
        const fixed = clip.transcript.words.map((word, i) => (i === index ? { ...word, text: correcting.text.trim() } : word));
        const transcript = { ...clip.transcript, words: fixed };
        let next = {
            ...state.project,
            clips: state.project.clips.map(candidate => (candidate.transcript && candidate.transcript.sourceUri === clip.transcript!.sourceUri ? { ...candidate, transcript } : candidate)),
        };
        if (hasCaptions) next = applyCaptions(next, uuidv4).project;
        state.setProject(next);
        setCorrecting(null);
    };

    const exportSubtitles = async (format: 'srt' | 'vtt') => {
        const text = format === 'srt' ? toSrt(project) : toVtt(project);
        if (!text.replace('WEBVTT', '').trim()) { toast.error('Transcribe the timeline first.'); return; }
        await downloadBlob(new Blob([text], { type: format === 'srt' ? 'application/x-subrip' : 'text/vtt' }), `${project.name || 'video'}.${format}`);
    };

    return (
        <div className="flex h-full flex-col gap-3 p-3" data-testid="transcript-panel"
            onKeyDown={event => {
                if (correcting) return;
                if (event.key === 'Delete' || event.key === 'Backspace') { event.preventDefault(); deleteSelected(); }
                if ((event.key === 'c' || event.key === 'C') && selected.size === 1) {
                    const key = [...selected][0]!;
                    const word = words.find(w => wordKey(w.clipId, w.wordIndex) === key);
                    if (word) { event.preventDefault(); setCorrecting({ key, text: word.text }); }
                }
                if (event.key === 'Escape') setSelected(new Set());
            }}>
            <h3 className="flex items-center gap-1.5 text-sm font-semibold"><FileText size={14} /> Transcript</h3>
            {untranscribed.length > 0 && (
                <button type="button" disabled={Boolean(busy)} onClick={() => void transcribe()} className="rounded bg-white py-1.5 text-xs font-semibold text-black disabled:opacity-40">
                    {busy ?? `Transcribe ${untranscribed.length} clip${untranscribed.length === 1 ? '' : 's'}`}
                </button>
            )}
            <div className="flex flex-wrap gap-2">
                <button type="button" disabled={words.length === 0} onClick={() => {
                    const state = useVideoEditorStore.getState();
                    const { project: next, count } = applyCaptions(state.project, uuidv4);
                    state.setProject(next);
                    toast.success(`${count} captions added.`);
                }} className="flex items-center gap-1 rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-200 disabled:opacity-40">
                    <Captions size={12} /> {hasCaptions ? 'Rebuild captions' : 'Add captions'}
                </button>
                {hasCaptions && (
                    <button type="button" onClick={() => { const state = useVideoEditorStore.getState(); state.setProject(removeCaptions(state.project)); }}
                        className="rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-300">No captions</button>
                )}
                <button type="button" disabled={words.length === 0} onClick={() => void exportSubtitles('srt')} className="flex items-center gap-1 rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-200 disabled:opacity-40"><Download size={12} /> SRT</button>
                <button type="button" disabled={words.length === 0} onClick={() => void exportSubtitles('vtt')} className="flex items-center gap-1 rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-200 disabled:opacity-40"><Download size={12} /> VTT</button>
            </div>
            {selected.size > 0 && (
                <div className="flex items-center gap-2 text-[11px]">
                    <span className="text-neutral-400">{selected.size} selected</span>
                    <button type="button" onClick={deleteSelected} className="rounded bg-red-600/80 px-2 py-0.5 text-white">Delete</button>
                    {selected.size === 1 && <button type="button" onClick={() => {
                        const key = [...selected][0]!;
                        const word = words.find(w => wordKey(w.clipId, w.wordIndex) === key);
                        if (word) setCorrecting({ key, text: word.text });
                    }} className="rounded border border-neutral-700 px-2 py-0.5 text-neutral-200">Correct</button>}
                </div>
            )}
            {correcting && (
                <form className="flex gap-1" onSubmit={event => { event.preventDefault(); saveCorrection(); }}>
                    <input autoFocus aria-label="Corrected word" value={correcting.text} onChange={e => setCorrecting({ ...correcting, text: e.target.value })}
                        onKeyDown={e => { if (e.key === 'Escape') setCorrecting(null); }}
                        className="flex-1 rounded border border-neutral-700 bg-neutral-900 px-2 py-0.5 text-xs" />
                    <button type="submit" className="rounded bg-white px-2 text-[11px] font-semibold text-black">Save</button>
                </form>
            )}
            <div tabIndex={0} aria-label="Transcript words. Shift-click to select a range; Delete cuts them from the video." className="flex-1 overflow-y-auto rounded border border-neutral-800 p-2 text-sm leading-7 outline-none focus:border-neutral-600">
                {words.length === 0 && <p className="text-xs text-neutral-500">{untranscribed.length > 0 ? 'Transcribe to edit the video by its words.' : 'Add a clip with speech to see its transcript.'}</p>}
                {words.map((word, index) => {
                    const key = wordKey(word.clipId, word.wordIndex);
                    const gap = index > 0 ? (word.start - words[index - 1]!.end) / fps : 0;
                    const playing = currentTime >= word.start && currentTime < word.end;
                    return (
                        <React.Fragment key={key}>
                            {gap >= 0.7 && <span className="mx-1 text-neutral-600" title={`${gap.toFixed(1)} s pause`}>···</span>}
                            <span role="button" tabIndex={-1}
                                onClick={event => toggle(key, index, event.shiftKey)}
                                className={`cursor-pointer rounded px-0.5 ${selected.has(key) ? 'bg-blue-600/60 text-white' : playing ? 'bg-amber-500/30' : 'hover:bg-neutral-800'}`}>
                                {word.text}
                            </span>{' '}
                        </React.Fragment>
                    );
                })}
            </div>
        </div>
    );
}
