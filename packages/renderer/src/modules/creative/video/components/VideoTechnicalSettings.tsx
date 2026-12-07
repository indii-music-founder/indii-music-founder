import { useCallback, useState } from 'react';
import { ChevronDown, ChevronUp, Hash, Settings, Shuffle } from 'lucide-react';
import type { StoreState } from '@/core/store';

interface VideoTechnicalSettingsProps {
    /** The workspace is in its narrow, focused layout. */
    focused: boolean;
    studioControls: StoreState['studioControls'];
    setStudioControls: StoreState['setStudioControls'];
    /** The selected video's generation metadata (JSON), to offer its seed again. */
    activeVideoMeta: string | undefined;
}

/** The video Director's collapsible technical settings: seed entry, a random seed, and reuse of the selected video's seed. */
export function VideoTechnicalSettings({ focused, studioControls, setStudioControls, activeVideoMeta }: VideoTechnicalSettingsProps) {
    const [showSettings, setShowSettings] = useState(false);

    const randomizeSeed = useCallback(() => {
        const rand = () => {
            const randValues = new Uint32Array(1);
            crypto.getRandomValues(randValues);
            return (randValues[0] ?? 0) / 4294967295;
        };
        const newSeed = Math.floor(rand() * 2147483647).toString();
        setStudioControls({ seed: newSeed });
    }, [setStudioControls]);

    return (
        <div
            className={`absolute right-3 top-3 z-30 ${
                focused
                    ? 'w-[min(18rem,calc(100%-4.5rem))]'
                    : 'w-72'
            }`}
            data-testid="video-technical-settings"
        >
            <button
                onClick={() => setShowSettings(s => !s)}
                data-testid="toggle-settings-btn"
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-white/5 border border-white/10 text-gray-400 hover:text-white hover:bg-white/10 transition-all text-[10px] font-bold uppercase tracking-wider mb-1 ml-auto"
                aria-label="Toggle Technical Settings"
                aria-expanded={showSettings}
            >
                <Settings size={12} />
                Settings
                {showSettings ? <ChevronDown size={12} /> : <ChevronUp size={12} />}
            </button>

            {showSettings && (
                <div className="glass max-h-[min(30rem,calc(100vh-8rem))] overflow-y-auto rounded-xl p-4 space-y-3 border border-white/10 shadow-2xl shadow-black/60 animate-in fade-in slide-in-from-top-2 duration-200">
                    {/* Seed Control */}
                    <div className="space-y-1.5">
                        <label className="text-[10px] font-bold text-gray-400 uppercase tracking-wider flex items-center gap-1.5">
                            <Hash size={10} className="text-blue-400" />
                            Seed (Reproducibility)
                        </label>
                        <div className="flex items-center gap-2">
                            <input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={studioControls.seed || ''}
                                onChange={(e) => {
                                    const val = e.target.value.replace(/[^0-9]/g, '');
                                    setStudioControls({ seed: val });
                                }}
                                placeholder="Random"
                                data-testid="seed-input"
                                aria-label="Seed value for reproducible generation"
                                className="flex-1 bg-black/40 border border-white/10 rounded-lg px-3 py-1.5 text-xs text-white placeholder-gray-600 focus:ring-1 focus:ring-blue-500/50 focus:border-blue-500/30 outline-none font-mono transition-all"
                            />
                            <button
                                onClick={randomizeSeed}
                                data-testid="randomize-seed-btn"
                                title="Generate random seed"
                                aria-label="Generate random seed"
                                className="p-2 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 hover:bg-blue-500/20 hover:text-blue-300 transition-all"
                            >
                                <Shuffle size={14} />
                            </button>
                            {studioControls.seed && (
                                <button
                                    onClick={() => setStudioControls({ seed: '' })}
                                    data-testid="clear-seed-btn"
                                    title="Clear seed (use random)"
                                    aria-label="Clear seed"
                                    className="p-2 rounded-lg bg-white/5 border border-white/10 text-gray-500 hover:text-red-400 hover:bg-red-500/10 transition-all"
                                >
                                    ×
                                </button>
                            )}
                        </div>
                        <p className="text-[9px] text-gray-600 leading-snug">
                            {studioControls.seed
                                ? `Seed: ${studioControls.seed} — Same prompt + seed = same output`
                                : 'Empty = random seed each generation'
                            }
                        </p>
                    </div>

                    {/* Last used seed from active video */}
                    {activeVideoMeta && (() => {
                        try {
                            const meta = JSON.parse(activeVideoMeta);
                            const usedSeed = meta?.seed;
                            if (usedSeed) {
                                return (
                                    <button
                                        onClick={() => setStudioControls({ seed: String(usedSeed) })}
                                        data-testid="reuse-seed-btn"
                                        className="w-full flex items-center gap-2 px-3 py-2 rounded-lg bg-green-500/5 border border-green-500/20 text-green-400 hover:bg-green-500/10 transition-all text-[10px] font-bold"
                                    >
                                        <Hash size={10} />
                                        Reuse seed from selected: {usedSeed}
                                    </button>
                                );
                            }
                        } catch { /* ignore */ }
                        return null;
                    })()}
                </div>
            )}
        </div>
    );
}
