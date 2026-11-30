import React from 'react';
import { useStore } from '@/core/store';
import { ImageIcon, Video, Sparkles } from 'lucide-react';

const MODES = [
    { id: 'canvas', label: 'Image Studio', icon: ImageIcon, gen: 'image' as const },
    { id: 'video_production', label: 'Video Studio', icon: Video, gen: 'video' as const },
    { id: 'omni', label: 'Omni Remix', icon: Sparkles, gen: 'video' as const },
] as const;

export default function CanvasModePicker() {
    const viewMode = useStore(state => state.viewMode);
    const setViewMode = useStore(state => state.setViewMode);
    const setGenerationMode = useStore(state => state.setGenerationMode);

    const handleSelectMode = (mode: typeof MODES[number]) => {
        setViewMode(mode.id);
        setGenerationMode(mode.gen);
    };

    return (
        <div
            className="flex shrink-0 items-center rounded-full border border-white/10 bg-black/60 p-0.5 shadow-lg backdrop-blur-md"
            data-testid="canvas-mode-picker"
            role="group"
            aria-label="Creative studio mode"
        >
            {MODES.map((mode) => {
                const isActive = viewMode === mode.id;
                const Icon = mode.icon;
                return (
                    <button
                        key={mode.id}
                        type="button"
                        onClick={() => handleSelectMode(mode)}
                        aria-label={mode.label}
                        title={mode.label}
                        aria-pressed={isActive}
                        data-testid={`canvas-mode-${mode.id}`}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider transition-all ${
                            isActive 
                                ? 'bg-white/20 text-white shadow-sm' 
                                : 'text-gray-400 hover:text-white hover:bg-white/10'
                        }`}
                    >
                        <Icon size={14} className={isActive ? 'text-green-400' : 'opacity-70'} />
                        <span className={isActive ? 'hidden @lg:block' : 'hidden @6xl:block'}>{mode.label}</span>
                    </button>
                );
            })}
        </div>
    );
}
