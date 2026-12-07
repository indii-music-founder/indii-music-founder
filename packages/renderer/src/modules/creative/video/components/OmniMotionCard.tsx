import { Eye } from 'lucide-react';
import type { StoreState } from '@/core/store';
import SectionCard from '@/components/ui/SectionCard';

interface OmniMotionCardProps {
    isOpen: boolean;
    onToggle: () => void;
    studioControls: StoreState['studioControls'];
    setStudioControls: StoreState['setStudioControls'];
}

/** Omni's advanced motion card: the pose-guide X-ray toggle and the motion sliders. */
export function OmniMotionCard({ isOpen, onToggle, studioControls, setStudioControls }: OmniMotionCardProps) {
    return (
        <SectionCard
            title="Advanced motion"
            icon={<Eye size={11} className="text-green-400" />}
            isOpen={isOpen}
            onToggle={onToggle}
        >
        {/* Character X-ray */}
        <div className="flex items-center justify-between p-3.5 rounded-xl bg-white/[0.03] border border-white/10 hover:border-emerald-500/20 transition-all group">
            <div className="flex flex-col">
                <span className="text-[10px] font-bold text-white uppercase tracking-wider font-mono flex items-center gap-1.5">
                    <Eye size={12} className={studioControls.characterXRay ? 'text-emerald-400' : 'text-gray-400'} />
                    Character X-Ray
                </span>
                <span className="text-[9px] text-gray-500 mt-0.5">Pose matching & posture locking</span>
            </div>
            <button 
                onClick={() => setStudioControls({ characterXRay: !studioControls.characterXRay })}
                className={`w-9 h-5 rounded-full relative transition-all ${
                    studioControls.characterXRay 
                        ? 'bg-emerald-600 shadow-[0_0_10px_rgba(16,185,129,0.3)]' 
                        : 'bg-gray-800'
                }`}
            >
                <div className={`absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-white transition-transform ${
                    studioControls.characterXRay ? 'translate-x-4' : 'translate-x-0'
                }`} />
            </button>
        </div>

        {/* Sliders */}
        <div className="space-y-2">
                <div className="flex justify-between text-[10px] font-bold text-gray-404 uppercase font-mono tracking-wider">
                    <span>Pose Preservation</span>
                    <span className="font-mono text-green-400">{(studioControls.posePreservation * 100).toFixed(0)}%</span>
                </div>
                <input 
                    type="range" min="0" max="1" step="0.05"
                    value={studioControls.posePreservation} 
                    onChange={(e) => setStudioControls({ posePreservation: parseFloat(e.target.value) })}
                    className="w-full accent-purple-500 bg-black/60 h-1.5 rounded-full outline-none cursor-pointer"
                />
            </div>

            <div className="space-y-2">
                <div className="flex justify-between text-[10px] font-bold text-gray-404 uppercase font-mono tracking-wider">
                    <span>Beat Motion Pulse</span>
                    <span className="font-mono text-green-400">{(studioControls.beatPulse * 100).toFixed(0)}%</span>
                </div>
                <input
                    type="range" min="0" max="1" step="0.05"
                    value={studioControls.beatPulse}
                    onChange={(e) => setStudioControls({ beatPulse: parseFloat(e.target.value) })}
                    className="w-full accent-purple-500 bg-black/60 h-1.5 rounded-full outline-none cursor-pointer"
                />
            </div>
        </SectionCard>
    );
}
