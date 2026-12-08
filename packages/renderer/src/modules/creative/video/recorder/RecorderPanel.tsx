/**
 * Recorder (ISSUE-1837): camera, microphone, screen and computer sound,
 * scene by scene, every take kept, with a teleprompter. Each finished take is
 * uploaded and saved on the project; "Use this take" places it on the
 * timeline with its streams linked so they are cut together.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { v4 as uuidv4 } from 'uuid';
import { Camera, Circle, Mic, Monitor, Square, Volume2 } from 'lucide-react';

import type { IndiiRecordedTake, IndiiTakeStream } from '@indii/shared';
import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { uploadEditorMedia } from '@/modules/creative/video/services/EditorMediaUpload';
import { placeTakeOnTimeline } from '@/modules/creative/video/editing/takes';
import { Teleprompter } from '@/modules/creative/video/recorder/Teleprompter';
import { scriptScenes } from '@/modules/creative/video/recorder/script';
import { toast } from '@/core/context/ToastContext';

type CaptureSource = { id: string; name: string; kind: 'screen' | 'window'; thumbnail: string | null };

const desktopRecorder = () => window.electronAPI?.recorder;
const desktopMedia = () => window.electronAPI?.media;

const pickMime = (hasVideo: boolean): string => {
    const options = hasVideo
        ? ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm']
        : ['audio/webm;codecs=opus', 'audio/webm'];
    return options.find(type => MediaRecorder.isTypeSupported(type)) ?? '';
};

const stopStream = (stream: MediaStream | null) => stream?.getTracks().forEach(track => track.stop());

interface LiveRecorder { recorder: MediaRecorder; chunks: Blob[]; done: Promise<Blob>; kind: 'screen' | 'camera' | 'audio'; hasAudio: boolean; width?: number; height?: number }

function startRecorder(stream: MediaStream, kind: LiveRecorder['kind']): LiveRecorder {
    const hasVideo = stream.getVideoTracks().length > 0;
    const mimeType = pickMime(hasVideo);
    const recorder = new MediaRecorder(stream, mimeType ? { mimeType, videoBitsPerSecond: kind === 'screen' ? 10_000_000 : 6_000_000 } : undefined);
    const chunks: Blob[] = [];
    recorder.ondataavailable = event => { if (event.data.size > 0) chunks.push(event.data); };
    const done = new Promise<Blob>(resolve => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: (recorder.mimeType || mimeType || 'video/webm').split(';')[0] }));
    });
    recorder.start(1000);
    const settings = stream.getVideoTracks()[0]?.getSettings();
    return { recorder, chunks, done, kind, hasAudio: stream.getAudioTracks().length > 0, width: settings?.width, height: settings?.height };
}

export function RecorderPanel() {
    const project = useVideoEditorStore(state => state.project);
    const [cameras, setCameras] = useState<MediaDeviceInfo[]>([]);
    const [mics, setMics] = useState<MediaDeviceInfo[]>([]);
    const [cameraId, setCameraId] = useState<string>('');
    const [micId, setMicId] = useState<string>('');
    const [useCamera, setUseCamera] = useState(true);
    const [useMic, setUseMic] = useState(true);
    const [useScreen, setUseScreen] = useState(false);
    const [useComputerSound, setUseComputerSound] = useState(false);
    const [sources, setSources] = useState<CaptureSource[]>([]);
    const [sourceId, setSourceId] = useState<string>('');
    const [scene, setScene] = useState('Scene 1');
    const [phase, setPhase] = useState<'idle' | 'countdown' | 'recording' | 'saving'>('idle');
    const [countdown, setCountdown] = useState(0);
    const [elapsed, setElapsed] = useState(0);
    const [status, setStatus] = useState('');
    const [lastTake, setLastTake] = useState<IndiiRecordedTake | null>(null);
    const [showPrompter, setShowPrompter] = useState(false);
    const previewRef = useRef<HTMLVideoElement | null>(null);
    const streams = useRef<{ camera: MediaStream | null; screen: MediaStream | null; mix: AudioContext | null }>({ camera: null, screen: null, mix: null });
    const live = useRef<LiveRecorder[]>([]);
    const startedAt = useRef(0);
    const isDesktop = Boolean(desktopRecorder());
    const scenes = useMemo(() => scriptScenes(project.script ?? ''), [project.script]);
    const takes = project.takes ?? [];

    const refreshDevices = useCallback(async () => {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setCameras(devices.filter(d => d.kind === 'videoinput'));
        setMics(devices.filter(d => d.kind === 'audioinput'));
    }, []);

    useEffect(() => { void refreshDevices(); }, [refreshDevices]);

    useEffect(() => {
        if (!useScreen || !isDesktop) return;
        void desktopRecorder()!.listSources().then(list => {
            setSources(list);
            setSourceId(current => current || list.find(s => s.kind === 'screen')?.id || list[0]?.id || '');
        }).catch(error => setStatus(`Could not list screens: ${error instanceof Error ? error.message : String(error)}`));
    }, [useScreen, isDesktop]);

    // Live camera preview (and permission prompt) whenever camera/mic choices change while idle.
    useEffect(() => {
        if (phase !== 'idle') return;
        let cancelled = false;
        stopStream(streams.current.camera);
        streams.current.camera = null;
        if (!useCamera && !useMic) return;
        navigator.mediaDevices.getUserMedia({
            video: useCamera ? { deviceId: cameraId ? { exact: cameraId } : undefined, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } } : false,
            audio: useMic ? { deviceId: micId ? { exact: micId } : undefined, echoCancellation: true, noiseSuppression: false, autoGainControl: true } : false,
        }).then(stream => {
            if (cancelled) { stopStream(stream); return; }
            streams.current.camera = stream;
            if (previewRef.current) previewRef.current.srcObject = useCamera ? stream : null;
            void refreshDevices();
            setStatus('');
        }).catch(error => setStatus(`Camera or microphone unavailable: ${error instanceof Error ? error.message : String(error)}`));
        return () => { cancelled = true; };
    }, [useCamera, useMic, cameraId, micId, phase, refreshDevices]);

    useEffect(() => () => {
        stopStream(streams.current.camera);
        stopStream(streams.current.screen);
        void streams.current.mix?.close();
    }, []);

    useEffect(() => {
        if (phase !== 'recording') return;
        const timer = setInterval(() => setElapsed((Date.now() - startedAt.current) / 1000), 250);
        return () => clearInterval(timer);
    }, [phase]);

    const acquireScreen = async (): Promise<MediaStream> => {
        if (isDesktop) {
            if (!sourceId) throw new Error('Choose a screen or window to record.');
            await desktopRecorder()!.selectSource({ id: sourceId, captureAudio: useComputerSound });
        }
        try {
            return await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: useComputerSound });
        } catch (error) {
            if (!useComputerSound) throw error;
            // Some systems cannot capture computer sound; record the screen and say so.
            const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 30 } }, audio: false });
            toast.warning('Computer sound is not available on this system; recording the screen without it.');
            return stream;
        }
    };

    const start = async () => {
        if (!useCamera && !useMic && !useScreen) { toast.error('Turn on at least one source.'); return; }
        try {
            const screenStream = useScreen ? await acquireScreen() : null;
            streams.current.screen = screenStream;
            const camera = streams.current.camera;
            setPhase('countdown');
            for (let n = 3; n > 0; n -= 1) { setCountdown(n); await new Promise(resolve => setTimeout(resolve, 1000)); }
            const recorders: LiveRecorder[] = [];
            if (screenStream) {
                const tracks: MediaStreamTrack[] = [...screenStream.getVideoTracks()];
                const systemAudio = screenStream.getAudioTracks();
                const micForScreen = !useCamera && camera ? camera.getAudioTracks() : [];
                if (systemAudio.length > 0 && micForScreen.length > 0) {
                    // Mix computer sound and voice into one track for the screen recording.
                    const mix = new AudioContext();
                    const destination = mix.createMediaStreamDestination();
                    mix.createMediaStreamSource(new MediaStream(systemAudio)).connect(destination);
                    mix.createMediaStreamSource(new MediaStream(micForScreen)).connect(destination);
                    streams.current.mix = mix;
                    tracks.push(...destination.stream.getAudioTracks());
                } else {
                    tracks.push(...systemAudio, ...micForScreen);
                }
                recorders.push(startRecorder(new MediaStream(tracks), 'screen'));
                screenStream.getVideoTracks()[0]?.addEventListener('ended', () => { void stop(); });
            }
            if (camera && useCamera) recorders.push(startRecorder(camera, 'camera'));
            else if (camera && useMic && !screenStream) recorders.push(startRecorder(new MediaStream(camera.getAudioTracks()), 'audio'));
            live.current = recorders;
            startedAt.current = Date.now();
            if (screenStream && isDesktop) await desktopRecorder()!.startCursor().catch(() => undefined);
            setElapsed(0);
            setPhase('recording');
        } catch (error) {
            setPhase('idle');
            stopStream(streams.current.screen);
            streams.current.screen = null;
            toast.error(`Could not start recording: ${error instanceof Error ? error.message : String(error)}`);
        }
    };

    const stop = async () => {
        if (live.current.length === 0) return;
        const recorders = live.current;
        live.current = [];
        const durationSeconds = (Date.now() - startedAt.current) / 1000;
        recorders.forEach(entry => { if (entry.recorder.state !== 'inactive') entry.recorder.stop(); });
        const cursor = isDesktop && streams.current.screen ? await desktopRecorder()!.stopCursor().catch(() => ({ samples: [] })) : { samples: [] };
        stopStream(streams.current.screen);
        streams.current.screen = null;
        void streams.current.mix?.close();
        streams.current.mix = null;
        setPhase('saving');
        try {
            const takeIndex = takes.filter(take => take.scene === scene).length + 1;
            const take: IndiiRecordedTake = { id: uuidv4(), scene, takeIndex, createdAt: new Date().toISOString(), durationSeconds };
            for (const [index, entry] of recorders.entries()) {
                setStatus(`Saving take (${index + 1} of ${recorders.length})…`);
                let blob = await entry.done;
                const finalize = desktopMedia()?.finalizeRecording;
                if (finalize && blob.type.startsWith('video/')) {
                    const fixed = await finalize({ data: await blob.arrayBuffer() }).catch(() => null);
                    if (fixed) blob = new Blob([fixed.data], { type: fixed.contentType });
                }
                const uploaded = await uploadEditorMedia(blob, 'recordings');
                const stream: IndiiTakeStream = { url: uploaded.url, storageUri: uploaded.storageUri, width: entry.width, height: entry.height, hasAudio: entry.hasAudio };
                if (entry.kind === 'screen' && cursor.samples.length > 0) {
                    stream.cursorTrack = cursor.samples.map(sample => ({ tUs: sample.tMs * 1000, x: sample.x, y: sample.y }));
                }
                take[entry.kind] = stream;
            }
            const state = useVideoEditorStore.getState();
            state.setProject({ ...state.project, takes: [...(state.project.takes ?? []), take] });
            setLastTake(take);
            setStatus(`Take ${takeIndex} saved (${durationSeconds.toFixed(1)} s).`);
        } catch (error) {
            setStatus(`The take could not be saved: ${error instanceof Error ? error.message : String(error)}`);
            toast.error('The take could not be saved.');
        } finally {
            setPhase('idle');
        }
    };

    const placeTake = (take: IndiiRecordedTake) => {
        const state = useVideoEditorStore.getState();
        const { project: next } = placeTakeOnTimeline(state.project, take, uuidv4);
        state.setProject(next);
        toast.success(`${take.scene}, take ${take.takeIndex} added to the timeline.`);
    };

    const busy = phase !== 'idle';
    const sceneTakes = takes.filter(take => take.scene === scene);

    return (
        <div className="space-y-3 p-3" data-testid="recorder-panel">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Circle size={12} className="text-red-500" /> Record</h3>

            <div className="relative aspect-video w-full overflow-hidden rounded bg-black">
                <video ref={previewRef} autoPlay muted playsInline className="h-full w-full object-cover" />
                {phase === 'countdown' && <div className="absolute inset-0 flex items-center justify-center text-5xl font-bold text-white">{countdown}</div>}
                {phase === 'recording' && <div className="absolute left-2 top-2 rounded bg-red-600 px-1.5 text-[11px] font-bold text-white">● {Math.floor(elapsed / 60)}:{String(Math.floor(elapsed % 60)).padStart(2, '0')}</div>}
                {showPrompter && <Teleprompter script={project.script ?? ''} scene={scene} running={phase === 'recording'} />}
            </div>

            <label className="block text-[11px] text-neutral-400">Scene
                <input list="recorder-scenes" value={scene} disabled={busy} onChange={e => setScene(e.target.value)} className="mt-0.5 w-full rounded border border-neutral-700 bg-neutral-900 px-2 py-1 text-xs" />
                <datalist id="recorder-scenes">{scenes.map(s => <option key={s.title} value={s.title} />)}</datalist>
            </label>

            <fieldset disabled={busy} className="space-y-1.5 text-[11px] text-neutral-300">
                <label className="flex items-center gap-2"><input type="checkbox" checked={useCamera} onChange={e => setUseCamera(e.target.checked)} /><Camera size={12} /> Camera</label>
                {useCamera && cameras.length > 0 && (
                    <select aria-label="Camera device" value={cameraId} onChange={e => setCameraId(e.target.value)} className="w-full rounded border border-neutral-700 bg-neutral-900 px-1 py-0.5">
                        <option value="">Default camera</option>
                        {cameras.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Camera'}</option>)}
                    </select>
                )}
                <label className="flex items-center gap-2"><input type="checkbox" checked={useMic} onChange={e => setUseMic(e.target.checked)} /><Mic size={12} /> Microphone</label>
                {useMic && mics.length > 0 && (
                    <select aria-label="Microphone device" value={micId} onChange={e => setMicId(e.target.value)} className="w-full rounded border border-neutral-700 bg-neutral-900 px-1 py-0.5">
                        <option value="">Default microphone</option>
                        {mics.map(d => <option key={d.deviceId} value={d.deviceId}>{d.label || 'Microphone'}</option>)}
                    </select>
                )}
                <label className="flex items-center gap-2"><input type="checkbox" checked={useScreen} onChange={e => setUseScreen(e.target.checked)} /><Monitor size={12} /> Screen</label>
                {useScreen && isDesktop && (
                    <div className="grid grid-cols-2 gap-1">
                        {sources.map(source => (
                            <button key={source.id} type="button" onClick={() => setSourceId(source.id)} title={source.name}
                                className={`overflow-hidden rounded border text-left ${sourceId === source.id ? 'border-white' : 'border-neutral-800'}`}>
                                {source.thumbnail && <img src={source.thumbnail} alt="" className="aspect-video w-full object-cover" />}
                                <span className="block truncate px-1 text-[10px]">{source.name}</span>
                            </button>
                        ))}
                    </div>
                )}
                {useScreen && !isDesktop && <p className="text-[10px] text-neutral-500">Your browser will ask which screen, window or tab to share.</p>}
                {useScreen && (
                    <label className="flex items-center gap-2"><input type="checkbox" checked={useComputerSound} onChange={e => setUseComputerSound(e.target.checked)} /><Volume2 size={12} /> Computer sound</label>
                )}
            </fieldset>

            <div className="flex gap-2">
                {phase === 'recording' ? (
                    <button type="button" onClick={() => void stop()} className="flex flex-1 items-center justify-center gap-1 rounded bg-white py-1.5 text-xs font-semibold text-black"><Square size={12} /> Stop</button>
                ) : (
                    <button type="button" disabled={busy} onClick={() => void start()} className="flex flex-1 items-center justify-center gap-1 rounded bg-red-600 py-1.5 text-xs font-semibold text-white disabled:opacity-40">
                        <Circle size={12} /> {phase === 'saving' ? 'Saving…' : sceneTakes.length > 0 ? 'Record another take' : 'Record'}
                    </button>
                )}
                <button type="button" onClick={() => setShowPrompter(v => !v)} className="rounded border border-neutral-700 px-2 text-[11px] text-neutral-300">{showPrompter ? 'Hide script' : 'Teleprompter'}</button>
            </div>
            {status && <p className="text-[10px] text-neutral-400" aria-live="polite">{status}</p>}

            {lastTake && phase === 'idle' && (
                <button type="button" onClick={() => { placeTake(lastTake); setLastTake(null); }} className="w-full rounded bg-white py-1.5 text-xs font-semibold text-black">
                    Use this take
                </button>
            )}

            {showPrompter && (
                <label className="block text-[11px] text-neutral-400">Script (a blank line starts a new scene; a first line ending in “:” names it)
                    <textarea rows={6} disabled={phase === 'recording'} value={project.script ?? ''} onChange={e => {
                        const state = useVideoEditorStore.getState();
                        state.setProject({ ...state.project, script: e.target.value });
                    }} className="mt-0.5 w-full rounded border border-neutral-700 bg-neutral-900 p-2 text-xs" />
                </label>
            )}

            {takes.length > 0 && (
                <div className="space-y-1">
                    <p className="text-[11px] font-semibold text-neutral-300">Takes</p>
                    {takes.slice().reverse().map(take => (
                        <div key={take.id} className="flex items-center justify-between rounded border border-neutral-800 px-2 py-1 text-[11px]">
                            <span className="text-neutral-300">{take.scene} · take {take.takeIndex} · {take.durationSeconds.toFixed(1)} s
                                {take.linkGroupId && project.clips.some(c => c.linkGroupId === take.linkGroupId) && <span className="ml-1 text-green-400">on timeline</span>}
                            </span>
                            <button type="button" disabled={busy} onClick={() => placeTake(take)} className="underline">Use</button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
