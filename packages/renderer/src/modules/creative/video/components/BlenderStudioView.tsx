import { Box, ChevronDown } from 'lucide-react';
import type { HistoryItem, StoreState } from '@/core/store';
import { ErrorBoundary } from '@/core/components/ErrorBoundary';
import { BlenderVideoPanel } from '@/modules/creative/video/components/BlenderVideoPanel';
import { saveBlenderRender } from '@/services/blender/BlenderRenderAssetService';
import type { StoryboardProject } from '@/modules/creative/video/schemas/storyboard';

interface BlenderStudioViewProps {
    onBack: () => void;
    inputAudio: string | null;
    storyboardProject: StoryboardProject | null;
    userProfile: StoreState['userProfile'];
    /** Signed-in user; a render is saved only with both an owner and a project. */
    ownerUid: string | undefined;
    projectId: string | null | undefined;
    organizationId: string | null | undefined;
    /** Called with the saved history item once a render is stored in the project. */
    onSaved: (item: HistoryItem) => void;
}

/** The video module's full-screen 3D Blender studio. */
export function BlenderStudioView({ onBack, inputAudio, storyboardProject, userProfile, ownerUid, projectId, organizationId, onSaved }: BlenderStudioViewProps) {
    return (
        <div
            id="blender-panel"
            role="tabpanel"
            aria-label="3D Blender Studio"
            className="absolute inset-0 z-50 bg-background flex flex-col overflow-y-auto"
        >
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
                        <Box size={14} className="text-cyan-400" />
                        3D Blender Music Video Studio
                    </h2>
                </div>
            </div>
            <div className="flex-1 p-6 max-w-5xl mx-auto w-full">
                <ErrorBoundary fallback={<div className="p-6 text-red-500">3D Blender Studio Error</div>}>
                    <BlenderVideoPanel
                        currentAudioPath={inputAudio || storyboardProject?.audioUrl || ''}
                        currentCoverArtPath=""
                        artistName={userProfile?.displayName || 'Artist'}
                        trackTitle={storyboardProject?.name || userProfile?.brandKit?.releaseDetails?.title || 'Track'}
                        bpm={storyboardProject?.bpm && storyboardProject.bpm > 0 ? storyboardProject.bpm : 120}
                        bpmSource={storyboardProject?.bpm && storyboardProject.bpm > 0 ? 'measured' : 'estimated'}
                        pendingSaveKey={ownerUid && projectId ? JSON.stringify([ownerUid, projectId, organizationId || 'org-default']) : undefined}
                        onRenderComplete={async (outPath) => {
                            if (!ownerUid || !projectId) throw new Error('Open a signed-in project before saving this video.');
                            const item = await saveBlenderRender(outPath, {
                                ownerUid, projectId,
                                organizationId: organizationId || 'org-default',
                            });
                            onSaved(item);
                            return item.url;
                        }}
                    />
                </ErrorBoundary>
            </div>
        </div>
    );
}
