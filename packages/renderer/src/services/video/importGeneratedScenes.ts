import { auth } from '@/services/firebase';
import { useStore } from '@/core/store';
import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { veoTimelineIngestBridge } from '@/services/video/VeoTimelineIngestBridge';

/** Appends all measured scenes atomically, preserving edits and one undo step. */
export async function importGeneratedScenes(jobId: string, signal?: AbortSignal): Promise<number> {
    const current = useStore.getState();
    const editor = useVideoEditorStore.getState();
    const before = editor.project;
    const scope = JSON.stringify([auth.currentUser?.uid, current.currentProjectId, current.currentOrganizationId]);
    if (!auth.currentUser || current.currentProjectId !== before.id || editor.isLoadingProject || editor.projectLoadError) {
        throw new Error('Open the destination project before importing scenes.');
    }
    const draft = await veoTimelineIngestBridge.ingestVeoJob({ jobId, fps: before.fps, signal });
    signal?.throwIfAborted();
    const active = useStore.getState(); const latest = useVideoEditorStore.getState();
    if (JSON.stringify([auth.currentUser?.uid, active.currentProjectId, active.currentOrganizationId]) !== scope
        || latest.project !== before || latest.isLoadingProject || latest.projectLoadError) {
        throw new Error('The project or account changed. Review the current timeline and import again.');
    }
    const retainedSources = new Set(before.clips.map(clip => clip.canonicalSourceUri || clip.src));
    const incoming = draft.clips.filter(clip => !retainedSources.has(clip.canonicalSourceUri || clip.src));
    if (incoming.length === 0) return 0;
    let end = Math.max(0, ...before.clips.map(clip => clip.startFrame + clip.durationInFrames));
    const track = before.tracks.find(item => item.type === 'video') ?? draft.tracks[0]!;
    const clips = incoming.map(clip => { const appended = { ...clip, startFrame: end, trackId: track.id }; end += clip.durationInFrames; return appended; });
    latest.setProject({ ...before, tracks: before.tracks.some(item => item.id === track.id) ? before.tracks : [...before.tracks, track],
        clips: [...before.clips, ...clips], durationInFrames: Math.max(before.durationInFrames, end) });
    return clips.length;
}
