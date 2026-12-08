/** Version history: view and restore earlier timelines, labeled You or AI (ISSUE-1844). */
import React, { useCallback, useEffect, useState } from 'react';
import { History, RotateCcw } from 'lucide-react';

import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { VideoVersionService, type VideoVersion } from '@/modules/creative/video/services/VideoVersionService';
import { useCompiledVideoPreview } from '@/modules/creative/video/editor/hooks/useCompiledVideoPreview';
import { toast } from '@/core/context/ToastContext';

const when = (date: Date | null): string =>
    date ? date.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : 'Saving…';

function VersionPreview({ version, onClose, onRestore, restoring }: { version: VideoVersion; onClose: () => void; onRestore: () => void; restoring: boolean }) {
    const { html, error, isCompiling } = useCompiledVideoPreview(version.project);
    return (
        <div role="dialog" aria-modal="true" aria-label={`Version from ${when(version.createdAt)}`} className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-6">
            <div className="flex w-full max-w-4xl flex-col gap-3 rounded-lg border border-neutral-800 bg-neutral-950 p-4">
                <div className="flex items-center justify-between">
                    <div>
                        <p className="text-sm font-semibold text-white">{version.label || 'Version'}</p>
                        <p className="text-xs text-neutral-400">{version.author === 'ai' ? 'AI' : 'You'} · {when(version.createdAt)} · {version.clipCount} clips · {version.durationSeconds.toFixed(1)} s</p>
                    </div>
                    <button type="button" onClick={onClose} className="text-xs text-neutral-400 underline">Return to latest</button>
                </div>
                <div className="aspect-video w-full overflow-hidden rounded bg-black">
                    {html
                        ? React.createElement('hyperframes-player', { srcdoc: html, width: version.project.width, height: version.project.height, controls: true, style: { width: '100%', height: '100%' } })
                        : <p className="p-6 text-center text-xs text-neutral-500">{isCompiling ? 'Building preview…' : error ?? 'This version has no clips to preview.'}</p>}
                </div>
                <div className="flex justify-end">
                    <button type="button" disabled={restoring} onClick={onRestore} className="flex items-center gap-1 rounded bg-white px-3 py-1.5 text-xs font-semibold text-black disabled:opacity-40">
                        <RotateCcw size={12} /> {restoring ? 'Restoring…' : 'Restore this version'}
                    </button>
                </div>
            </div>
        </div>
    );
}

export function VersionHistoryPanel() {
    const projectId = useVideoEditorStore(state => state.project.id);
    const [versions, setVersions] = useState<VideoVersion[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<VideoVersion | null>(null);
    const [restoring, setRestoring] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            setVersions(await VideoVersionService.list(projectId));
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Could not load version history.');
        } finally {
            setLoading(false);
        }
    }, [projectId]);

    useEffect(() => { void load(); }, [load]);

    const saveNow = async () => {
        try {
            await VideoVersionService.record(useVideoEditorStore.getState().project, 'user', 'Saved version');
            await load();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not save a version.');
        }
    };

    const restore = async (version: VideoVersion) => {
        setRestoring(true);
        try {
            const current = useVideoEditorStore.getState().project;
            // Keep the timeline being replaced, then restore. Undo also brings it back.
            await VideoVersionService.record(current, 'user', 'Before restore');
            useVideoEditorStore.getState().setProject({ ...version.project, id: current.id });
            await VideoVersionService.record(useVideoEditorStore.getState().project, 'user', `Restored ${when(version.createdAt)}`);
            setOpen(null);
            toast.success('Version restored.');
            await load();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Could not restore this version.');
        } finally {
            setRestoring(false);
        }
    };

    return (
        <div className="space-y-3 p-3" data-testid="version-history-panel">
            <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-1.5 text-sm font-semibold"><History size={14} /> Versions</h3>
                <button type="button" onClick={() => void saveNow()} className="text-[11px] text-neutral-300 underline">Save version</button>
            </div>
            <p className="text-[10px] text-neutral-500">Saved as you work and around every AI edit. Restoring adds a new version.</p>
            {loading && <p className="text-xs text-neutral-500">Loading…</p>}
            {error && <p role="alert" className="text-xs text-red-400">{error}</p>}
            {!loading && !error && versions.length === 0 && <p className="text-xs text-neutral-500">No versions yet. One is saved a few minutes after you start editing.</p>}
            <ul className="space-y-1">
                {versions.map(version => (
                    <li key={version.id}>
                        <button type="button" onClick={() => setOpen(version)} className="w-full rounded border border-neutral-800 px-2 py-1.5 text-left hover:bg-neutral-900">
                            <span className={`mr-1.5 rounded px-1 text-[9px] font-bold ${version.author === 'ai' ? 'bg-purple-600/30 text-purple-300' : 'bg-neutral-700 text-neutral-200'}`}>
                                {version.author === 'ai' ? 'AI' : 'You'}
                            </span>
                            <span className="text-xs text-neutral-200">{version.label || 'Version'}</span>
                            <span className="block text-[10px] text-neutral-500">{when(version.createdAt)} · {version.clipCount} clips</span>
                        </button>
                    </li>
                ))}
            </ul>
            {open && <VersionPreview version={open} restoring={restoring} onClose={() => setOpen(null)} onRestore={() => void restore(open)} />}
        </div>
    );
}
