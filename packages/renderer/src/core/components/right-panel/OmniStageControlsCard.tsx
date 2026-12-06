import { Eye, Music, Shield, Sparkles } from 'lucide-react';
import type { z } from 'zod';
import type { StoreState } from '@/core/store';
import type { AspectRatioSchema } from '@/modules/creative/video/schemas';
import SectionCard from '@/components/ui/SectionCard';

type AspectRatio = z.infer<typeof AspectRatioSchema>;

interface OmniStageControlsCardProps {
    isOpen: boolean;
    onToggle: () => void;
    studioControls: StoreState['studioControls'];
    setStudioControls: StoreState['setStudioControls'];
}

/** Studio Controls' Omni stage card: aspect ratio, duration and the Omni task options. */
export function OmniStageControlsCard({ isOpen, onToggle, studioControls, setStudioControls }: OmniStageControlsCardProps) {
    return (
        <SectionCard
            isOpen={isOpen}
            onToggle={onToggle}
            title={
                <div className="flex items-center justify-between w-full">
                    <span>Omni Stage Controls</span>
                    <span className="text-[9px] text-green-400 font-mono font-medium ml-2 bg-green-500/10 px-1.5 py-0.5 rounded animate-pulse">
                        Omni Active
                    </span>
                </div>
            }
            icon={<Sparkles className="text-green-400" size={14} />}
        >
            <div className="space-y-4">
                <div className="space-y-1.5">
                    <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Generator</span>
                    <div className="flex items-center gap-1.5 p-2 bg-black/60 rounded-lg border border-green-500/20 font-mono text-[9px] text-green-400 font-bold">
                        4 task modes
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                    <label className="space-y-1.5">
                        <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Aspect ratio</span>
                        <select
                            aria-label="Omni aspect ratio"
                            value={studioControls.aspectRatio === '9:16' ? '9:16' : '16:9'}
                            onChange={(event) => setStudioControls({ aspectRatio: event.target.value as AspectRatio })}
                            className="w-full bg-black/60 text-[9px] p-2 rounded-lg border border-white/10 outline-none text-gray-200 font-mono"
                        >
                            <option value="16:9">16:9 Landscape</option>
                            <option value="9:16">9:16 Portrait</option>
                        </select>
                    </label>
                    <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                            <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Duration</span>
                            <span className="text-[9px] text-green-400 font-mono">{Math.min(10, Math.max(3, studioControls.duration || 8))}s</span>
                        </div>
                        <input
                            aria-label="Omni duration"
                            type="range"
                            min="3"
                            max="10"
                            step="1"
                            value={Math.min(10, Math.max(3, studioControls.duration || 8))}
                            onChange={(event) => setStudioControls({ duration: Number(event.target.value) })}
                            className="w-full accent-purple-500 bg-black/45 h-1 rounded-full outline-none cursor-pointer"
                        />
                    </div>
                </div>

                <div className="flex items-center justify-between p-2 bg-black/40 rounded-xl border border-white/5 font-mono">
                    <span className="text-[9px] text-gray-400">HD 720p · 24 fps</span>
                    <span className="text-[9px] text-green-400">~${(Math.min(10, Math.max(3, studioControls.duration || 8)) * 0.1).toFixed(2)}</span>
                </div>

                <div className="flex items-center justify-between p-2 bg-black/40 rounded-xl border border-white/5">
                    <div className="flex flex-col">
                        <span className="text-[10px] font-bold text-white uppercase tracking-wider font-mono flex items-center gap-1">
                            <Eye size={11} className={studioControls.characterXRay ? 'text-emerald-400' : 'text-gray-400'} />
                            Character X-Ray
                        </span>
                        <span className="text-[8px] text-gray-500 font-mono">Lock skeletal posture</span>
                    </div>
                    <button
                        onClick={() => setStudioControls({ characterXRay: !studioControls.characterXRay })}
                        className={`w-7 h-4 rounded-full relative transition-all ${studioControls.characterXRay ? 'bg-emerald-600' : 'bg-gray-800'}`}
                    >
                        <div className={`absolute top-0.5 left-0.5 w-3 h-3 rounded-full bg-white transition-transform ${studioControls.characterXRay ? 'translate-x-3.5' : 'translate-x-0'}`} />
                    </button>
                </div>

                <div className="space-y-1.5">
                    <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Performance Pose Preset</span>
                    <select
                        value={studioControls.activePosePreset}
                        onChange={(e) => setStudioControls({ activePosePreset: e.target.value })}
                        className="w-full bg-black/60 text-[9px] p-2 rounded-lg border border-white/10 outline-none text-gray-200 font-mono"
                    >
                        <option value="guitar_solo">Guitar Solo</option>
                        <option value="mic_stand_lean">Mic Stand Lean</option>
                        <option value="dj_stance">DJ Mixer Deck</option>
                        <option value="vocal_belting">Vocal Belting</option>
                        <option value="t_pose">Skeletal T-Pose</option>
                    </select>
                </div>

                <div className="space-y-2">
                    <div className="flex justify-between text-[10px] font-bold text-gray-500 uppercase font-mono tracking-wide">
                        <span>Pose Preservation</span>
                        <span className="text-green-400">{(studioControls.posePreservation * 100).toFixed(0)}%</span>
                    </div>
                    <input
                        type="range" min="0" max="1" step="0.05"
                        value={studioControls.posePreservation}
                        onChange={(e) => setStudioControls({ posePreservation: parseFloat(e.target.value) })}
                        className="w-full accent-purple-500 bg-black/45 h-1 rounded-full outline-none cursor-pointer"
                    />
                </div>

                <div className="space-y-2">
                    <div className="flex justify-between text-[10px] font-bold text-gray-500 uppercase font-mono tracking-wide">
                        <span>Beat Motion Pulse</span>
                        <span className="text-green-400">{(studioControls.beatPulse * 100).toFixed(0)}%</span>
                    </div>
                    <input
                        type="range" min="0" max="1" step="0.05"
                        value={studioControls.beatPulse}
                        onChange={(e) => setStudioControls({ beatPulse: parseFloat(e.target.value) })}
                        className="w-full accent-purple-500 bg-black/45 h-1 rounded-full outline-none cursor-pointer"
                    />
                </div>

                <div className="space-y-1.5">
                    <div className="flex justify-between items-center text-[9px] font-bold text-gray-500 uppercase font-mono tracking-widest">
                        <span>Waveform Theme Color</span>
                        <span className="font-mono text-green-400 text-[8px]">{studioControls.visualizerColor}</span>
                    </div>
                    <div className="flex items-center gap-2 p-1.5 bg-black/40 rounded-lg border border-white/5">
                        <input
                            type="color"
                            value={studioControls.visualizerColor}
                            onChange={(e) => setStudioControls({ visualizerColor: e.target.value })}
                            className="w-6 h-5 rounded border border-white/20 bg-transparent outline-none cursor-pointer"
                        />
                        <div className="flex gap-1.5">
                            {['#8B5CF6', '#3B82F6', '#10B981', '#F59E0B', '#EF4444'].map((color) => (
                                <button
                                    key={color}
                                    onClick={() => setStudioControls({ visualizerColor: color })}
                                    className="w-4 h-4 rounded-full border border-white/10"
                                    style={{ backgroundColor: color }}
                                />
                            ))}
                        </div>
                    </div>
                </div>

                <div className="space-y-1.5 border-t border-white/5 pt-3">
                    <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono flex items-center gap-1"><Music size={11} className="text-green-400" /> Kinetic Lyric Text</span>
                    <textarea
                        value={studioControls.lyricsText}
                        onChange={(e) => setStudioControls({ lyricsText: e.target.value })}
                        rows={2}
                        placeholder="Type song lyrics to overlay..."
                        className="w-full bg-black/60 text-[9px] p-2.5 rounded-lg border border-white/10 outline-none text-white font-mono resize-none focus:border-green-500/30"
                    />
                </div>

                <div className="space-y-1.5">
                    <span className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Typography Style</span>
                    <select
                        value={studioControls.typographyStyle}
                        
                        onChange={(e) => setStudioControls({ typographyStyle: e.target.value as 'cyberpunk' | 'kinetic-neon' | 'liquid-gold' | 'minimal-infographic' })}
                        className="w-full bg-black/60 text-[9px] p-2 rounded-lg border border-white/10 outline-none text-gray-200 font-mono"
                    >
                        {studioControls.typographyStyle === 'cyberpunk' && <option value="cyberpunk">Cyberpunk Glitch</option>}
                        <option value="kinetic-neon">Kinetic Neon Grid</option>
                        <option value="liquid-gold">Volumetric Liquid Gold</option>
                        <option value="minimal-infographic">Minimalist Layout</option>
                    </select>
                </div>

                <div className="p-2 rounded-xl bg-black/40 border border-white/5 space-y-2">
                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest font-mono flex items-center gap-1">
                        <Music size={11} className="text-green-400" />
                        Generated Audio
                    </span>
                    <span className="block text-[8px] text-gray-500 font-mono leading-relaxed">
                        Prompt dialogue, ambience, sound effects, and music. Uploaded audio and voice editing are unavailable in this preview.
                    </span>
                </div>

                <div className="flex items-center justify-between p-2 bg-black/40 rounded-xl border border-white/5">
                    <div className="flex flex-col">
                        <span className="text-[10px] font-bold text-white uppercase tracking-wider font-mono flex items-center gap-1">
                            <Shield size={11} className="text-emerald-400" />
                            Automatic SynthID
                        </span>
                        <span className="text-[8px] text-gray-500 font-mono">Applied by Google to every output</span>
                    </div>
                    <span className="text-[8px] font-bold font-mono text-emerald-400 uppercase">Always on</span>
                </div>
            </div>
        </SectionCard>
    );
}
