/**
 * Placing recorded takes on the timeline (ISSUE-1837). Pure.
 * Screen goes full frame on the Screen track; camera goes full frame when it
 * is the only picture, otherwise picture-in-picture bottom-right on the
 * Camera track. All streams of a take share one linkGroupId, so cuts keep
 * them in sync.
 */
import type { IndiiRecordedTake, IndiiTakeStream } from '@indii/shared';
import type { VideoClip, VideoProject } from '@/modules/creative/video/store/videoEditorTypes';

const US = 1_000_000;

const pipBox = (project: VideoProject, stream: IndiiTakeStream) => {
    const aspect = stream.width && stream.height ? stream.width / stream.height : 16 / 9;
    const vertical = project.height > project.width;
    const width = vertical ? 0.42 : 0.24;
    const height = (width * project.width) / aspect / project.height;
    return { x: 1 - width - 0.03, y: 1 - height - (vertical ? 0.2 : 0.04), width, height, borderRadius: 18 };
};

export function placeTakeOnTimeline(project: VideoProject, take: IndiiRecordedTake, newId: () => string): { project: VideoProject; clipIds: string[] } {
    const fps = project.fps || 30;
    const frames = Math.max(1, Math.round(take.durationSeconds * fps));
    const sourceOutUs = Math.round(take.durationSeconds * US);
    const linkGroupId = take.linkGroupId ?? newId();
    let next = project;
    const tracks: Record<string, string> = {};
    for (const [key, name] of [['screen', 'Screen'], ['camera', 'Camera'], ['audio', 'Voice']] as const) {
        if (!take[key]) continue;
        const ensured = ensureTrackNamed(next, key === 'audio' ? 'audio' : 'video', name, newId);
        next = ensured.project;
        tracks[key] = ensured.trackId;
    }
    const trackIds = Object.values(tracks);
    const start = next.clips
        .filter(clip => trackIds.includes(clip.trackId))
        .reduce((max, clip) => Math.max(max, clip.startFrame + clip.durationInFrames), 0);

    const clips: VideoClip[] = [];
    const base = (stream: IndiiTakeStream, trackId: string, name: string, source: NonNullable<VideoClip['recording']>['source']): VideoClip => ({
        id: newId(),
        type: source === 'microphone' ? 'audio' : 'video',
        name,
        src: stream.url,
        canonicalSourceUri: stream.storageUri,
        trackId,
        startFrame: start,
        durationInFrames: frames,
        sourceInUs: 0,
        sourceOutUs,
        hasAudio: stream.hasAudio,
        linkGroupId,
        recording: { sceneId: take.scene, takeIndex: take.takeIndex, source },
    });
    if (take.screen) {
        clips.push({
            ...base(take.screen, tracks.screen!, `${take.scene} · screen ${take.takeIndex}`, take.screen.hasAudio ? 'screen-audio' : 'screen'),
            ...(take.screen.cursorTrack?.length ? { cursorTrack: take.screen.cursorTrack, cursorStyle: { enabled: false, size: 56, color: '#F5B13D' } } : {}),
        });
    }
    if (take.camera) {
        clips.push({
            ...base(take.camera, tracks.camera!, `${take.scene} · camera ${take.takeIndex}`, 'camera'),
            ...(take.screen ? pipBox(next, take.camera) : {}),
        });
    }
    if (take.audio) clips.push(base(take.audio, tracks.audio!, `${take.scene} · voice ${take.takeIndex}`, 'microphone'));

    return {
        project: {
            ...next,
            clips: [...next.clips, ...clips],
            durationInFrames: Math.max(next.durationInFrames, start + frames),
            takes: (next.takes ?? []).map(existing => (existing.id === take.id ? { ...existing, linkGroupId } : existing)),
        },
        clipIds: clips.map(clip => clip.id),
    };
}

function ensureTrackNamed(project: VideoProject, type: 'video' | 'audio', name: string, newId: () => string): { project: VideoProject; trackId: string } {
    const named = project.tracks.find(track => track.type === type && track.name === name);
    if (named) return { project, trackId: named.id };
    // A fresh named track so screen and camera never share a lane.
    const track = { id: newId(), name, type };
    return { project: { ...project, tracks: [...project.tracks, track] }, trackId: track.id };
}

