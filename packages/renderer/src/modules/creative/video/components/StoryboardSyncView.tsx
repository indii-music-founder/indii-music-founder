import { ChevronDown, Layers } from 'lucide-react';
import { ErrorBoundary } from '@/core/components/ErrorBoundary';
import { StoryboardTimeline } from '@/modules/creative/video/components/StoryboardTimeline';

/** The video module's full-screen audio-storyboard sync workspace. */
export function StoryboardSyncView({ onBack }: { onBack: () => void }) {
    return (
        <div className="absolute inset-0 z-50 bg-background flex flex-col">
            <div className="flex justify-between items-center p-4 border-b border-white/5 bg-[#0e1117]/40 shrink-0">
                <div className="flex items-center gap-2">
                    <button
                        onClick={onBack}
                        className="p-2 hover:bg-white/5 rounded-lg text-gray-400 hover:text-white transition-colors"
                        title="Back to Director View"
                    >
                        <ChevronDown size={20} className="rotate-90" />
                    </button>
                    <h2 className="text-white font-bold uppercase tracking-wider text-xs flex items-center gap-2">
                        <Layers size={14} className="text-green-400 animate-pulse" />
                        Audio-Storyboard Sync Workspace
                    </h2>
                </div>
            </div>
            <div className="flex-1 min-h-0">
                <ErrorBoundary fallback={<div className="p-6 text-red-500">Storyboard Sync Error</div>}>
                    <StoryboardTimeline />
                </ErrorBoundary>
            </div>
        </div>
    );
}
