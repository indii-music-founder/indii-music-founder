import { Box, Clapperboard, Layers, Scissors } from 'lucide-react';
import type { VideoEditorState } from '@/modules/creative/video/store/videoEditorTypes';

interface VideoModeSwitcherProps {
    viewMode: VideoEditorState['viewMode'];
    setViewMode: VideoEditorState['setViewMode'];
}

/** The video module's Director / Timeline Editor / Storyboard / 3D Blender switch. */
export function VideoModeSwitcher({ viewMode, setViewMode }: VideoModeSwitcherProps) {
    return (
        <div
            className="absolute top-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-0.5 bg-black/80 border border-white/20 rounded-full p-1 shadow-2xl backdrop-blur-xl"
            data-testid="video-mode-switcher"
            role="tablist"
            aria-label="Video production mode"
        >
            <button
                role="tab"
                aria-selected={viewMode === 'director'}
                onClick={() => setViewMode('director')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${
                    viewMode === 'director'
                        ? 'bg-white/20 text-white shadow-sm ring-1 ring-white/20'
                        : 'text-gray-300 hover:text-white hover:bg-white/10'
                }`}
                title="Director — generate &amp; preview video (⌘E to toggle)"
                data-testid="video-mode-director"
            >
                <Clapperboard size={13} className={viewMode === 'director' ? 'text-green-400' : 'text-gray-400'} />
                <span>Director</span>
            </button>
            <button
                role="tab"
                aria-selected={viewMode === 'editor'}
                onClick={() => setViewMode('editor')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${
                    viewMode === 'editor'
                        ? 'bg-white/20 text-white shadow-sm ring-1 ring-white/20'
                        : 'text-gray-300 hover:text-white hover:bg-white/10'
                }`}
                title="Timeline Editor — cut, trim &amp; arrange clips (⌘E to toggle)"
                data-testid="video-mode-editor"
            >
                <Scissors size={13} className={viewMode === 'editor' ? 'text-blue-400' : 'text-gray-400'} />
                <span>Timeline Editor</span>
                <kbd className="hidden md:inline-block ml-0.5 px-1 py-0.2 text-[9px] font-mono rounded bg-white/10 text-gray-400 border border-white/10">⌘E</kbd>
            </button>
            <button
                role="tab"
                aria-selected={viewMode === 'storyboard'}
                onClick={() => setViewMode('storyboard')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${
                    viewMode === 'storyboard'
                        ? 'bg-white/20 text-white shadow-sm ring-1 ring-white/20'
                        : 'text-gray-300 hover:text-white hover:bg-white/10'
                }`}
                title="Storyboard — plan &amp; sequence your shots"
                data-testid="video-mode-storyboard"
            >
                <Layers size={13} className={viewMode === 'storyboard' ? 'text-indigo-400' : 'text-gray-400'} />
                <span>Storyboard</span>
            </button>
            <button
                role="tab"
                aria-selected={viewMode === '3d'}
                onClick={() => setViewMode('3d')}
                className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-[11px] font-bold uppercase tracking-wider transition-all ${
                    viewMode === '3d'
                        ? 'bg-cyan-500/20 text-cyan-300 shadow-sm ring-1 ring-cyan-500/30'
                        : 'text-gray-300 hover:text-white hover:bg-white/10'
                }`}
                title="3D Blender — render 3D music videos, audio tunnels & turntables"
                data-testid="video-mode-3d"
            >
                <Box size={13} className={viewMode === '3d' ? 'text-cyan-400' : 'text-gray-400'} />
                <span>3D Blender</span>
            </button>
        </div>
    );
}
