// Part 2 of 3 of CreativeGallery.tsx, split by scripts/codemods/split-module.mjs.
// Import it through CreativeGallery, not directly.
import { useState, memo, useEffect } from 'react';
import { useStore } from '@/core/store';
import { Play, Pause, Image as ImageIcon, Trash2, Maximize2, ArrowLeftToLine, ArrowRightToLine, Anchor, Download, Share2, RotateCw, Pin, Send, Layers, Sparkles } from 'lucide-react';
import { useResolvedStorageUrl } from '@/hooks/useResolvedStorageUrl';
import { writeCreativeAssetDrag } from '@/services/creative/CreativeAssetDragService';
import { judgeGalleryAssetBrandFit, type GalleryBrandFitVerdict } from '@/config/typesafeJudgments';
import { type GalleryItemProps, imageSize, runLocalUpscale, runPrintPack, sourceDataUrl } from '@/modules/creative/components/CreativeGallery/part1';

export const GalleryItem = memo(({ item, onSelect, setVideoInput, addCharacterReference, setSelectedItem, toast, generationMode, onDelete, setPrompt, setViewMode, playTrack, pauseTrack, resumeTrack, currentTrack, isPlaying, pinToClipboard, sendToModule, sendToStage, openInLayerEditor, onDismissPanel }: GalleryItemProps) => {
    const [showSendMenu, setShowSendMenu] = useState(false);
    const [imageLoadFailed, setImageLoadFailed] = useState(false);
    const [brandFit, setBrandFit] = useState<GalleryBrandFitVerdict | null>(null);
    // ISSUE-323: local engine progress streams to the card while a run is active.
    const [upscaleProgress, setUpscaleProgress] = useState<number | null>(null);

    // JEV System One: Ambiently evaluate brand and aesthetic fit for each asset
    useEffect(() => {
        let isCurrent = true;
        if (!item.prompt?.trim()) return;

        void judgeGalleryAssetBrandFit({
            promptUsed: item.prompt,
        }).then((verdict) => {
            if (isCurrent) {
                setBrandFit(verdict);
            }
        }).catch(() => {});

        return () => {
            isCurrent = false;
        };
    }, [item.prompt]);
    const videoUrlToResolve = item.type === 'video' && !item.localPath ? item.url : null;
    // ISSUE-920: prefer the small grid thumbnail when present; the resolver
    // passes plain HTTPS/data URLs through and converts gs:// URIs.
    const imageUrlToResolve = item.type === 'image' && item.url !== 'placeholder:dev-data-uri-too-large'
        ? (item.thumbnailUrl || item.url)
        : null;
    const { url: resolvedVideoUrl } = useResolvedStorageUrl(videoUrlToResolve);
    const { url: resolvedImageUrl } = useResolvedStorageUrl(imageUrlToResolve);

    const playableVideoSrc = item.type === 'video'
        ? (item.localPath ? `file://${item.localPath}` : resolvedVideoUrl || item.url)
        : resolvedImageUrl || item.url;
    // A raw gs:// URI can never render in an <img>; while unresolved (or after
    // an onError) show the controlled fallback tile instead of broken alt text.
    const displayImageSrc = resolvedImageUrl || item.thumbnailUrl || item.url;
    const imageUnrenderable = imageLoadFailed || displayImageSrc.startsWith('gs://');
    return (
        <div
            draggable
            onDragStart={(e) => writeCreativeAssetDrag(e.dataTransfer, item, 'gallery')}
            onClick={() => onSelect(item)}
            onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    onSelect(item);
                }
            }}
            tabIndex={0}
            role="button"
            aria-label={`Select ${item.prompt}`}
            data-testid={`gallery-item-${item.id}`}
            className="group relative aspect-video bg-[#1a1a1a] rounded-lg border border-gray-800 overflow-hidden hover:border-gray-600 transition-all cursor-pointer focus-visible:ring-2 focus-visible:ring-blue-500 focus-visible:outline-none"
        >
            {item.type === 'video' ? (
                playableVideoSrc.startsWith('data:image') ? (
                    <div className="relative w-full h-full">
                        <img
                            src={playableVideoSrc}
                            alt={item.prompt}
                            loading="lazy"
                            decoding="async"
                            className="w-full h-full object-contain bg-black"
                        />
                        <div className="absolute top-2 left-2 bg-green-600/80 text-white text-[10px] font-bold px-2 py-0.5 rounded backdrop-blur-sm">
                            STORYBOARD
                        </div>
                    </div>
                ) : (
                    <video
                        src={playableVideoSrc}
                        className="w-full h-full object-contain bg-black"
                        loop
                        muted
                        autoPlay
                        playsInline
                        preload="auto"
                        onMouseOver={e => e.currentTarget.play()}
                        onMouseOut={e => e.currentTarget.pause()}
                    />
                )
            ) : item.type === 'music' ? (
                <div className="w-full h-full flex flex-col items-center justify-center bg-gray-900 text-gray-400 p-4 text-center group-hover:text-white transition-colors">
                    <div className="w-12 h-12 rounded-full bg-gray-800 flex items-center justify-center mb-2">
                        <Share2 size={24} className="ml-1" />
                    </div>
                    <span className="text-[10px] font-mono leading-tight max-w-full truncate px-2">{item.prompt}</span>
                </div>
            ) : (
                item.url === 'placeholder:dev-data-uri-too-large' ? (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-gray-900 text-gray-500 p-4 text-center">
                        <ImageIcon size={24} className="mb-2 opacity-20" />
                        <span className="text-[10px] font-mono leading-tight">DEV PREVIEW<br />(Size Limit)</span>
                    </div>
                ) : imageUnrenderable ? (
                    <div className="w-full h-full flex flex-col items-center justify-center bg-gray-900 text-gray-500 p-4 text-center" data-testid={`gallery-image-fallback-${item.id}`}>
                        <ImageIcon size={24} className="mb-2 opacity-20" />
                        <span className="text-[10px] font-mono leading-tight">{imageLoadFailed ? 'PREVIEW UNAVAILABLE' : 'LOADING PREVIEW…'}</span>
                    </div>
                ) : (
                    <img
                        src={displayImageSrc}
                        alt={item.prompt}
                        loading="lazy"
                        decoding="async"
                        onError={() => setImageLoadFailed(true)}
                        className="w-full h-full object-contain bg-black"
                    />
                )
            )}

            {brandFit && (
                <div
                    data-testid={`jev-brand-fit-badge-${item.id}`}
                    className={`absolute top-2 right-2 z-10 flex items-center gap-1 px-1.5 py-0.5 rounded-full text-[9px] font-bold border backdrop-blur-md shadow-sm transition-opacity ${
                        brandFit.score >= 4
                            ? 'bg-emerald-950/80 text-emerald-300 border-emerald-500/40'
                            : brandFit.score === 3
                            ? 'bg-gray-900/80 text-gray-300 border-gray-600/40'
                            : 'bg-amber-950/80 text-amber-300 border-amber-500/40'
                    }`}
                    title={`Prompt-to-brand match: ${brandFit.score}/5 (${brandFit.source === 'jev' ? 'Jev judgment' : 'keyword heuristic'}) - ${brandFit.reason}`}
                >
                    <Sparkles aria-hidden="true" size={9} className={brandFit.score >= 4 ? 'text-emerald-400' : brandFit.score === 3 ? 'text-gray-400' : 'text-amber-400'} />
                    <span className="sr-only">Prompt-to-brand match ({brandFit.source === 'jev' ? 'Jev judgment' : 'keyword heuristic'}): </span>
                    <span>{brandFit.score}/5</span>
                </div>
            )}

            <div className={`absolute inset-0 bg-black/60 ${showSendMenu ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100'} transition-opacity flex flex-col justify-end p-3`}>
                <p className="text-xs text-white line-clamp-2 mb-2">{item.prompt}</p>
                <div className="flex justify-between items-center">
                    <span className="text-[10px] text-gray-400 uppercase">{item.type}</span>
                    <div className="flex gap-1">
                        {/* ISSUE-1145: frames and character references must be
                            actual still images — a video cannot be a frame or
                            reference (uploaded with image semantics). */}
                        {item.type === 'image' && generationMode === 'video' && (
                            <>
                                <button
                                    onClick={(e) => { e.stopPropagation(); setVideoInput('firstFrame', item); toast.success("Set as First Frame"); }}
                                    data-testid="set-first-frame-btn"
                                    className="p-1.5 bg-gray-800/50 text-white rounded hover:bg-blue-600 transition-colors"
                                    title="Set as First Frame"
                                    aria-label="Set as First Frame"
                                >
                                    <ArrowLeftToLine size={14} />
                                </button>
                                <button
                                    onClick={(e) => { e.stopPropagation(); setVideoInput('lastFrame', item); toast.success("Set as Last Frame"); }}
                                    data-testid="set-last-frame-btn"
                                    className="p-1.5 bg-gray-800/50 text-white rounded hover:bg-green-600 transition-colors"
                                    title="Set as Last Frame"
                                    aria-label="Set as Last Frame"
                                >
                                    <ArrowRightToLine size={14} />
                                </button>
                            </>
                        )}
                        {item.type !== 'music' && (
                            <>
                                {/* Open in Layer Editor (C1.3) — image only */}
                                {item.type === 'image' && (
                                    <button
                                        onClick={(e) => { e.stopPropagation(); openInLayerEditor(item); }}
                                        className="p-1.5 bg-gray-800/50 hover:bg-purple-600 text-purple-400 hover:text-white rounded transition-colors"
                                        title="Open in Layer Editor"
                                        aria-label="Open in Layer Editor"
                                        data-testid={`open-in-layer-editor-${item.id}`}
                                    >
                                        <Layers size={14} />
                                    </button>
                                )}
                                {/* Pin Action */}
                                <button
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        pinToClipboard(item);
                                        toast.success("Pinned to Creative Clipboard!");
                                    }}
                                    className="p-1.5 bg-gray-800/50 hover:bg-violet-600 text-violet-400 hover:text-white rounded transition-colors"
                                    title="Pin to Visual Clipboard"
                                    aria-label="Pin to Visual Clipboard"
                                >
                                    <Pin size={14} />
                                </button>

                                {/* Send To dropdown */}
                                <div className="relative">
                                    {upscaleProgress !== null && (
                                        <div className="absolute bottom-8 right-0 w-40 bg-[#0d0d11] border border-white/10 rounded-lg shadow-2xl p-2.5 z-30" data-testid="upscale-progress">
                                            <div className="h-1 w-full bg-white/10 rounded-full overflow-hidden">
                                                <div className="h-full bg-cyan-400 transition-all" style={{ width: `${Math.max(3, Math.round(upscaleProgress * 100))}%` }} />
                                            </div>
                                            <span className="block mt-1 text-[9px] text-gray-400 font-mono">Upscaling… {Math.round(upscaleProgress * 100)}%</span>
                                        </div>
                                    )}
                                    <button
                                        onClick={(e) => { e.stopPropagation(); setShowSendMenu(!showSendMenu); }}
                                        data-testid="send-menu-trigger"
                                        className={`p-1.5 rounded transition-colors ${showSendMenu ? 'bg-violet-600 text-white' : 'bg-gray-800/50 text-white hover:bg-violet-500'}`}
                                        title="Send to workspace..."
                                        aria-label="Send to workspace"
                                    >
                                        <Send size={14} />
                                    </button>
                                    {showSendMenu && (
                                        <div className="absolute bottom-8 right-0 bg-[#0d0d11] border border-white/10 rounded-lg shadow-2xl py-1 w-44 z-30 max-h-[260px] overflow-y-auto text-left">
                                            <div className="px-2.5 py-1 text-[8px] font-bold text-gray-500 uppercase tracking-widest border-b border-white/5">
                                                Destinations
                                            </div>
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    sendToModule('merch', {
                                                        assetId: item.id,
                                                        assetUrl: item.url,
                                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                        assetType: item.type as any,
                                                        prompt: item.prompt || 'Gallery Asset',
                                                        targetView: 'design',
                                                        originModule: 'creative',
                                                        timestamp: Date.now()
                                                    });
                                                    toast.success("Sent to Merch Designer!");
                                                    setShowSendMenu(false);
                                                }}
                                                className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-violet-600/20 hover:text-violet-300 transition-colors flex items-center justify-between"
                                            >
                                                <span>Merch Designer</span>
                                            </button>
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    sendToModule('marketing', {
                                                        assetId: item.id,
                                                        assetUrl: item.url,
                                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                        assetType: item.type as any,
                                                        prompt: item.prompt || 'Gallery Asset',
                                                        targetView: 'visuals',
                                                        originModule: 'creative',
                                                        timestamp: Date.now()
                                                    });
                                                    toast.success("Sent to Campaigns!");
                                                    setShowSendMenu(false);
                                                }}
                                                className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-violet-600/20 hover:text-violet-300 transition-colors flex items-center justify-between"
                                            >
                                                <span>Campaign Kit</span>
                                            </button>
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    sendToModule('boardroom', {
                                                        assetId: item.id,
                                                        assetUrl: item.url,
                                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                        assetType: item.type as any,
                                                        prompt: item.prompt || 'Gallery Asset',
                                                        targetView: 'conversation',
                                                        originModule: 'creative',
                                                        timestamp: Date.now()
                                                    });
                                                    toast.success("Sent to Boardroom!");
                                                    setShowSendMenu(false);
                                                }}
                                                className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-violet-600/20 hover:text-violet-300 transition-colors flex items-center justify-between"
                                            >
                                                <span>Boardroom Deck</span>
                                            </button>
                                            <button
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    sendToModule('touring', {
                                                        assetId: item.id,
                                                        assetUrl: item.url,
                                                        // eslint-disable-next-line @typescript-eslint/no-explicit-any
                                                        assetType: item.type as any,
                                                        prompt: item.prompt || 'Gallery Asset',
                                                        targetView: 'rider',
                                                        originModule: 'creative',
                                                        timestamp: Date.now()
                                                    });
                                                    toast.success("Sent to Tour Rider!");
                                                    setShowSendMenu(false);
                                                }}
                                                className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-violet-600/20 hover:text-violet-300 transition-colors flex items-center justify-between"
                                            >
                                                <span>Tour Tech Rider</span>
                                            </button>
                                            <div className="px-2.5 py-1 text-[8px] font-bold text-gray-500 uppercase tracking-widest border-t border-b border-white/5">
                                                Creative Stages
                                            </div>
                                            {item.type === 'video' && (
                                                <>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            sendToStage('veo', {
                                                                item,
                                                                role: 'source-video',
                                                                originStage: item.prompt.startsWith('Omni ') ? 'omni' : 'veo',
                                                                timestamp: Date.now()
                                                            });
                                                            toast.success("Sent to Veo for frame-continuity generation!");
                                                            setShowSendMenu(false);
                                                        }}
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-cyan-600/20 hover:text-cyan-300 transition-colors"
                                                    >
                                                        <span>→ Veo (continue)</span>
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            sendToStage('omni', {
                                                                item,
                                                                role: 'source-video',
                                                                originStage: item.prompt.startsWith('Omni ') ? 'omni' : 'veo',
                                                                timestamp: Date.now()
                                                            });
                                                            toast.success("Sent to Omni for remixing!");
                                                            setShowSendMenu(false);
                                                        }}
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-purple-600/20 hover:text-purple-300 transition-colors"
                                                    >
                                                        <span>→ Omni (source)</span>
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            sendToStage('editor', {
                                                                item,
                                                                role: 'source-video',
                                                                originStage: item.prompt.startsWith('Omni ') ? 'omni' : 'veo',
                                                                timestamp: Date.now()
                                                            });
                                                            toast.success("Opening video in the timeline editor!");
                                                            setShowSendMenu(false);
                                                        }}
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-emerald-600/20 hover:text-emerald-300 transition-colors"
                                                    >
                                                        <span>→ Timeline Editor</span>
                                                    </button>
                                                </>
                                            )}
                                            {item.type === 'image' && (
                                                <>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            sendToStage('veo', {
                                                                item,
                                                                role: 'first-frame',
                                                                originStage: 'image',
                                                                timestamp: Date.now()
                                                            });
                                                            toast.success("Sent to Veo as first frame!");
                                                            setShowSendMenu(false);
                                                        }}
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-cyan-600/20 hover:text-cyan-300 transition-colors"
                                                    >
                                                        <span>→ Veo (frame)</span>
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            sendToStage('omni', {
                                                                item,
                                                                role: 'first-frame',
                                                                originStage: 'image',
                                                                timestamp: Date.now()
                                                            });
                                                            toast.success("Sent to Omni as the starting frame!");
                                                            setShowSendMenu(false);
                                                        }}
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-purple-600/20 hover:text-purple-300 transition-colors"
                                                    >
                                                        <span>→ Omni (start)</span>
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            sendToStage('omni', {
                                                                item,
                                                                role: 'reference-image',
                                                                originStage: 'image',
                                                                timestamp: Date.now()
                                                            });
                                                            toast.success("Sent to Omni as reference!");
                                                            setShowSendMenu(false);
                                                        }}
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-purple-600/20 hover:text-purple-300 transition-colors"
                                                    >
                                                        <span>→ Omni (ref)</span>
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            sendToStage('editor', {
                                                                item,
                                                                role: 'image-input',
                                                                originStage: 'image',
                                                                timestamp: Date.now()
                                                            });
                                                            toast.success("Opening image in the timeline editor!");
                                                            setShowSendMenu(false);
                                                        }}
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-emerald-600/20 hover:text-emerald-300 transition-colors"
                                                    >
                                                        <span>→ Timeline Editor</span>
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setSelectedItem(item);
                                                            useStore.getState().setRightPanelTab('context');
                                                            toast.info("Target selected. Open 'Likeness Fusion' in Studio Controls.");
                                                            setShowSendMenu(false);
                                                        }}
                                                        data-testid="send-to-likeness-fusion"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-green-600/20 hover:text-green-300 transition-colors"
                                                    >
                                                        <span>→ Likeness Fusion</span>
                                                    </button>
                                                    <button
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setSelectedItem(item);
                                                            useStore.getState().setRightPanelTab('context');
                                                            toast.info("Target selected. Open 'Brand Compliance' in Studio Controls.");
                                                            setShowSendMenu(false);
                                                        }}
                                                        data-testid="send-to-brand-compliance"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-purple-600/20 hover:text-purple-300 transition-colors"
                                                    >
                                                        <span>→ Brand Compliance</span>
                                                    </button>
                                                    <button
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            setShowSendMenu(false);
                                                            try {
                                                                const { generateMockup } = await import('@/services/mockup/MockupService');
                                                                const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
                                                                const resolved = await resolveStorageUrl(item.url);
                                                                toast.info("Generating vinyl mockup...");
                                                                const res = await generateMockup({ artworkUrl: resolved, kind: 'vinyl-12', scene: 'studio' });
                                                                if (res?.url) {
                                                                    const projId = useStore.getState().currentProjectId || 'default';
                                                                    useStore.getState().addToHistory?.({
                                                                        id: `mockup_${Date.now()}`,
                                                                        projectId: projId,
                                                                        type: 'image',
                                                                        url: res.url,
                                                                        prompt: `Vinyl 12" Mockup for ${item.prompt || 'artwork'}`,
                                                                        timestamp: Date.now(),
                                                                        meta: 'mockup',
                                                                    });
                                                                    toast.success("Vinyl mockup created and added to history!");
                                                                }
                                                            } catch {
                                                                toast.error("Mockup generation failed.");
                                                            }
                                                        }}
                                                        data-testid="send-to-mockup"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-amber-600/20 hover:text-amber-300 transition-colors"
                                                    >
                                                        <span>→ Merch Mockup</span>
                                                    </button>
                                                    <button
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            setShowSendMenu(false);
                                                            setUpscaleProgress(0);
                                                            await runLocalUpscale(item, 2, toast, setUpscaleProgress);
                                                            setUpscaleProgress(null);
                                                        }}
                                                        data-testid="send-to-upscale-2x"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-cyan-600/20 hover:text-cyan-300 transition-colors"
                                                    >
                                                        <span>→ Upscale 2×</span>
                                                    </button>
                                                    <button
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            setShowSendMenu(false);
                                                            setUpscaleProgress(0);
                                                            await runLocalUpscale(item, 4, toast, setUpscaleProgress);
                                                            setUpscaleProgress(null);
                                                        }}
                                                        data-testid="send-to-upscale-4x"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-cyan-600/20 hover:text-cyan-300 transition-colors"
                                                    >
                                                        <span>→ Upscale 4×</span>
                                                    </button>
                                                    <button
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            setShowSendMenu(false);
                                                            await runPrintPack(item, toast);
                                                        }}
                                                        data-testid="send-to-print-pack"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-lime-600/20 hover:text-lime-300 transition-colors"
                                                    >
                                                        <span>→ Upscale + Print Pack</span>
                                                    </button>
                                                    <button
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            setShowSendMenu(false);
                                                            try {
                                                                const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
                                                                const resolved = await resolveStorageUrl(item.url);
                                                                const dims = await imageSize(resolved);
                                                                const { PrintSpecDialog } = await import('@/components/ui/PrintSpecDialog');
                                                                const plan = await PrintSpecDialog.call({
                                                                    srcWidth: dims.width,
                                                                    srcHeight: dims.height,
                                                                    // ISSUE-322: the dialog delivers the exact print file
                                                                    // (px + DPI metadata) itself; caller holds the master.
                                                                    sourceUrl: resolved,
                                                                    exporter: async (p, onProgress) => {
                                                                        const { exportMasterAsset } = await import('@/services/export/AssetExporter');
                                                                        let printMasterUrl = resolved;
                                                                        if (p.verdict === 'insufficient') {
                                                                            throw new Error('This source cannot reach the selected target with the available engines. Choose a smaller print size or a larger source.');
                                                                        }
                                                                        if (p.verdict === 'upscale') {
                                                                            const dataUrl = await sourceDataUrl(resolved);
                                                                            if (window.electronAPI?.upscale) {
                                                                                const { upscalerService } = await import('@/services/upscale/UpscalerService');
                                                                                const scale = p.requiredUpscaleFactor <= 2 ? 2 : 4;
                                                                                const outcome = await upscalerService.upscale({ dataUrl, scale, prompt: item.prompt });
                                                                                printMasterUrl = outcome.outputDataUrl;
                                                                            } else {
                                                                                const { browserUpscale } = await import('@/services/upscale/BrowserUpscale');
                                                                                const outcome = await browserUpscale({ dataUrl, required: p.required, onProgress });
                                                                                printMasterUrl = outcome.url;

                                                                            }
                                                                        }
                                                                        const bundle = await exportMasterAsset({
                                                                            masterUrl: printMasterUrl,
                                                                            presets: [{ dimensionId: 'print', printPresetId: p.presetId, printDpi: p.dpi, fit: 'cover' }],
                                                                        });
                                                                        const { preparePressHandoff } = await import('@/services/print/preparePressHandoff');
                                                                        const pressDownload = await preparePressHandoff(bundle);
                                                                        if (pressDownload) return pressDownload;
                                                                        const { prepareZipDownload } = await import('@/services/export/AssetExporter');
                                                                        return prepareZipDownload(bundle, `print-${p.presetId}-${Date.now()}`);
                                                                    },
                                                                });
                                                                if (plan) {
                                                                    toast.info(`Print plan delivered: ${plan.summary}`);
                                                                }
                                                            } catch (error) {
                                                                toast.error(error instanceof Error ? `Print size check failed: ${error.message}` : 'Print size check failed.');
                                                            }
                                                        }}
                                                        data-testid="send-to-print-check"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-teal-600/20 hover:text-teal-300 transition-colors"
                                                    >
                                                        <span>→ Print Size Check</span>
                                                    </button>
                                                    <button
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            setShowSendMenu(false);
                                                            try {
                                                                const { exportMasterAsset, downloadAsZip } = await import('@/services/export/AssetExporter');
                                                                const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
                                                                const resolved = await resolveStorageUrl(item.url);
                                                                toast.info("Generating multi-platform asset crops...");
                                                                const bundle = await exportMasterAsset({
                                                                    masterUrl: resolved,
                                                                    presets: [
                                                                        { dimensionId: 'spotify_cover', fit: 'cover' },
                                                                        { dimensionId: 'ig_story', fit: 'contain-blur-pad' },
                                                                        { dimensionId: 'yt_banner', fit: 'contain-blur-pad' },
                                                                        { dimensionId: 'x_post', fit: 'contain-blur-pad' },
                                                                        { dimensionId: 'facebook_og', fit: 'contain-blur-pad' },
                                                                    ],
                                                                });
                                                                await downloadAsZip(bundle, `platform-bundle-${Date.now()}`);
                                                                toast.success("Platform export bundle downloaded!");
                                                            } catch {
                                                                toast.error("Platform bundle export failed.");
                                                            }
                                                        }}
                                                        data-testid="send-to-platform-export"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-blue-600/20 hover:text-blue-300 transition-colors"
                                                    >
                                                        <span>→ Platform Bundle</span>
                                                    </button>
                                                    <button
                                                        onClick={async (e) => {
                                                            e.stopPropagation();
                                                            setShowSendMenu(false);
                                                            try {
                                                                const { renderDistributionBundle } = await import('@/services/distribution/DistributionRenderPipeline');
                                                                const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
                                                                const resolved = await resolveStorageUrl(item.url);
                                                                toast.info("Rendering DSP-compliant distribution bundle...");
                                                                const bundle = await renderDistributionBundle({
                                                                    masterUrl: resolved,
                                                                    profileIds: ['spotify-cover', 'apple-itunes-cover', 'tidal-cover', 'print-12in-sleeve-300dpi'],
                                                                });
                                                                toast.success(`Rendered ${bundle.results.length} DSP delivery profiles with SHA-256 manifest!`);
                                                            } catch (err) {
                                                                toast.error(err instanceof Error ? err.message : "Distribution bundle failed.");
                                                            }
                                                        }}
                                                        data-testid="send-to-distribution-bundle"
                                                        className="w-full px-2.5 py-1.5 text-[10px] text-gray-300 hover:bg-emerald-600/20 hover:text-emerald-300 transition-colors"
                                                    >
                                                        <span>→ Distribution Bundle</span>
                                                    </button>
                                                </>
                                            )}
                                        </div>
                                    )}
                                </div>
                            </>
                        )}
                        {item.type === 'image' && (
                            <button
                                onClick={(e) => { e.stopPropagation(); addCharacterReference({ image: item, referenceType: 'subject' }); toast.success("Character Reference Set"); }}
                                data-testid="set-anchor-btn"
                                className="p-1.5 bg-gray-800/50 text-white rounded hover:bg-yellow-500 hover:text-black focus-visible:ring-2 focus-visible:ring-white/50 transition-colors"
                                title="Add Character Reference"
                                aria-label="Add Character Reference"
                            >
                                <Anchor size={14} />
                            </button>
                        )}
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                if (onDismissPanel) {
                                    onDismissPanel();
                                } else if (typeof useStore.getState === 'function') {
                                    const state = useStore.getState();
                                    if (state?.isRightPanelOpen && typeof state?.toggleRightPanel === 'function') {
                                        state.toggleRightPanel();
                                    }
                                }
                                setSelectedItem(item);
                                setViewMode('editor');
                            }}
                            data-testid="view-fullsize-btn"
                            className="p-1.5 bg-gray-800/50 text-white rounded hover:bg-gray-700 focus-visible:ring-2 focus-visible:ring-white/50 transition-colors"
                            title="View Fullsize"
                            aria-label="View Fullsize"
                        >
                            <Maximize2 size={14} />
                        </button>
                        <button
                            onClick={(e) => {
                                e.stopPropagation();
                                setPrompt(item.prompt);
                                setViewMode('direct');
                                toast.success("Prompt loaded for re-roll!");
                            }}
                            data-testid="reroll-btn"
                            className="p-1.5 bg-gray-800/50 text-white rounded hover:bg-dept-creative/50 hover:text-white transition-colors"
                            title="Re-roll with this prompt"
                            aria-label="Re-roll with this prompt"
                        >
                            <RotateCw size={14} />
                        </button>
                        <button
                            onClick={async (e) => {
                                e.stopPropagation();
                                try {
                                    const { downloadAsset } = await import('@/utils/download');
                                    // ISSUE-1395 (audit): export used the raw
                                    // item.url — a gs:// URI made the download
                                    // fail ("Failed to export asset"). Resolve
                                    // storage URIs to a downloadable URL first.
                                    const { resolveStorageUrl } = await import('@/services/storage/resolveStorageUrl');
                                    const resolvedUrl = await resolveStorageUrl(item.url);
                                    // ISSUE-921: Add proper file extension
                                    const ext = item.type === 'video' ? '.mp4' : item.type === 'music' ? '.mp3' : '.png';
                                    const filename = `${item.type}-export-${item.id.slice(0, 8)}${ext}`;
                                    const success = await downloadAsset(resolvedUrl, filename);
                                    if (success) {
                                        toast.success('Exported successfully.');
                                    } else {
                                        toast.error('Failed to export asset.');
                                    }
                                } catch {
                                    toast.error('Export failed.');
                                }
                            }}
                            data-testid="download-asset-btn"
                            className="p-1.5 bg-gray-800/50 text-white rounded hover:bg-green-600 transition-colors"
                            title={`Export asset: ${item.prompt || item.id}`}
                            aria-label={`Export asset: ${item.prompt || item.id}`}
                        >
                            <Download size={14} />
                        </button>
                        <button
                            onClick={(e) => { e.stopPropagation(); onDelete(item.id, item.type, item.origin as 'generated' | 'uploaded'); }}
                            data-testid="delete-asset-btn"
                            className="p-1.5 bg-red-500/10 text-red-500 rounded hover:bg-red-500 hover:text-white transition-colors border border-red-500/20"
                            title={`Delete asset: ${item.prompt || item.id}`}
                            aria-label={`Delete asset: ${item.prompt || item.id}`}
                        >
                            <Trash2 size={14} />
                        </button>
                        {item.type === 'music' && (
                            <button
                                onClick={(e) => {
                                    e.stopPropagation();
                                    const isCurrent = currentTrack?.id === item.id;
                                    if (isCurrent && isPlaying) {
                                        pauseTrack();
                                    } else if (isCurrent) {
                                        resumeTrack();
                                    } else {
                                        playTrack(item);
                                    }
                                }}
                                data-testid="play-asset-btn"
                                className={`p-1.5 rounded transition-colors ${currentTrack?.id === item.id && isPlaying ? 'bg-blue-600 text-white' : 'bg-gray-800/50 text-white hover:bg-blue-500'}`}
                                title={currentTrack?.id === item.id && isPlaying ? "Pause" : "Play"}
                                aria-label={currentTrack?.id === item.id && isPlaying ? "Pause" : "Play"}
                            >
                                {currentTrack?.id === item.id && isPlaying ? <Pause size={14} /> : <Play size={14} />}
                            </button>
                        )}
                    </div>
                </div>
            </div>

            {item.type === 'video' && (
                <div className="absolute top-2 right-2 w-6 h-6 bg-black/50 rounded-full flex items-center justify-center pointer-events-none">
                    <Play size={10} className="text-white ml-0.5" />
                </div>
            )}
            {item.type === 'music' && (
                <div className="absolute top-2 right-2 w-6 h-6 bg-blue-500/50 rounded-full flex items-center justify-center pointer-events-none">
                    <Download size={10} className="text-white" />
                </div>
            )}
            {/* ISSUE-918: SynthID badge removed pending proper provenance tracking.
                Generated assets don't have verified watermark metadata yet. */}
        </div>
    );
});
