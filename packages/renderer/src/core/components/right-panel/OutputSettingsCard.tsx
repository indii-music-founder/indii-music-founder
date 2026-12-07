import { ChevronDown, Sliders, Sparkles } from 'lucide-react';
import type { z } from 'zod';
import type { StoreState } from '@/core/store';
import type { AspectRatioSchema, VideoResolutionSchema } from '@/modules/creative/video/schemas';
import SectionCard from '@/components/ui/SectionCard';

type AspectRatio = z.infer<typeof AspectRatioSchema>;
type VideoResolution = z.infer<typeof VideoResolutionSchema>;

interface OutputSettingsCardProps {
    isOpen: boolean;
    onToggle: () => void;
    targetMedia: NonNullable<StoreState['whiskState']>['targetMedia'];
    studioControls: StoreState['studioControls'];
    setStudioControls: StoreState['setStudioControls'];
}

/** Studio Controls' Output Settings card: aspect ratio, resolution, duration and seed. */
export function OutputSettingsCard({ isOpen, onToggle, targetMedia, studioControls, setStudioControls }: OutputSettingsCardProps) {
    return (
        <SectionCard
            isOpen={isOpen}
            onToggle={onToggle}
            title="Output Settings"
            icon={<Sliders className="text-blue-400" size={14} />}
        >
            <div className="grid grid-cols-2 gap-4">
                {/* ── Aspect Ratio (full 14 API options) ────── */}
                <div className="space-y-2">
                    <label className="text-[10px] font-bold text-gray-500 tracking-wider">ASPECT RATIO</label>
                    <div className="relative group">
                        <select
                            value={studioControls.aspectRatio}
                            onChange={(e) => setStudioControls({ aspectRatio: e.target.value as AspectRatio })}
                            className="w-full bg-black/40 text-white text-xs p-2.5 rounded-xl border border-white/10 outline-none appearance-none hover:bg-black/60"
                        >
                            <optgroup label="Standard">
                                <option value="1:1">1:1 Square</option>
                                <option value="4:3">4:3 Classic</option>
                                <option value="3:2">3:2 Photo</option>
                                <option value="16:9">16:9 Landscape</option>
                                <option value="21:9">21:9 Cinematic</option>
                            </optgroup>
                            <optgroup label="Portrait">
                                <option value="3:4">3:4 Classic Portrait</option>
                                <option value="2:3">2:3 Photo Portrait</option>
                                <option value="9:16">9:16 Portrait</option>
                                <option value="4:5">4:5 Social Portrait</option>
                                <option value="5:4">5:4 Balanced</option>
                            </optgroup>
                            {/* Extreme ratios — Flash (NB2) only, not supported by Pro */}
                            {studioControls.model === 'fast' && (
                                <optgroup label="Extreme (Flash only)">
                                    <option value="4:1">4:1 Panoramic</option>
                                    <option value="1:4">1:4 Tall Banner</option>
                                    <option value="8:1">8:1 Ultra Wide</option>
                                    <option value="1:8">1:8 Story Strip</option>
                                    <option value="2:1">2:1 Wide</option>
                                </optgroup>
                            )}
                        </select>
                        <ChevronDown size={12} className="absolute right-3 top-3 text-gray-500 pointer-events-none" />
                    </div>
                </div>

                {/* ── Resolution (mode-aware) ────────────────── */}
                <div className="space-y-2">
                    <label className="text-[10px] font-bold text-gray-500 tracking-wider">
                        {targetMedia === 'image' ? 'IMAGE SIZE' : 'RESOLUTION'}
                    </label>
                    <div className="relative group">
                        {targetMedia === 'image' ? (
                            <select
                                value={studioControls.imageSize || '2K'}
                                onChange={(e) => setStudioControls({ imageSize: e.target.value as '0.5K' | '1K' | '2K' | '4K' })}
                                className="w-full bg-black/40 text-white text-xs p-2.5 rounded-xl border border-white/10 outline-none appearance-none hover:bg-black/60"
                            >
                                {studioControls.model === 'fast' && (
                                    <option value="0.5K">0.5K (512px — Mobile)</option>
                                )}
                                <option value="1K">1K (Standard)</option>
                                <option value="2K">2K (Production)</option>
                                <option value="4K">4K (Max Quality)</option>
                            </select>
                        ) : (
                            <select
                                value={studioControls.resolution || '720p'}
                                onChange={(e) => setStudioControls({ resolution: e.target.value as VideoResolution })}
                                className="w-full bg-black/40 text-white text-xs p-2.5 rounded-xl border border-white/10 outline-none appearance-none hover:bg-black/60"
                            >
                                <option value="720p">HD (720p)</option>
                                <option value="1080p">FHD (1080p)</option>
                                <option value="4k">UHD (4K)</option>
                            </select>
                        )}
                        <ChevronDown size={12} className="absolute right-3 top-3 text-gray-500 pointer-events-none" />
                    </div>
                </div>

                {/* ── Duration (video only) ──────────────────── */}
                {targetMedia !== 'image' && (
                    <div className="space-y-2">
                        <div className="flex justify-between items-center">
                            <label className="text-[10px] font-bold text-gray-500 tracking-wider">DURATION</label>
                            <span className="text-[10px] text-gray-400 font-mono">{studioControls.duration}s</span>
                        </div>
                        <input
                            type="range"
                            min="4"
                            max="8"
                            step="2"
                            value={studioControls.duration}
                            onChange={(e) => setStudioControls({ duration: parseInt(e.target.value) })}
                            className="w-full h-1 bg-white/10 rounded-lg appearance-none cursor-pointer [&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-3 [&::-webkit-slider-thumb]:h-3 [&::-webkit-slider-thumb]:bg-blue-500 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:transition-all hover:[&::-webkit-slider-thumb]:scale-125"
                        />
                        <div className="flex justify-between items-center mt-1 h-4">
                            {studioControls.duration === 4 && (
                                <p className="text-[9px] text-green-400 flex items-center gap-1">
                                    <Sparkles size={10} /> High stability (95%)
                                </p>
                            )}
                            {studioControls.duration === 6 && (
                                <p className="text-[9px] text-blue-400 flex items-center gap-1">
                                    <Sparkles size={10} /> Standard generation
                                </p>
                            )}
                            {studioControls.duration >= 8 && (
                                <p className="text-[9px] text-orange-400 flex items-center gap-1">
                                    ⚠️ Stability Warning (~80% success)
                                </p>
                            )}
                        </div>
                    </div>
                )}

                {/* ── Seed (video only — not supported by image API) */}
                {targetMedia !== 'image' && (
                    <div className="space-y-2">
                        <label className="text-[10px] font-bold text-gray-500 tracking-wider">SEED</label>
                        <input
                            type="text"
                            pattern="[0-9]*"
                            value={studioControls.seed || ''}
                            onChange={(e) => setStudioControls({ seed: e.target.value })}
                            placeholder="Random"
                            className="w-full bg-black/40 text-white text-xs p-2.5 rounded-xl border border-white/10 outline-none focus:border-green-500/50 placeholder:text-gray-600"
                        />
                    </div>
                )}
            </div>
        </SectionCard>
    );
}
