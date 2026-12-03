import { useEffect, useRef, useState } from 'react';
import { useStore, type HistoryItem } from '@/core/store';
import { importGeneratedScenes } from '@/services/video/importGeneratedScenes';

export function GeneratedScenesImport({ video }: { video?: HistoryItem }) {
    const scope = useStore(state => JSON.stringify([state.user?.uid, state.currentProjectId, state.currentOrganizationId]));
    const request = useRef<AbortController | null>(null);
    const [pending, setPending] = useState<string>();
    const [result, setResult] = useState<{ key: string; message: string; failed?: boolean }>();
    useEffect(() => () => request.current?.abort(), [scope, video?.id]);
    let jobId: string | undefined;
    try {
        const metadata = video?.meta ? JSON.parse(video.meta) : undefined;
        if (metadata?.videoJobType === 'long_form' && metadata.videoJobId === video?.id) jobId = metadata.videoJobId;
    } catch { /* An uploaded video or a legacy note has no scene job. */ }
    if (!jobId) return null;
    const key = `${scope}:${jobId}`;
    const run = async () => {
        if (pending === key && request.current && !request.current.signal.aborted) return;
        request.current?.abort();
        const controller = new AbortController(); request.current = controller; setPending(key);
        try {
            const count = await importGeneratedScenes(jobId!, controller.signal);
            if (!controller.signal.aborted) setResult({ key, message: count ? `${count} original scenes added at the end. Undo restores the previous timeline.` : 'These scenes are already in the timeline.' });
        } catch (error) {
            if (!controller.signal.aborted) setResult({ key, failed: true, message: error instanceof Error ? error.message : 'Could not import the original scenes.' });
        } finally { if (request.current === controller) setPending(undefined); }
    };
    return <div className="flex flex-wrap items-center gap-3 border-b border-white/10 px-4 py-2 text-xs">
        <button type="button" onClick={() => void run()} disabled={pending === key} className="rounded-lg border border-white/20 px-3 py-2 text-white disabled:opacity-50">
            {pending === key ? 'Measuring original scenes…' : 'Add original scenes to timeline'}
        </button>
        {result?.key === key && <span role={result.failed ? 'alert' : 'status'}>{result.message}</span>}
    </div>;
}
