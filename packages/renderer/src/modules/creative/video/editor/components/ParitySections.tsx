/**
 * Clip property sections for the parity features: color (ISSUE-1845), effect
 * settings (ISSUE-1840), voice enhancement (ISSUE-1843), camera background
 * (ISSUE-1842) and cursor styling (ISSUE-1841).
 */
import React, { memo, useCallback, useMemo, useRef, useState } from 'react';

import type { IndiiEffect } from '@indii/shared';
import { PanelSection, PropertyRow } from '@/components/studio/PropertiesPanel';
import type { VideoClip } from '@/modules/creative/video/store/videoEditorStore';
import { StyledInput, StyledRange, StyledSelect } from '@/modules/creative/video/editor/components/VideoPropertyInputs';
import { enhanceClipAudio, type EnhanceMode } from '@/modules/creative/video/services/AudioEnhanceService';
import { applyBackgroundEffect } from '@/modules/creative/video/services/BackgroundEffectService';
import { toast } from '@/core/context/ToastContext';

interface SectionProps {
    selectedClip: VideoClip;
    updateClip: (id: string, updates: Partial<VideoClip>) => void;
}

const errorText = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const percent = (value: number | undefined): number => Math.round((value ?? 0) * 100);

export const ColorSection = memo(({ selectedClip, updateClip }: SectionProps) => {
    const adjust = useMemo(() => selectedClip.colorAdjust ?? {}, [selectedClip.colorAdjust]);
    const set = useCallback((key: 'brightness' | 'contrast' | 'saturation', raw: string) => {
        const value = Math.max(-100, Math.min(100, Number(raw))) / 100;
        const next = { ...adjust, [key]: value };
        const empty = !next.brightness && !next.contrast && !next.saturation;
        updateClip(selectedClip.id, { colorAdjust: empty ? undefined : next });
    }, [adjust, selectedClip.id, updateClip]);
    return (
        <PanelSection title="Color" defaultOpen={false}>
            {(['brightness', 'contrast', 'saturation'] as const).map(key => (
                <PropertyRow key={key} label={key[0]!.toUpperCase() + key.slice(1)}>
                    <StyledRange
                        type="range" min={-100} max={100} step={1}
                        value={percent(adjust[key])}
                        aria-label={`${key} adjustment`}
                        onChange={event => set(key, event.target.value)}
                    />
                    <span className="w-8 text-right text-[10px] text-neutral-400">{percent(adjust[key])}</span>
                </PropertyRow>
            ))}
            {selectedClip.colorAdjust && (
                <button type="button" className="mt-1 text-[11px] text-neutral-400 underline" onClick={() => updateClip(selectedClip.id, { colorAdjust: undefined })}>
                    Reset color
                </button>
            )}
        </PanelSection>
    );
});
ColorSection.displayName = 'ColorSection';

export const EffectSection = memo(({ selectedClip, updateClip }: SectionProps) => {
    const effect = selectedClip.effect;
    if (!effect) return null;
    const setEffect = (changes: Partial<IndiiEffect>) => updateClip(selectedClip.id, { effect: { ...effect, ...changes } });
    const num = (value: string, fallback: number) => (Number.isFinite(Number(value)) ? Number(value) : fallback);
    return (
        <PanelSection title={`${effect.kind[0]!.toUpperCase()}${effect.kind.slice(1)} effect`}>
            {effect.kind === 'blur' && (
                <PropertyRow label="Blur">
                    <StyledRange type="range" min={1} max={60} value={effect.blurPx ?? 18} aria-label="Blur strength" onChange={e => setEffect({ blurPx: num(e.target.value, 18) })} />
                </PropertyRow>
            )}
            {effect.kind === 'highlight' && (
                <PropertyRow label="Dim">
                    <StyledRange type="range" min={10} max={90} value={Math.round((effect.dimOpacity ?? 0.55) * 100)} aria-label="Dim outside" onChange={e => setEffect({ dimOpacity: num(e.target.value, 55) / 100 })} />
                </PropertyRow>
            )}
            {(effect.kind === 'box' || effect.kind === 'arrow' || effect.kind === 'highlight') && (
                <>
                    <PropertyRow label="Color">
                        <input type="color" aria-label="Effect color" value={effect.color ?? '#F5B13D'} onChange={e => setEffect({ color: e.target.value })} className="h-6 w-10 bg-transparent" />
                    </PropertyRow>
                    <PropertyRow label="Line">
                        <StyledRange type="range" min={1} max={30} value={effect.strokeWidth ?? 6} aria-label="Line width" onChange={e => setEffect({ strokeWidth: num(e.target.value, 6) })} />
                    </PropertyRow>
                </>
            )}
            {effect.kind === 'arrow' && effect.arrow && (
                (['fromX', 'fromY', 'toX', 'toY'] as const).map(key => (
                    <PropertyRow key={key} label={key}>
                        <StyledInput type="number" min={0} max={100} value={Math.round(effect.arrow![key] * 100)} aria-label={`Arrow ${key} percent`}
                            onChange={e => setEffect({ arrow: { ...effect.arrow!, [key]: Math.max(0, Math.min(100, num(e.target.value, 0))) / 100 } })} />
                    </PropertyRow>
                ))
            )}
            {effect.kind === 'zoom' && effect.zoom && (
                <>
                    <PropertyRow label="Level">
                        <StyledRange type="range" min={110} max={400} value={Math.round(effect.zoom.level * 100)} aria-label="Zoom level"
                            onChange={e => setEffect({ zoom: { ...effect.zoom!, level: num(e.target.value, 180) / 100 } })} />
                        <span className="w-8 text-right text-[10px] text-neutral-400">{effect.zoom.level.toFixed(1)}×</span>
                    </PropertyRow>
                    {(['focusX', 'focusY'] as const).map(key => (
                        <PropertyRow key={key} label={key === 'focusX' ? 'Focus X' : 'Focus Y'}>
                            <StyledRange type="range" min={0} max={100} value={Math.round(effect.zoom![key] * 100)} aria-label={key}
                                onChange={e => setEffect({ zoom: { ...effect.zoom!, [key]: num(e.target.value, 50) / 100 } })} />
                        </PropertyRow>
                    ))}
                    <PropertyRow label="Ease (s)">
                        <StyledInput type="number" min={0.1} max={3} step={0.05} value={effect.zoom.easeSeconds ?? 0.45} aria-label="Zoom ease seconds"
                            onChange={e => setEffect({ zoom: { ...effect.zoom!, easeSeconds: num(e.target.value, 0.45) } })} />
                    </PropertyRow>
                </>
            )}
            {effect.kind !== 'arrow' && effect.kind !== 'zoom' && (
                <p className="mt-1 text-[10px] text-neutral-500">Set the region with X, Y, width and height under Transform.</p>
            )}
        </PanelSection>
    );
});
EffectSection.displayName = 'EffectSection';

