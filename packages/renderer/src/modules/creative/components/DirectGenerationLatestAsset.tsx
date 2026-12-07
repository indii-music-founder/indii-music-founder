import { Download, Film, Layers, MoreHorizontal, Pin, Settings2 } from 'lucide-react';
import { CreativeVideoPlayer } from '@/modules/creative/components/CreativeVideoPlayer';
import type { useDirectGeneration } from '@/modules/creative/hooks/useDirectGeneration';
import { useStore } from '@/core/store';
import type { useToast } from '@/core/context/ToastContext';
import { DropdownMenu, DropdownMenuTriggerButton, DropdownMenuContent, DropdownMenuItem } from '@/components/ui/DropdownMenu';

type DirectGeneration = ReturnType<typeof useDirectGeneration>;
type PinToClipboard = ReturnType<typeof useStore.getState>['pinToClipboard'];

interface DirectGenerationLatestAssetProps {
    item: DirectGeneration['results'][number];
    isPreviewOpen: boolean;
    onTogglePreview: () => void;
    /** Show the Timeline shortcut (video mode with at least two clips). */
    showTimeline: boolean;
    setSelectedItem: DirectGeneration['setSelectedItem'];
    setViewMode: DirectGeneration['setViewMode'];
    pinToClipboard: PinToClipboard;
    toast: ReturnType<typeof useToast>;
}

/** The latest generated asset in Direct Generation: preview, edit, timeline, assets, pin and download. */
export function DirectGenerationLatestAsset({
    item: latestItem,
    isPreviewOpen: isAssetPreviewOpen,
    onTogglePreview,
    showTimeline,
    setSelectedItem,
    setViewMode,
    pinToClipboard,
    toast,
}: DirectGenerationLatestAssetProps) {
    return (
        <section aria-label="Latest asset" className="rounded-xl border border-white/8 bg-white/[0.02] overflow-hidden" data-testid={`direct-result-${latestItem.id}`}>
            <div className="flex flex-wrap items-center gap-2 p-2">
                <button
                    type="button"
                    onClick={onTogglePreview}
                    aria-label={isAssetPreviewOpen ? 'Hide asset preview' : 'Preview latest asset'}
                    aria-expanded={isAssetPreviewOpen}
                    aria-controls={`asset-preview-${latestItem.id}`}
                    className="relative h-10 w-10 shrink-0 overflow-hidden rounded-lg bg-black/40 border border-white/10 hover:border-dept-creative/50 focus-visible:ring-2 focus-visible:ring-dept-creative"
                >
                    {latestItem.type === 'image' ? (
                        <img src={latestItem.thumbnailUrl || latestItem.url} alt="" className="h-full w-full object-cover" />
                    ) : <Film size={18} className="m-auto text-gray-400" />}
                </button>
                <div className="min-w-[80px] flex-1">
                    <div className="text-[10px] font-semibold text-gray-500">Latest {latestItem.type}</div>
                    <p className="truncate text-xs text-gray-300" title={latestItem.prompt}>{latestItem.prompt || 'Untitled asset'}</p>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                    <button
                        type="button"
                        aria-label={latestItem.type === 'image' ? 'Open in Canvas Editor' : 'Edit latest video'}
                        onClick={() => {
                            if (latestItem.type === 'video') {
                                setSelectedItem(latestItem);
                                setViewMode('editor');
                                return;
                            }
                            void import('@/services/storage/resolveStorageUrl').then(async ({ resolveStorageUrl }) => {
                                const src = await resolveStorageUrl(latestItem.url);
                                if (src.startsWith('gs://')) throw new Error('The image could not be opened from storage');
                                const { currentProjectId, openImage } = useStore.getState();
                                openImage(src, currentProjectId ?? 'project_default');
                            }).catch(failure => toast.error(failure instanceof Error ? failure.message : 'The image could not be opened'));
                        }}
                        className="flex items-center gap-1.5 rounded-lg bg-dept-creative/15 px-3 py-2 text-[10px] font-semibold text-dept-creative hover:bg-dept-creative/25"
                    >
                        <Settings2 size={12} /> Edit
                    </button>
                    {showTimeline && (
                        <button
                            type="button"
                            onClick={() => setViewMode('video_production')}
                            className="flex items-center gap-1.5 rounded-lg bg-white/5 px-2 py-2 text-[10px] text-gray-300 hover:bg-white/10"
                        >
                            <Film size={12} /> Timeline
                        </button>
                    )}
                    <button
                        type="button"
                        aria-label="Open Project Assets"
                        title="Project Assets"
                        onClick={async () => {
                            const { useStore } = await import('@/core/store');
                            useStore.getState().setRightPanelTab('assets');
                        }}
                        className="flex items-center gap-1.5 rounded-lg p-2 text-gray-400 hover:bg-white/5 hover:text-white"
                    >
                        <Layers size={14} /><span className="hidden sm:inline text-[10px]">Assets</span>
                    </button>
                    <DropdownMenu>
                        <DropdownMenuTriggerButton aria-label="More asset actions" className="p-2">
                            <MoreHorizontal size={14} />
                        </DropdownMenuTriggerButton>
                        <DropdownMenuContent>
                            <DropdownMenuItem onSelect={() => {
                                pinToClipboard({
                                    id: latestItem.id,
                                    url: latestItem.url,
                                    prompt: latestItem.prompt || 'Direct Asset',
                                    type: latestItem.type as 'image' | 'video',
                                    timestamp: Date.now(),
                                });
                                toast.success('Pinned to Creative Clipboard!');
                            }}>
                                <Pin size={12} /> Pin to visual clipboard
                            </DropdownMenuItem>
                            <DropdownMenuItem onSelect={() => {
                                void (async () => {
                                    try {
                                        if (!latestItem.url) {
                                            toast.error('This asset is not ready to download yet.');
                                            return;
                                        }
                                        const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
                                        const { downloadAsset } = await import('@/utils/download');
                                        const resolvedUrl = await resolveStorageUrl(latestItem.url);
                                        if (!resolvedUrl) {
                                            toast.error('This asset is not ready to download yet.');
                                            return;
                                        }
                                        const ext = latestItem.type === 'video' ? 'mp4' : 'png';
                                        const started = await downloadAsset(resolvedUrl, `${latestItem.type}_${latestItem.id}.${ext}`);
                                        if (!started) {
                                            toast.error('Could not start the download. Try again.');
                                            return;
                                        }
                                        toast.info('Download started. Check your browser downloads.');
                                    } catch {
                                        toast.error('Could not start the download. Try again.');
                                    }
                                })();
                            }}>
                                <Download size={12} /> Download asset
                            </DropdownMenuItem>
                        </DropdownMenuContent>
                    </DropdownMenu>
                </div>
            </div>
            {isAssetPreviewOpen && (
                <div id={`asset-preview-${latestItem.id}`} className="border-t border-white/5 bg-black/30 p-3">
                    {latestItem.type === 'video' ? (
                        <CreativeVideoPlayer jobId={latestItem.url ? undefined : latestItem.id} url={latestItem.url || undefined} autoPlay={false} className="max-h-64 mx-auto" />
                    ) : (
                        <img src={latestItem.url} alt={latestItem.prompt || 'Latest generated image'} className="mx-auto max-h-64 max-w-full rounded-lg object-contain" />
                    )}
                </div>
            )}
        </section>
    );
}
