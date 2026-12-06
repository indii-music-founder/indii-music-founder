import { motion, AnimatePresence } from 'motion/react';
import { Plus, X } from 'lucide-react';
import type { StoreState } from '@/core/store';

interface OmniAddFrameModalProps {
    isAddingFrame: boolean;
    setIsAddingFrame: (open: boolean) => void;
    /** Seconds into the clip. */
    newFrameTimestamp: number;
    setNewFrameTimestamp: (seconds: number) => void;
    newFramePrompt: string;
    setNewFramePrompt: (prompt: string) => void;
    setNewFrameImage: (image: File | null) => void;
    handleAddFrame: () => Promise<void>;
    studioControls: StoreState['studioControls'];
}

/** Omni's dialog for adding a timecoded storyboard frame (time, prompt, optional concept image). */
export function OmniAddFrameModal({ isAddingFrame, setIsAddingFrame, newFrameTimestamp, setNewFrameTimestamp, newFramePrompt, setNewFramePrompt, setNewFrameImage, handleAddFrame, studioControls }: OmniAddFrameModalProps) {
    return (
        <AnimatePresence>
            {isAddingFrame && (
                <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                    <motion.div 
                        initial={{ scale: 0.95, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.95, opacity: 0 }}
                        className="bg-[#0b0b0e] border border-white/10 rounded-2xl p-6 w-full max-w-md shadow-2xl relative"
                    >
                        <button 
                            onClick={() => setIsAddingFrame(false)}
                            className="absolute top-4 right-4 text-gray-500 hover:text-white transition-colors"
                        >
                            <X size={16} />
                        </button>
                        <h3 className="text-sm font-bold uppercase tracking-wider text-green-400 mb-4 flex items-center gap-2">
                            <Plus size={16} /> Add Storyboard Scene Frame
                        </h3>
                        <div className="space-y-4">
                            <div className="space-y-1.5">
                                <label className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Timestamp (Seconds)</label>
                                <input 
                                    type="number" 
                                    step="0.1" 
                                    min="0"
                                    max={Math.min(10, Math.max(3, studioControls.duration || 8))}
                                    value={newFrameTimestamp}
                                    onChange={(e) => setNewFrameTimestamp(parseFloat(e.target.value) || 0)}
                                    className="w-full bg-black/60 border border-white/10 rounded-lg p-2.5 outline-none focus:border-green-500/40 text-xs font-mono text-white"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Scene Prompt Directive</label>
                                <textarea 
                                    rows={3}
                                    value={newFramePrompt}
                                    onChange={(e) => setNewFramePrompt(e.target.value)}
                                    placeholder="Describe the styling, action, or camera movement..."
                                    className="w-full bg-black/60 border border-white/10 rounded-lg p-2.5 outline-none focus:border-green-500/40 text-xs font-mono text-white resize-none"
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label className="text-[9px] font-bold text-gray-500 uppercase tracking-widest font-mono">Concept-board image (optional)</label>
                                <input
                                    type="file"
                                    accept="image/*"
                                    aria-label="Upload storyboard concept image"
                                    onChange={(event) => setNewFrameImage(event.target.files?.[0] ?? null)}
                                    className="block w-full rounded-lg border border-white/10 bg-black/60 p-2 text-[10px] text-gray-300 file:mr-2 file:rounded file:border-0 file:bg-green-500/15 file:px-2 file:py-1 file:text-green-300"
                                />
                            </div>
                            <button 
                                onClick={() => { void handleAddFrame(); }}
                                className="w-full py-3 bg-white hover:bg-gray-200 rounded-xl text-xs font-bold uppercase tracking-widest font-mono transition-colors text-black"
                            >
                                Add Frame to Sequence
                            </button>
                        </div>
                    </motion.div>
                </div>
            )}
        </AnimatePresence>
    );
}