export const VoiceSection = memo(({ selectedClip, updateClip }: SectionProps) => {
    const enhance = selectedClip.audioEnhance;
    const [mode, setMode] = useState<EnhanceMode>(enhance && enhance.mode !== 'off' ? enhance.mode : 'extended');
    const [noise, setNoise] = useState(Math.round((enhance?.noiseReduction ?? 0.5) * 100));
    const [busy, setBusy] = useState(false);
    const [status, setStatus] = useState('');
    const fresh = Boolean(enhance?.processedAudioSrc && enhance.processedFromSrc === selectedClip.src && enhance.mode !== 'off');
    const src = selectedClip.src;

    const run = async () => {
        if (!src) return;
        setBusy(true);
        setStatus('Processing audio…');
        try {
            const result = await enhanceClipAudio(src, mode, noise / 100);
            updateClip(selectedClip.id, { audioEnhance: result.audioEnhance });
            setStatus(result.engine === 'ffmpeg' ? 'Enhanced with FFmpeg denoise and loudness.' : 'Enhanced in the browser (lighter denoise than the desktop app).');
        } catch (error) {
            setStatus(errorText(error));
            toast.error(`Voice enhancement failed: ${errorText(error)}`);
        } finally {
            setBusy(false);
        }
    };

    return (
        <PanelSection title="Voice" defaultOpen={false}>
            <PropertyRow label="Enhance">
                <StyledSelect value={mode} aria-label="Enhance voice mode" onChange={e => setMode(e.target.value as EnhanceMode)}>
                    <option value="minimal">Minimal — level and loudness</option>
                    <option value="extended">Extended — adds EQ and compression</option>
                </StyledSelect>
            </PropertyRow>
            <PropertyRow label="Remove noise">
                <StyledRange type="range" min={0} max={100} value={noise} aria-label="Noise removal strength" onChange={e => setNoise(Number(e.target.value))} />
                <span className="w-8 text-right text-[10px] text-neutral-400">{noise}</span>
            </PropertyRow>
            <div className="mt-2 flex gap-2">
                <button type="button" disabled={busy || !src} onClick={() => void run()}
                    className="rounded bg-white px-2 py-1 text-[11px] font-semibold text-black disabled:opacity-40">
                    {busy ? 'Working…' : fresh ? 'Re-process' : 'Enhance voice'}
                </button>
                {enhance && enhance.mode !== 'off' && (
                    <button type="button" disabled={busy} className="rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-300"
                        onClick={() => updateClip(selectedClip.id, { audioEnhance: { ...enhance, mode: 'off' } })}>
                        Use original
                    </button>
                )}
            </div>
            <p className="mt-1 text-[10px] text-neutral-500" aria-live="polite">
                {status || (fresh ? 'Enhanced audio is in use.' : enhance?.processedAudioSrc ? 'Enhanced audio is out of date or off.' : 'Original audio.')}
            </p>
        </PanelSection>
    );
});
VoiceSection.displayName = 'VoiceSection';

