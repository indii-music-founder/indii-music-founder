import React, { useState, useEffect, lazy, Suspense } from 'react';
import { Sparkles, MessageSquare, Image as ImageIcon, Download, Maximize2, X, Send, Loader2, LayoutGrid, Wand2 } from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { remoteRelayService } from '@/services/agent/RemoteRelayService';
import { buildGeneratedImagesGallery } from '@/modules/mobile-remote/components/GenerationMonitor';
import { triggerHaptic } from '@/modules/mobile-remote/haptics';
import { useToast } from '@/core/context/ToastContext';
import { downloadCapturedMedia } from '@/modules/mobile-remote/components/captureMedia';
import { judgeMobileRemoteIntent, type MobileRemoteIntentJudgment } from '@/config/typesafeJudgments';
import { JevRemoteHintBar } from '@/modules/mobile-remote/components/JevRemoteHintBar';
import RelayFeedAlert from '@/modules/mobile-remote/components/RelayFeedAlert';
import { useRelayFeed } from '@/modules/mobile-remote/useRelayFeed';
import { cn } from '@/lib/utils';
import { remoteUi, segmentItem } from '@/modules/mobile-remote/remoteUi';

const AgentChat = lazy(() => import('@/modules/mobile-remote/components/AgentChat'));
const GenerationMonitor = lazy(() => import('@/modules/mobile-remote/components/GenerationMonitor'));
const CommandPad = lazy(() => import('@/modules/mobile-remote/components/CommandPad'));

type StudioSubTab = 'outputs' | 'generate' | 'actions' | 'chat';

const STUDIO_VIEWS: Array<{ id: StudioSubTab; label: string; icon: typeof ImageIcon }> = [
    { id: 'outputs', label: 'Outputs', icon: ImageIcon },
    { id: 'generate', label: 'Generate', icon: Wand2 },
    { id: 'actions', label: 'Actions', icon: LayoutGrid },
    { id: 'chat', label: 'Chat', icon: MessageSquare },
];

interface StudioWorkViewProps {
    initialSubTab?: StudioSubTab;
    activeDesktopModule?: string | null;
    onOpenChatCommand?: (commandId?: string) => void;
    onNavigateRemoteTab?: (tab: 'home' | 'road' | 'stream' | 'encounters' | 'settings') => void;
    pendingChatCommandId?: string | null;
    onClearPendingCommand?: () => void;
    isPaired: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    onSendCommand?: (command: { type: string; payload: any }) => void | Promise<string | null | void>;
    pendingChatAttachment?: { url: string; mimeType: string; name: string } | null;
    onClearPendingAttachment?: () => void;
}

