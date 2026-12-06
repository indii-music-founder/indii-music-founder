import type { StoreState } from '@/core/store';

interface OmniLyricOverlayProps {
    text: string;
    typographyStyle: StoreState['studioControls']['typographyStyle'];
}

/** Kinetic lyric typography previewed over the Omni stage. */
export function OmniLyricOverlay({ text, typographyStyle }: OmniLyricOverlayProps) {
    return (
        <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-20 text-center select-none max-w-lg px-6 py-3 rounded-xl backdrop-blur-md border border-white/10 shadow-2xl bg-black/60">
            <p className={`text-base font-bold tracking-wide transition-all ${
                typographyStyle === 'cyberpunk' ? 'font-mono text-green-400 uppercase tracking-widest animate-pulse' :
                typographyStyle === 'kinetic-neon' ? 'font-black tracking-tighter text-transparent bg-clip-text bg-gradient-to-r from-cyan-400 to-blue-500 uppercase' :
                typographyStyle === 'liquid-gold' ? 'font-serif italic text-transparent bg-clip-text bg-gradient-to-r from-amber-200 via-yellow-400 to-amber-200 drop-shadow-md' :
                'font-sans text-white font-medium tracking-normal'
            }`}>
                {text}
            </p>
            <span className="text-[7px] text-gray-500 font-mono block mt-1 uppercase tracking-widest">{typographyStyle} OVERLAY</span>
        </div>
    );
}
