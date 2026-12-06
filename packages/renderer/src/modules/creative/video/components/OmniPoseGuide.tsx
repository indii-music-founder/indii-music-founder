import { motion } from 'motion/react';
import { Eye } from 'lucide-react';
import type { PoseFigure } from '@/modules/creative/video/omniWorkflowModel';

interface OmniPoseGuideProps {
    pose: PoseFigure;
    color: string;
    /** The selected preset's id, shown as its label. */
    presetName: string;
}

/** A user-selected pose guide drawn over the Omni stage; not a pose detected in the source. */
export function OmniPoseGuide({ pose, color, presetName }: OmniPoseGuideProps) {
    return (
        <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
            {/* Skeletal Pose Presets Wireframe Canvas */}
            <svg className="absolute inset-0 w-full h-full" viewBox="0 0 100 100" preserveAspectRatio="none">
                <g stroke={color} strokeWidth="1.5" opacity="0.8" strokeLinecap="round">
                    {pose.bones.map((bone, idx) => {
                        const fromJoint = pose.joints.find(j => j.id === bone.from);
                        const toJoint = pose.joints.find(j => j.id === bone.to);
                        if (!fromJoint || !toJoint) return null;
                        return (
                            <line 
                                key={`bone-${idx}`} 
                                x1={fromJoint.x} 
                                y1={fromJoint.y} 
                                x2={toJoint.x} 
                                y2={toJoint.y} 
                            />
                        );
                    })}
                </g>
                <g>
                    {pose.joints.map((joint) => (
                        <circle 
                            key={`joint-${joint.id}`}
                            cx={joint.x}
                            cy={joint.y}
                            r="2"
                            fill="#10B981"
                            stroke="#FFFFFF"
                            strokeWidth="0.5"
                            className="animate-pulse"
                            style={{ filter: `drop-shadow(0 0 4px ${color})` }}
                        />
                    ))}
                </g>
            </svg>
            <motion.div 
                initial={{ opacity: 0.3 }}
                animate={{ opacity: [0.3, 0.7, 0.3] }}
                transition={{ duration: 3, repeat: Infinity }}
                className="text-[10px] font-mono text-emerald-400 uppercase font-bold px-3 py-1.5 bg-black/85 rounded-lg border border-emerald-500/30 flex items-center gap-1.5 shadow-xl shadow-emerald-950/20 z-10 self-center"
            >
                <Eye size={12} className="animate-pulse text-emerald-400" /> Pose guide: {presetName.replace('_', ' ')}
            </motion.div>
        </div>
    );
}