export default function StudioWorkView({
    initialSubTab = 'outputs',
    activeDesktopModule,
    onOpenChatCommand,
    onNavigateRemoteTab,
    isPaired,
    onSendCommand,
    pendingChatAttachment,
    pendingChatCommandId,
    onClearPendingCommand,
    onClearPendingAttachment,
}: StudioWorkViewProps) {
    const toast = useToast();
    const [subTab, setSubTab] = useState<StudioSubTab>(
        pendingChatAttachment || pendingChatCommandId ? 'chat' : initialSubTab
    );
    const { commands: relayCommands, responses: relayResponses, feedError, retryFeed } = useRelayFeed(true);
    const [selectedImage, setSelectedImage] = useState<{ url: string; prompt: string } | null>(null);
    const [flyerPrompt, setFlyerPrompt] = useState('');
    const [isGenerating, setIsGenerating] = useState(false);
    const [jevHint, setJevHint] = useState<MobileRemoteIntentJudgment | null>(null);

    const studioSignal = flyerPrompt.trim() || activeDesktopModule || '';

    useEffect(() => {
        if (!studioSignal) return;
        let cancelled = false;
        const delayMs = flyerPrompt.trim().length > 0 ? 200 : 0;
        const timer = setTimeout(() => {
            void judgeMobileRemoteIntent({
                tab: 'studio',
                text: studioSignal,
                desktopModule: activeDesktopModule,
            }).then((judgment) => {
                if (!cancelled) setJevHint(judgment);
            });
        }, delayMs);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [studioSignal, flyerPrompt, activeDesktopModule]);

    useEffect(() => {
        if (pendingChatAttachment || pendingChatCommandId) {
            setSubTab('chat');
            return;
        }
        setSubTab(initialSubTab);
    }, [initialSubTab, pendingChatAttachment, pendingChatCommandId]);

    // Combine all image URLs returned by relay responses
    const allImages = React.useMemo(() => {
        // Collect responses with image URLs
        const responseImages = relayResponses.flatMap((res) => {
            if (!res.imageUrls || res.imageUrls.length === 0) return [];
            const prompt = res.text || 'Studio generation';
            const timestamp = typeof res.timestamp === 'number'
                ? res.timestamp
                : (res.timestamp as { toMillis?: () => number })?.toMillis?.() || Date.now();
            return res.imageUrls.map((url) => ({ url, prompt, timestamp }));
        });

        // Also merge with standard gallery reducer for complete coverage
        const gallery = buildGeneratedImagesGallery(relayCommands, relayResponses, []);

        const map = new Map<string, { url: string; prompt: string; timestamp?: number }>();
        [...responseImages, ...gallery].forEach((img) => {
            if (!map.has(img.url)) {
                map.set(img.url, img);
            }
        });

        return Array.from(map.values()).sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0));
    }, [relayCommands, relayResponses]);

    const handleGenerateFlyer = async (e: React.FormEvent) => {
        e.preventDefault();
        const trimmed = flyerPrompt.trim();
        if (!trimmed || isGenerating) return;

        setIsGenerating(true);
        triggerHaptic([40, 80]);

        try {
            // Send image generation command to desktop
            const commandId = await remoteRelayService.sendCommand(
                `[GENERATE_IMAGE] ${trimmed}`,
                'creative',
                {
                    type: 'generate_image',
                    aspectRatio: '4:5', // Best aspect ratio for flyers
                },
                'studio'
            );
            if (!commandId) {
                throw new Error('Studio did not accept the flyer request. Check connection and retry.');
            }
            toast.success('Flyer request sent to desktop studio.');
            setFlyerPrompt('');
        } catch (error) {
            toast.error(error instanceof Error ? error.message : 'Failed to send flyer request.');
        } finally {
            setIsGenerating(false);
        }
    };

    const handleDownload = async (url: string, filename = 'studio-work.png') => {
        triggerHaptic(40);
        try {
            const res = await fetch(url);
            // A failed or expired image URL returns an error page; saving that as
            // a .png and reporting success would hand the user a broken file.
            if (!res.ok) throw new Error(`Flyer download failed (HTTP ${res.status})`);
            const blob = await res.blob();
            if (blob.type && !blob.type.startsWith('image/')) {
                throw new Error(`Flyer download returned ${blob.type}, not an image`);
            }
            downloadCapturedMedia(blob, filename);
            toast.success('Downloaded to phone.');
        } catch {
            // Fallback: open directly in new tab for saving to camera roll
            window.open(url, '_blank');
        }
    };

    return (
        <div className="flex flex-col flex-1 min-h-0 overflow-hidden">
            {/* Sub-navigation */}
            <div className={cn(remoteUi.segment, 'mb-3 shrink-0')} role="group" aria-label="Studio views">
                {STUDIO_VIEWS.map(({ id, label, icon: Icon }) => (
                    <button
                        key={id}
                        type="button"
                        aria-pressed={subTab === id}
                        onClick={() => { triggerHaptic(30); setSubTab(id); }}
                        className={segmentItem(subTab === id)}
                    >
                        <Icon className="size-4 shrink-0" aria-hidden="true" />
                        <span>{label}</span>
                    </button>
                ))}
            </div>

            {/* TypeSafe Jev Contextual Hint (non-chat subtabs) */}
            {subTab !== 'chat' && studioSignal && jevHint && (
                <JevRemoteHintBar
                    judgment={jevHint}
                    className="mb-3 shrink-0"
                    onAction={(judgment) => {
                        if (judgment.recommendedTab !== 'studio' && onNavigateRemoteTab && (
                            judgment.recommendedTab === 'home' ||
                            judgment.recommendedTab === 'road' ||
                            judgment.recommendedTab === 'stream' ||
                            judgment.recommendedTab === 'encounters' ||
                            judgment.recommendedTab === 'settings'
                        )) {
                            onNavigateRemoteTab(judgment.recommendedTab);
                        } else if (judgment.recommendedDepartment === 'creative' && subTab !== 'outputs') {
                            setSubTab('outputs');
                        } else {
                            setSubTab('chat');
                        }
                    }}
                />
            )}

            {/* SubTab Views */}
            {subTab === 'chat' ? (
                <div className="flex-1 min-h-0 overflow-hidden">
                    <Suspense fallback={<div className="flex items-center justify-center h-48"><Loader2 className="w-6 h-6 animate-spin text-stone-400" /></div>}>
                        <AgentChat
                            isPaired={isPaired}
                            onSendCommand={onSendCommand || (() => {})}
                            initialCommandId={pendingChatCommandId}
                            onClearInitialCommand={onClearPendingCommand}
                            initialAttachment={pendingChatAttachment}
                            onClearInitialAttachment={onClearPendingAttachment}
                        />
                    </Suspense>
                </div>
            ) : subTab === 'generate' ? (
                <div className="flex-1 min-h-0 overflow-y-auto pb-4 custom-scrollbar">
                    <Suspense fallback={<Loader2 className="w-6 h-6 animate-spin text-stone-400" />}>
                        <GenerationMonitor isPaired={isPaired} />
                    </Suspense>
                </div>
            ) : subTab === 'actions' ? (
                <div className="flex-1 min-h-0 overflow-y-auto pb-4 custom-scrollbar">
                    <Suspense fallback={<Loader2 className="w-6 h-6 animate-spin text-stone-400" />}>
                        <CommandPad
                            isPaired={isPaired}
                            onSendCommand={onSendCommand || (() => {})}
                            activeDesktopModule={activeDesktopModule}
                            onOpenChat={(commandId) => {
                                onOpenChatCommand?.(commandId);
                                setSubTab('chat');
                            }}
                            onNavigateRemoteTab={onNavigateRemoteTab}
                        />
                    </Suspense>
                </div>
            ) : (
                <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                    {/* Quick Flyer Prompt Bar */}
                    <form onSubmit={handleGenerateFlyer} className="pb-3">
                        <div className="relative flex items-center">
                            <Sparkles className="w-4 h-4 absolute left-3.5 text-stone-500 pointer-events-none" />
                            <input
                                type="text"
                                value={flyerPrompt}
                                onChange={(e) => setFlyerPrompt(e.target.value)}
                                placeholder="Make a flyer for Friday’s show…"
                                aria-label="Flyer prompt"
                                className={cn(remoteUi.input, 'pl-10 pr-12')}
                            />
                            <button
                                type="submit"
                                aria-label={isGenerating ? 'Sending flyer request' : 'Send flyer request'}
                                disabled={!flyerPrompt.trim() || isGenerating}
                                className={cn(remoteUi.sendButton, 'absolute right-0.5 size-10')}
                            >
                                {isGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
                            </button>
                        </div>
                    </form>

                    {/* Outputs Grid */}
                    <div className="flex-1 overflow-y-auto pb-4 custom-scrollbar">
                        {feedError && <RelayFeedAlert message={feedError} onRetry={retryFeed} />}
                        {allImages.length === 0 ? (feedError ? null : (
                            <div className={cn(remoteUi.card, 'flex flex-col items-center justify-center py-12 px-6 text-center space-y-2')}>
                                <div className="size-11 rounded-xl bg-white/[0.05] flex items-center justify-center text-stone-400">
                                    <ImageIcon className="w-6 h-6" />
                                </div>
                                <h4 className="text-sm font-semibold text-stone-100">No outputs yet</h4>
                                <p className="text-xs text-stone-500 max-w-[240px]">
                                    Ask for a flyer above or use Generate. Finished images from Studio show up here.
                                </p>
                            </div>
                        )) : (
                            <div className="grid grid-cols-2 gap-3">
                                {allImages.map((img, idx) => (
                                    <motion.div
                                        key={`${img.url}-${idx}`}
                                        initial={{ opacity: 0, scale: 0.95 }}
                                        animate={{ opacity: 1, scale: 1 }}
                                        transition={{ duration: 0.2 }}
                                        className="group relative rounded-2xl overflow-hidden border border-white/10 bg-[#181411] shadow-lg aspect-square flex flex-col justify-end"
                                    >
                                        <img
                                            src={img.url}
                                            alt={img.prompt || 'Studio output'}
                                            className="absolute inset-0 w-full h-full object-cover"
                                            loading="lazy"
                                        />
                                        <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent opacity-90" />

                                        <div className="relative p-2.5 flex items-center justify-between z-10">
                                            <p className="text-[10px] text-stone-200 font-medium line-clamp-1 flex-1 pr-1 font-sans">
                                                {img.prompt}
                                            </p>
                                            <div className="flex items-center gap-1 shrink-0">
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedImage(img)}
                                                    aria-label={`View flyer ${idx + 1} fullscreen`}
                                                    className="w-9 h-9 rounded-lg bg-black/60 backdrop-blur-md border border-white/20 text-white flex items-center justify-center hover:bg-black/80 transition-all cursor-pointer"
                                                    title="View Fullscreen"
                                                >
                                                    <Maximize2 className="w-3.5 h-3.5" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleDownload(img.url, `flyer-${idx + 1}.png`)}
                                                    aria-label={`Download flyer ${idx + 1}`}
                                                    className="w-9 h-9 rounded-lg bg-[#FFB800] text-[#1A1205] flex items-center justify-center hover:bg-[#FFC933] transition-all cursor-pointer"
                                                    title="Download"
                                                >
                                                    <Download className="w-3.5 h-3.5" />
                                                </button>
                                            </div>
                                        </div>
                                    </motion.div>
                                ))}
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* Fullscreen Image Preview Lightbox */}
            <AnimatePresence>
                {selectedImage && (
                    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/95 backdrop-blur-xl">
                        <button
                            type="button"
                            onClick={() => setSelectedImage(null)}
                            className="absolute top-6 right-6 w-10 h-10 rounded-full bg-white/10 border border-white/20 text-white flex items-center justify-center hover:bg-white/20 transition-all cursor-pointer z-50"
                        >
                            <X className="w-5 h-5" />
                        </button>

                        <div className="max-w-md w-full flex flex-col items-center gap-4">
                            <div className="w-full max-h-[70vh] rounded-2xl overflow-hidden border border-white/15 bg-black flex items-center justify-center shadow-2xl">
                                <img
                                    src={selectedImage.url}
                                    alt={selectedImage.prompt}
                                    className="max-h-[70vh] w-full object-contain"
                                />
                            </div>

                            <p className="text-xs text-stone-300 text-center font-medium px-4 line-clamp-2">
                                {selectedImage.prompt}
                            </p>

                            <button
                                type="button"
                                onClick={() => handleDownload(selectedImage.url, 'studio-flyer.png')}
                                className="h-12 px-6 rounded-2xl bg-[#FFB800] text-[#1A1205] font-bold text-sm flex items-center gap-2 hover:bg-[#FFC933] transition-all cursor-pointer font-display"
                            >
                                <Download className="w-4 h-4" />
                                <span>Save to Phone</span>
                            </button>
                        </div>
                    </div>
                )}
            </AnimatePresence>
        </div>
    );
}
