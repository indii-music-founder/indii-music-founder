vi.mock('@/modules/creative/video/store/videoEditorStore', async importOriginal => importOriginal());
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { auth } from '@/services/firebase';
import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { veoTimelineIngestBridge } from '@/services/video/VeoTimelineIngestBridge';
import { importGeneratedScenes } from '@/services/video/importGeneratedScenes';
const scope = vi.hoisted(() => ({ currentProjectId: 'project-a', currentOrganizationId: 'personal' }));
vi.mock('@/core/store', () => ({ useStore: { getState: () => scope } }));
vi.mock('@/services/firebase', () => ({ auth: { currentUser: { uid: 'owner' } }, db: {} }));
vi.mock('@/services/video/VeoTimelineIngestBridge', () => ({ veoTimelineIngestBridge: { ingestVeoJob: vi.fn() } }));
const draft = { clips: [{ id: 'scene-a', type: 'video' as const, src: 'https://example.test/scene', canonicalSourceUri: 'gs://bucket/scene', trackId: 'draft-track', startFrame: 0, durationInFrames: 150 }], tracks: [{ id: 'draft-track', type: 'video' as const, name: 'Scenes' }] };

describe('generated scenes timeline commit', () => {
    beforeEach(() => {
        vi.clearAllMocks(); Object.assign(auth, { currentUser: { uid: 'owner' } }); scope.currentProjectId = 'project-a';
        useVideoEditorStore.setState({ project: { id: 'project-a', name: 'Edit', fps: 30, width: 1920, height: 1080, durationInFrames: 100,
            tracks: [{ id: 'video', type: 'video', name: 'Video' }], clips: [{ id: 'existing', name: 'Existing clip', type: 'video', src: 'original', trackId: 'video', startFrame: 10, durationInFrames: 90 }] },
            past: [], future: [], isLoadingProject: false, projectLoadError: null });
        vi.mocked(veoTimelineIngestBridge.ingestVeoJob).mockResolvedValue(draft as never);
    });
    it('preserves existing work, adds measured scenes once and makes the whole import undoable', async () => {
        const before = useVideoEditorStore.getState().project;
        expect(await importGeneratedScenes('job')).toBe(1);
        expect(useVideoEditorStore.getState().project.clips).toEqual([before.clips[0], expect.objectContaining({ startFrame: 100, durationInFrames: 150, trackId: 'video' })]);
        expect(await importGeneratedScenes('job')).toBe(0);
        useVideoEditorStore.getState().undo();
        expect(useVideoEditorStore.getState().project).toBe(before);
    });
    it('discards a late import after a concurrent edit', async () => {
        vi.mocked(veoTimelineIngestBridge.ingestVeoJob).mockImplementation(async () => { useVideoEditorStore.getState().updateProjectSettings({ name: 'Changed' }); return draft as never; });
        await expect(importGeneratedScenes('job')).rejects.toThrow('project or account changed');
        expect(useVideoEditorStore.getState().project.clips).toHaveLength(1);
    });
    it('discards a late import after switching accounts', async () => {
        vi.mocked(veoTimelineIngestBridge.ingestVeoJob).mockImplementation(async () => { Object.assign(auth, { currentUser: { uid: 'other' } }); return draft as never; });
        await expect(importGeneratedScenes('job')).rejects.toThrow('project or account changed');
        expect(useVideoEditorStore.getState().project.clips).toHaveLength(1);
    });
});