export const CameraBackgroundSection = memo(({ selectedClip, updateClip }: SectionProps) => {
    const current = selectedClip.backgroundEffect;
    const [mode, setMode] = useState<'remove' | 'blur' | 'replace'>(current?.mode ?? 'blur');
    const [blurPx, setBlurPx] = useState(current?.blurPx ?? 14);
    const [color, setColor] = useState(current?.replaceColor ?? '#101014');
    const [imageUrl, setImageUrl] = useState(current?.replaceImageSrc ?? '');
    const [progress, setProgress] = useState<number | null>(null);
    const [status, setStatus] = useState('');
    const abortRef = useRef<AbortController | null>(null);

    const original = current?.originalSrc ?? selectedClip.src;
    const run = async () => {
        if (!original) return;
        const controller = new AbortController();
        abortRef.current = controller;
        setProgress(0);
        setStatus('Processing — the clip plays through once.');
        try {
            const result = await applyBackgroundEffect(original, { mode, blurPx, replaceColor: color, replaceImageSrc: imageUrl || undefined }, setProgress, controller.signal);
            updateClip(selectedClip.id, {
                src: result.processedSrc,
                canonicalSourceUri: result.storageUri,
                backgroundEffect: {
                    mode, blurPx, replaceColor: color, replaceImageSrc: imageUrl || undefined,
                    processedSrc: result.processedSrc,
                    originalSrc: original,
                    originalCanonicalSourceUri: current?.originalCanonicalSourceUri ?? selectedClip.canonicalSourceUri,
                },
            });
            setStatus('Background applied.');
        } catch (error) {
            setStatus(errorText(error));
            toast.error(`Background processing failed: ${errorText(error)}`);
        } finally {
            setProgress(null);
            abortRef.current = null;
        }
    };

    const restore = () => {
        if (!current) return;
        updateClip(selectedClip.id, { src: current.originalSrc, canonicalSourceUri: current.originalCanonicalSourceUri, backgroundEffect: undefined });
        setStatus('Original camera restored.');
    };

    return (
        <PanelSection title="Camera background" defaultOpen={false}>
            <PropertyRow label="Mode">
                <StyledSelect value={mode} aria-label="Background mode" onChange={e => setMode(e.target.value as typeof mode)}>
                    <option value="blur">Blur background</option>
                    <option value="remove">Remove background</option>
                    <option value="replace">Replace background</option>
                </StyledSelect>
            </PropertyRow>
            {mode === 'blur' && (
                <PropertyRow label="Blur">
                    <StyledRange type="range" min={2} max={40} value={blurPx} aria-label="Background blur" onChange={e => setBlurPx(Number(e.target.value))} />
                </PropertyRow>
            )}
            {mode === 'replace' && (
                <>
                    <PropertyRow label="Color">
                        <input type="color" aria-label="Replacement color" value={color} onChange={e => setColor(e.target.value)} className="h-6 w-10 bg-transparent" />
                    </PropertyRow>
                    <PropertyRow label="Image URL">
                        <StyledInput type="url" placeholder="Optional image" value={imageUrl} aria-label="Replacement image URL" onChange={e => setImageUrl(e.target.value)} />
                    </PropertyRow>
                </>
            )}
            <div className="mt-2 flex gap-2">
                {progress === null ? (
                    <button type="button" disabled={!original} onClick={() => void run()} className="rounded bg-white px-2 py-1 text-[11px] font-semibold text-black disabled:opacity-40">
                        {current ? 'Re-apply' : 'Apply'}
                    </button>
                ) : (
                    <button type="button" onClick={() => abortRef.current?.abort()} className="rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-300">
                        Stop ({Math.round(progress * 100)}%)
                    </button>
                )}
                {current && progress === null && (
                    <button type="button" onClick={restore} className="rounded border border-neutral-700 px-2 py-1 text-[11px] text-neutral-300">Turn off</button>
                )}
            </div>
            <p className="mt-1 text-[10px] text-neutral-500" aria-live="polite">{status || 'Runs on this device; your original stays restorable.'}</p>
        </PanelSection>
    );
});
CameraBackgroundSection.displayName = 'CameraBackgroundSection';

export const CursorSection = memo(({ selectedClip, updateClip }: SectionProps) => {
    if (!selectedClip.cursorTrack || selectedClip.cursorTrack.length === 0) return null;
    const style = selectedClip.cursorStyle ?? { enabled: false, size: 56, color: '#F5B13D' };
    const set = (changes: Partial<typeof style>) => updateClip(selectedClip.id, { cursorStyle: { ...style, ...changes } });
    return (
        <PanelSection title="Cursor" defaultOpen={false}>
            <PropertyRow label="Highlight">
                <input type="checkbox" checked={style.enabled} aria-label="Highlight cursor" onChange={e => set({ enabled: e.target.checked })} />
            </PropertyRow>
            <PropertyRow label="Size">
                <StyledRange type="range" min={20} max={160} value={style.size ?? 56} aria-label="Cursor ring size" onChange={e => set({ size: Number(e.target.value) })} />
            </PropertyRow>
            <PropertyRow label="Color">
                <input type="color" aria-label="Cursor ring color" value={style.color ?? '#F5B13D'} onChange={e => set({ color: e.target.value })} className="h-6 w-10 bg-transparent" />
            </PropertyRow>
            <p className="mt-1 text-[10px] text-neutral-500">{selectedClip.cursorTrack.length} pointer positions recorded with this take.</p>
        </PanelSection>
    );
});
CursorSection.displayName = 'CursorSection';
