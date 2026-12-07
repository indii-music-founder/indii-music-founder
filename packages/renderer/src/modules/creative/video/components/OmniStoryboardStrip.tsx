import type React from 'react';
import { motion } from 'motion/react';
import { Plus, Trash2 } from 'lucide-react';
import type { StoryboardFrame } from '@/modules/creative/video/omniWorkflowModel';

interface OmniStoryboardStripProps {
    storyboard: StoryboardFrame[];
    activeFrameIndex: number;
    setActiveFrameIndex: (index: number) => void;
    onAddFrame: () => void;
    handleDeleteFrame: (id: string, event: React.MouseEvent) => void;
}

/** Omni's timecoded storyboard strip: the frames sent to generation, with add and delete. */
export function OmniStoryboardStrip({ storyboard, activeFrameIndex, setActiveFrameIndex, onAddFrame, handleDeleteFrame }: OmniStoryboardStripProps) {
    return (
        <div className="h-48 mt-6 border-t border-white/5 pt-4 flex flex-col gap-2 shrink-0">
            <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-gray-500 uppercase tracking-wider font-mono">Omni Timecode Storyboard (sent to generation)</span>
                <div className="flex items-center gap-2">
                    <span className="text-[9px] text-gray-400 uppercase font-mono tracking-widest">{storyboard.length} Scenes Planned</span>
                    <button
                        onClick={onAddFrame}
                        className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-gray-200 text-black text-[9px] font-bold uppercase font-mono tracking-wider rounded transition-colors"
                    >
                        <Plus size={10} /> Add Frame
                    </button>
                </div>
            </div>
            <div className="flex-1 flex gap-4 overflow-x-auto pb-2 custom-scrollbar">
                {storyboard.length === 0 && (
                    <div className="w-full h-full flex items-center justify-center text-[10px] text-gray-500 uppercase tracking-widest border border-dashed border-white/10 rounded-xl">
                        No storyboard frames yet
                    </div>
                )}
                {storyboard.map((frame, i) => (
                    <motion.div 
                        key={frame.id} 
                        whileHover={{ y: -2, borderColor: 'rgba(147, 51, 234, 0.4)' }}
                        onClick={() => setActiveFrameIndex(i)}
                        className={`w-52 bg-white/[0.03] rounded-xl border p-2 flex flex-col justify-between shrink-0 relative cursor-pointer transition-all ${
                            activeFrameIndex === i ? 'border-green-500 shadow-[0_0_15px_rgba(147,51,234,0.15)] bg-green-500/[0.02]' : 'border-white/10'
                        }`}
                    >
                        <div className="h-24 bg-black rounded-lg flex items-center justify-center overflow-hidden border border-white/5 relative">
                            {frame.previewUrl ? (
                                <img src={frame.previewUrl} alt={frame.prompt} className="w-full h-full object-cover opacity-80" />
                            ) : (
                                <div className="px-3 text-center text-[9px] text-gray-500 uppercase tracking-wider">
                                    Prompt only
                                </div>
                            )}
                            <div className="absolute top-2 left-2 px-1.5 py-0.5 bg-black/75 rounded text-[8px] font-mono text-green-300 border border-white/10">
                                Frame {i + 1} ({frame.timestamp}s)
                            </div>
                            <button 
                                onClick={(e) => handleDeleteFrame(frame.id, e)}
                                className="absolute top-2 right-2 p-1 bg-black/70 hover:bg-red-500/85 hover:text-white text-gray-400 border border-white/10 rounded-md transition-colors"
                                title="Delete Frame"
                            >
                                <Trash2 size={10} />
                            </button>
                        </div>
                        <span className="text-[9px] text-gray-400 line-clamp-2 mt-1.5 select-text leading-relaxed font-mono font-medium">{frame.prompt}</span>
                    </motion.div>
                ))}
            </div>
        </div>
    );
}
