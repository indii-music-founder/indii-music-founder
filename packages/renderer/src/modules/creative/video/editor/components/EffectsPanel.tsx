/** Add screen effects and zooms at the playhead (ISSUE-1840, ISSUE-1845). */
import React from 'react';
import { v4 as uuidv4 } from 'uuid';
import { ArrowUpRight, Droplets, Square, SunDim, ZoomIn } from 'lucide-react';

import type { IndiiEffectKind } from '@indii/shared';
import { useVideoEditorStore } from '@/modules/creative/video/store/videoEditorStore';
import { addEffectClip, EFFECT_LABELS, visualClipAt } from '@/modules/creative/video/editing/effects';
import { toast } from '@/core/context/ToastContext';

const KINDS: Array<{ kind: IndiiEffectKind; icon: React.ReactNode; hint: string }> = [
    { kind: 'zoom', icon: <ZoomIn size={14} />, hint: 'Zoom into part of the video under the playhead' },
    { kind: 'blur', icon: <Droplets size={14} />, hint: 'Blur sensitive information in a region' },
    { kind: 'highlight', icon: <SunDim size={14} />, hint: 'Dim everything except a region' },
    { kind: 'box', icon: <Square size={14} />, hint: 'Draw a box around something' },
    { kind: 'arrow', icon: <ArrowUpRight size={14} />, hint: 'Point at something' },
];

export function EffectsPanel() {
    const fps = useVideoEditorStore(state => state.project.fps) || 30;
    const add = (kind: IndiiEffectKind) => {
        const state = useVideoEditorStore.getState();
        const at = Math.round(state.currentTime);
        const target = kind === 'zoom' ? visualClipAt(state.project, at) : undefined;
        if (kind === 'zoom' && !target) { toast.error('Move the playhead over a video or image to zoom into it.'); return; }
        const { project, clip } = addEffectClip(state.project, kind, at, fps * 3, uuidv4,
            target ? { effect: { kind: 'zoom', zoom: { level: 1.8, focusX: 0.5, focusY: 0.5, easeSeconds: 0.45, targetClipId: target.id } } } : {});
        state.setProject(project);
        state.setSelectedClipId(clip.id);
    };
    return (
        <div className="space-y-3 p-3" data-testid="effects-panel">
            <h3 className="text-sm font-semibold">Effects</h3>
            <p className="text-[10px] text-neutral-500">Adds a 3-second effect at the playhead on the Effects track. Drag its edges to change when it shows; set the region and look in Properties.</p>
            <div className="grid grid-cols-2 gap-2">
                {KINDS.map(({ kind, icon, hint }) => (
                    <button key={kind} type="button" title={hint} onClick={() => add(kind)}
                        className="flex items-center gap-1.5 rounded border border-neutral-800 px-2 py-2 text-xs text-neutral-200 hover:bg-neutral-900">
                        {icon} {EFFECT_LABELS[kind]}
                    </button>
                ))}
            </div>
        </div>
    );
}
