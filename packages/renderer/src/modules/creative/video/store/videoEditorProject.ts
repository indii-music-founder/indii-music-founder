import { v4 as uuidv4 } from 'uuid';
import type { StoryboardProject, StoryboardSlot } from '@/modules/creative/video/schemas/storyboard';
import type { ScreenwriterStoryboardHandoff } from '@/types/handoff';
import type { VideoProject } from '@/modules/creative/video/store/videoEditorTypes';

export const INITIAL_PROJECT: VideoProject = {
    id: 'default-project',
    name: 'My Video Project',
    fps: 30,
    durationInFrames: 30 * 10, // 10 seconds default
    width: 1920,
    height: 1080,
    tracks: [
        { id: 'track-1', name: 'Main Video', type: 'video' },
        { id: 'track-2', name: 'Text Overlay', type: 'text' },
        { id: 'track-3', name: 'Background Music', type: 'audio' },
    ],
    // Production projects deliberately start empty. Sample content must be an
    // explicit template choice, never an exportable default.
    clips: []
};

// ISSUE-1147: a fresh, empty timeline stamped with the requesting app-project's
// ID — used when opening a project that has no persisted video-editor doc yet.
// Never reused across two different project IDs (that was the isolation bug).
export const blankProjectForId = (projectId: string): VideoProject => ({
    ...INITIAL_PROJECT,
    id: projectId,
    tracks: INITIAL_PROJECT.tracks.map(t => ({ ...t })),
    clips: [],
});

export function compileScreenwriterStoryboardHandoff(
    handoff: ScreenwriterStoryboardHandoff,
): StoryboardProject {
    const bpm = 120;
    const secondsPerBar = 4 * (60 / bpm);
    let elapsedSeconds = 0;
    const slots: StoryboardSlot[] = handoff.scenes.map((scene) => {
        const startSeconds = elapsedSeconds;
        elapsedSeconds += scene.durationSeconds;
        return {
            id: scene.id,
            barIndex: Math.floor(startSeconds / secondsPerBar),
            startBar: Math.floor(startSeconds / secondsPerBar),
            durationBars: Math.max(1, Math.ceil(scene.durationSeconds / secondsPerBar)),
            startSeconds,
            durationSeconds: scene.durationSeconds,
            sourceSceneNumber: scene.sceneNumber,
            heading: scene.heading,
            description: scene.description,
            cameraAngle: scene.cameraAngle,
            prompt: scene.prompt,
            isGenerating: false,
            progress: 0,
            useVocalSync: false,
            useDaisyChain: true,
        };
    });

    return {
        id: `screenwriter-${handoff.projectId}-${handoff.timestamp}`,
        name: handoff.name,
        bpm,
        durationSeconds: elapsedSeconds,
        source: 'screenwriter',
        concept: handoff.concept,
        tone: handoff.tone,
        slots,
    };
}

/**
 * An audio-synced storyboard: eight-second slots across the track, with bar
 * positions for the editor grid. Keeps the previous storyboard's id, name and audio.
 */
export function audioGridStoryboard(bpm: number, durationSeconds: number, previous: StoryboardProject | null): StoryboardProject {
    const barDuration = 4 * (60 / bpm); // 4 beats per bar
    // Provider outputs are at most eight seconds. Fixed physical chunks
    // preserve master-audio sync when the clips are concatenated; bar
    // metadata remains available for the editor grid.
    const slotDuration = 8;
    const numSlots = Math.ceil(durationSeconds / slotDuration);

    const slots: StoryboardSlot[] = Array.from({ length: numSlots }).map((_, idx) => ({
        id: uuidv4(),
        barIndex: idx,
        startBar: Math.round((idx * slotDuration) / barDuration),
        durationBars: Math.max(1, Math.round(Math.min(slotDuration, durationSeconds - (idx * slotDuration)) / barDuration)),
        startSeconds: idx * slotDuration,
        durationSeconds: Math.max(1, Math.ceil(Math.min(slotDuration, durationSeconds - (idx * slotDuration)))),
        prompt: '',
        isGenerating: false,
        progress: 0,
        useVocalSync: false,
        useDaisyChain: true
    }));

    return {
        id: previous?.id || uuidv4(),
        name: previous?.name || 'New Audio Sync Storyboard',
        bpm,
        durationSeconds,
        source: 'audio-grid',
        slots,
        audioUrl: previous?.audioUrl,
    };
}
