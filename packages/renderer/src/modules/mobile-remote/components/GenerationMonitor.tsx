/**
 * GenerationMonitor — Remote image generation from phone.
 *
 * Two modes:
 * 1. Quick Generate — Type a prompt, send it through the Firestore relay
 *    as a 'generate_image' command. The desktop runs ImageGenerationService
 *    and relays the resulting Firebase Storage URL back.
 * 2. Monitor — Shows the current generation status from creativeControlsSlice
 *    when a generation is running on the desktop.
 *
 * Polished to guarantee >= 44x44px touch targets for all interactive presets and buttons.
 */

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import {
    Image as ImageIcon, Loader2, Sparkles, Send, Palette,
    Wand2, LayoutGrid, AlertCircle, RefreshCw, Activity
} from 'lucide-react';
import { remoteRelayService, type RemoteCommand, type RemoteResponse } from '@/services/agent/RemoteRelayService';
import RelayFeedAlert from '@/modules/mobile-remote/components/RelayFeedAlert';
import { useRelayFeed } from '@/modules/mobile-remote/useRelayFeed';
import type { Unsubscribe } from 'firebase/firestore';
import { motion, AnimatePresence, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';
import { logger } from '@/utils/logger';

// ─── Aspect Ratio Options ────────────────────────────────────────────────────
const ASPECT_RATIOS = [
    { label: '1:1', value: '1:1', icon: '◻️' },
    { label: '16:9', value: '16:9', icon: '🖥️' },
    { label: '9:16', value: '9:16', icon: '📱' },
    { label: '4:3', value: '4:3', icon: '🖼️' },
];

// ─── Style Presets ───────────────────────────────────────────────────────────
const STYLE_PRESETS = [
    { label: 'Cinematic', prefix: 'Cinematic, dramatic lighting, film grain, ' },
    { label: 'Album Art', prefix: 'Music album cover art, bold typography space, ' },
    { label: 'Streetwear', prefix: 'Luxury streetwear aesthetic, urban, high fashion, ' },
    { label: 'Neon', prefix: 'Colorful neon lights, night scene, reflective surfaces, ' },
    { label: 'Minimal', prefix: 'Minimalist, clean, negative space, elegant, ' },
    { label: 'Vintage', prefix: 'Retro vintage, 35mm film, faded colors, nostalgic, ' },
];

interface GeneratedImage {
    url: string;
    prompt: string;
    timestamp?: number;
}

function timestampToMillis(timestamp: unknown): number {
    if (typeof timestamp === 'number') return timestamp;
    if (timestamp && typeof timestamp === 'object' && 'toMillis' in timestamp) {
        const toMillis = (timestamp as { toMillis?: () => number }).toMillis;
        if (typeof toMillis === 'function') return toMillis();
    }
    return 0;
}

function cleanPrompt(commandText?: string): string {
    return (commandText || 'Remote image generation')
        .replace(/^\[GENERATE_IMAGE\]\s*/, '')
        .trim() || 'Remote image generation';
}

/**
 * ISSUE-990: the same relay `imageUrls` channel is reused by non-generation
 * responses ([SHOW] retrievals, chat/boardroom replies). Only a command the
 * phone itself tagged as a real image generation request
 * (`metadata.type === 'generate_image'`) may populate the "Recent Generates"
 * gallery — an unmatched/orphan response is quarantined (excluded), never
 * relabeled with a generic "Remote image generation" caption.
 */
// eslint-disable-next-line react-refresh/only-export-components -- pure gallery reducer is exported for regression tests
export function buildGeneratedImagesGallery(
    relayCommands: RemoteCommand[],
    relayResponses: RemoteResponse[],
    localGeneratedImages: GeneratedImage[]
): GeneratedImage[] {
    const generateImagePromptById = new Map<string, string>();
    relayCommands.forEach(command => {
        if (command.id && command.metadata?.type === 'generate_image') {
            generateImagePromptById.set(command.id, cleanPrompt(command.text));
        }
    });

    const relayImages = relayResponses.flatMap(response => {
        if (!response.imageUrls || response.imageUrls.length === 0) return [];
        const prompt = generateImagePromptById.get(response.commandId);
        if (prompt === undefined) return [];
        const timestamp = timestampToMillis(response.timestamp);
        return response.imageUrls.map(url => ({ url, prompt, timestamp }));
    });

    const byUrl = new Map<string, GeneratedImage>();
    [...relayImages, ...localGeneratedImages].forEach(image => {
        if (!byUrl.has(image.url)) {
            byUrl.set(image.url, image);
        }
    });

    return Array.from(byUrl.values())
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
        .slice(0, 24);
}

/** What the phone tells the user when it stops tracking a generation it sent. */
const ABANDON_COPY = {
    timeout: {
        cancelled: 'Generation timed out and was cancelled — no cost incurred.',
        alreadyStarted: 'Generation timed out, but the desktop had already started — check desktop studio before retrying to avoid duplicate cost.',
        unconfirmed: 'Generation timed out and cancellation could not be confirmed — check desktop studio before retrying.',
    },
    listener: {
        cancelled: 'Lost the connection to Studio results, so this generation was cancelled before it started — no cost incurred.',
        alreadyStarted: 'Lost the connection to Studio results. The desktop already started this generation — check desktop studio for the image before retrying.',
        unconfirmed: 'Lost the connection to Studio results and cancellation could not be confirmed — check desktop studio before retrying.',
    },
} as const;

export default function GenerationMonitor({ isPaired = true }: { isPaired?: boolean }) {
    const {
        isGenerating,
        prompt: storePrompt,
        currentModule,
        isAgentProcessing,
    } = useStore(
        useShallow(state => ({
            isGenerating: state.isGenerating,
            prompt: state.prompt,
            currentModule: state.currentModule,
            isAgentProcessing: state.isAgentProcessing,
        }))
    );

    const prefersReducedMotion = useReducedMotion();
    const [inputPrompt, setInputPrompt] = useState('');
    const [aspectRatio, setAspectRatio] = useState('1:1');
    const [isSending, setIsSending] = useState(false);
    const [activeCommandId, setActiveCommandId] = useState<string | null>(null);
    const [localGeneratedImages, setLocalGeneratedImages] = useState<GeneratedImage[]>([]);
    const { commands: relayCommands, responses: relayResponses, feedError, retryFeed } = useRelayFeed(true);
    const [error, setError] = useState<string | null>(null);
    const [activeStylePreset, setActiveStylePreset] = useState<string | null>(null);
    const activeListenerRef = useRef<Unsubscribe | null>(null);
    const activeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const isMountedRef = useRef(true);
    const sendingRef = useRef(false);
    const requestSeqRef = useRef(0);
    // ISSUE-989: tracks the in-flight command so a timeout OR unmount can
    // actually cancel it in Firestore, not just detach the local listener.
    const activeCommandIdRef = useRef<string | null>(null);

    const handleStylePreset = useCallback((preset: typeof STYLE_PRESETS[0]) => {
        if (activeStylePreset === preset.label) {
            setInputPrompt(prev => prev.replace(preset.prefix, ''));
            setActiveStylePreset(null);
        } else {
            const cleanPrompt = STYLE_PRESETS.reduce((p, s) => p.replace(s.prefix, ''), inputPrompt);
            setInputPrompt(preset.prefix + cleanPrompt);
            setActiveStylePreset(preset.label);
        }
    }, [activeStylePreset, inputPrompt]);

    const handleGenerate = useCallback(async () => {
        const submittedPrompt = inputPrompt.trim();
        if (!isPaired || !submittedPrompt || isSending || sendingRef.current) return;

        requestSeqRef.current += 1;
        sendingRef.current = true;
        setIsSending(true);
        setError(null);
        let commandId: string | null = null;

        try {
            commandId = await remoteRelayService.sendCommand(
                `[GENERATE_IMAGE] ${submittedPrompt}`,
                undefined,
                { aspectRatio, type: 'generate_image' } as Record<string, unknown>,
                'studio'
            );

            if (!isMountedRef.current) {
                sendingRef.current = false;
                if (commandId) {
                    remoteRelayService.cancelCommand(commandId).catch((cancelError) => {
                        logger.warn('[GenerationMonitor] Failed to cancel command after unmount during send:', cancelError);
                    });
                }
                return;
            }

            if (!commandId) {
                sendingRef.current = false;
                setError('Cloud Pipeline Failure');
                setIsSending(false);
                return;
            }

            if (activeListenerRef.current) {
                activeListenerRef.current();
                activeListenerRef.current = null;
            }
            if (activeTimeoutRef.current) {
                clearTimeout(activeTimeoutRef.current);
                activeTimeoutRef.current = null;
            }
            activeCommandIdRef.current = commandId;
            setActiveCommandId(commandId);

            // Stop tracking this command (timeout, or its result listener died) and cancel it
            // if the desktop has not claimed it, so the phone never leaves unseen paid work queued.
            const abandonTracking = async (reason: 'timeout' | 'listener') => {
                if (activeCommandIdRef.current !== commandId) return;
                if (activeTimeoutRef.current) {
                    clearTimeout(activeTimeoutRef.current);
                    activeTimeoutRef.current = null;
                }
                if (activeListenerRef.current) {
                    activeListenerRef.current();
                    activeListenerRef.current = null;
                }
                sendingRef.current = false;
                if (isMountedRef.current) setIsSending(false);
                const copy = ABANDON_COPY[reason];
                // ISSUE-989: actively cancel in Firestore, not just detach the
                // listener — otherwise a pending command survives and a later
                // desktop recovery/backlog scan can still execute (and pay
                // for) a generation the phone already gave up on.
                try {
                    const cancelled = await remoteRelayService.cancelCommand(commandId);
                    // The user can start another generation while the cancellation
                    // transaction is in flight. Never let the older completion
                    // clear or annotate the newer command.
                    if (activeCommandIdRef.current !== commandId) return;
                    activeCommandIdRef.current = null;
                    if (!isMountedRef.current) return;
                    setActiveCommandId(null);
                    setError(cancelled ? copy.cancelled : copy.alreadyStarted);
                } catch (cancelErr) {
                    logger.warn(`[GenerationMonitor] Failed to cancel command after ${reason}:`, cancelErr);
                    if (activeCommandIdRef.current !== commandId) return;
                    activeCommandIdRef.current = null;
                    if (!isMountedRef.current) return;
                    setActiveCommandId(null);
                    setError(copy.unconfirmed);
                }
            };

            activeTimeoutRef.current = setTimeout(() => {
                activeTimeoutRef.current = null;
                void abandonTracking('timeout');
            }, 90000);

            activeListenerRef.current = remoteRelayService.onResponse(commandId, (response: RemoteResponse) => {
                if (response.isFinal && response.text) {
                    if (!isMountedRef.current || activeCommandIdRef.current !== commandId) return;
                    if (activeTimeoutRef.current) {
                        clearTimeout(activeTimeoutRef.current);
                        activeTimeoutRef.current = null;
                    }
                    if (activeListenerRef.current) {
                        activeListenerRef.current();
                        activeListenerRef.current = null;
                    }
                    activeCommandIdRef.current = null;
                    sendingRef.current = false;
                    setActiveCommandId(null);
                    setIsSending(false);

                    if (response.imageUrls && response.imageUrls.length > 0) {
                        const newImages = response.imageUrls.map((url: string) => ({
                            url,
                            prompt: submittedPrompt,
                            timestamp: Date.now(),
                        }));
                        setLocalGeneratedImages(prev => [...newImages, ...prev]);
                        setInputPrompt('');
                        setActiveStylePreset(null);
                    } else if (response.text.startsWith('ERROR:')) {
                        setError(response.text.replace('ERROR: ', ''));
                    } else {
                        setError(response.text);
                    }
                }
            }, () => {
                // Firestore ended this listener, so the result can no longer arrive here.
                void abandonTracking('listener');
            });
        } catch (err: unknown) {
            sendingRef.current = false;
            if (activeTimeoutRef.current) {
                clearTimeout(activeTimeoutRef.current);
                activeTimeoutRef.current = null;
            }
            if (activeListenerRef.current) {
                activeListenerRef.current();
                activeListenerRef.current = null;
            }
            if (commandId && activeCommandIdRef.current === commandId) {
                remoteRelayService.cancelCommand(commandId).catch((error) => {
                    logger.warn('[GenerationMonitor] Failed to cancel command after listener setup error:', error);
                });
                activeCommandIdRef.current = null;
                if (isMountedRef.current) setActiveCommandId(null);
            }
            if (isMountedRef.current) {
                setError(err instanceof Error ? err.message : 'Pipeline Error');
                setIsSending(false);
            }
        }
    }, [inputPrompt, aspectRatio, isSending, isPaired]);

    const handleCancel = useCallback(async () => {
        const commandId = activeCommandIdRef.current;
        if (!commandId) return;
        const cancelSeq = ++requestSeqRef.current;
        if (activeTimeoutRef.current) clearTimeout(activeTimeoutRef.current);
        activeTimeoutRef.current = null;
        activeListenerRef.current?.();
        activeListenerRef.current = null;
        activeCommandIdRef.current = null;
        sendingRef.current = false;
        setActiveCommandId(null);
        setIsSending(false);
        try {
            const cancelled = await remoteRelayService.cancelCommand(commandId);
            if (!isMountedRef.current || requestSeqRef.current !== cancelSeq) return;
            setError(cancelled
                ? 'Pending generation cancelled.'
                : 'Desktop may already be processing this request — check before retrying.');
        } catch (err) {
            logger.warn('[GenerationMonitor] Cancellation failed:', err);
            if (!isMountedRef.current || requestSeqRef.current !== cancelSeq) return;
            setError('Cancellation could not be confirmed — check desktop before retrying.');
        }
    }, []);

    const generatedImages = useMemo(
        () => buildGeneratedImagesGallery(relayCommands, relayResponses, localGeneratedImages),
        [localGeneratedImages, relayCommands, relayResponses]
    );

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
            if (activeTimeoutRef.current) {
                clearTimeout(activeTimeoutRef.current);
                activeTimeoutRef.current = null;
            }
            if (activeListenerRef.current) {
                activeListenerRef.current();
                activeListenerRef.current = null;
            }
            // ISSUE-989: navigating away mid-generation must not leave a
            // pending (uncancelled) command for a later backlog scan to pick
            // up — cancel it if the desktop hasn't claimed it yet.
            if (activeCommandIdRef.current) {
                remoteRelayService.cancelCommand(activeCommandIdRef.current).catch((error) => {
                    logger.warn('[GenerationMonitor] Failed to cancel pending command during cleanup:', error);
                });
                activeCommandIdRef.current = null;
            }
        };
    }, []);

    return (
        <div className="flex flex-col h-full space-y-6">
            {/* Gallery Section */}
            <AnimatePresence mode="popLayout">
                {generatedImages.length > 0 && (
                    <motion.div 
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        className="space-y-3"
                    >
                        <div className="flex items-center justify-between px-1">
                            <div className="flex items-center gap-2">
                                <LayoutGrid className="w-3.5 h-3.5 text-green-400" />
                                <span className="text-[10px] font-bold uppercase tracking-widest text-[#8e8e93]">Recent Generates</span>
                            </div>
                            <span className="text-[10px] font-bold text-white/40">{generatedImages.length} items</span>
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                            {generatedImages.slice(0, 4).map((img, i) => (
                                <motion.div
                                    key={i}
                                    layoutId={`img-${img.url}`}
                                    className="group relative aspect-square rounded-[24px] overflow-hidden border border-white/5 bg-white/[0.02]"
                                >
                                    <img
                                        src={img.url}
                                        alt={img.prompt}
                                        className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-110"
                                        loading="lazy"
                                    />
                                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-transparent to-transparent p-3 flex flex-col justify-end opacity-0 group-hover:opacity-100 transition-opacity duration-300">
                                        <p className="text-[9px] text-white/90 leading-snug line-clamp-2 font-medium">{img.prompt}</p>
                                    </div>
                                </motion.div>
                            ))}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Active Monitoring */}
            <AnimatePresence>
                {(isGenerating || isSending || (isAgentProcessing && currentModule === 'creative')) && (
                    <motion.div
                        initial={prefersReducedMotion ? false : { opacity: 0, y: 20 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.95 }}
                        className="relative overflow-hidden p-5 rounded-[32px] bg-white/[0.03] border border-blue-500/20 shadow-[0_20px_40px_-12px_rgba(59,130,246,0.1)]"
                    >
                        <div className="flex items-start gap-4">
                            <div className="w-12 h-12 rounded-2xl bg-blue-500/10 flex items-center justify-center flex-shrink-0 relative">
                                <motion.div 
                                    animate={prefersReducedMotion ? undefined : { rotate: 360 }}
                                    transition={prefersReducedMotion ? undefined : { repeat: Infinity, duration: 3, ease: "linear" }}
                                    className="absolute inset-0 rounded-2xl border-2 border-t-blue-500 border-r-transparent border-b-transparent border-l-transparent"
                                />
                                <Sparkles className="w-5 h-5 text-blue-400" />
                            </div>
                            <div className="flex-1 min-w-0">
                                <div className="flex items-center justify-between mb-1">
                                    <h4 className="text-sm font-bold text-white tracking-tight">
                                        {isSending ? 'Studio Generating…' : isGenerating ? 'Rendering Artifact…' : 'Agent Brainstorming…'}
                                    </h4>
                                    <Activity className="w-3 h-3 text-blue-400 animate-pulse" />
                                </div>
                                {isSending && (
                                    <button type="button" onClick={handleCancel} disabled={!activeCommandId} className="min-h-11 px-3 rounded-xl border border-white/20 text-xs text-white disabled:opacity-40">
                                        Cancel pending request
                                    </button>
                                )}
                                <p className="text-[10px] text-[#8e8e93] font-medium uppercase tracking-widest truncate">
                                    {isSending ? inputPrompt : (storePrompt || 'Processing Creative Directive')}
                                </p>
                                
                                <div className="mt-4 space-y-1.5">
                                    <div className="h-1.5 rounded-full bg-white/5 overflow-hidden">
                                        <motion.div
                                            initial={prefersReducedMotion ? false : { width: 0 }}
                                            animate={{ width: '100%' }}
                                            transition={prefersReducedMotion ? undefined : { repeat: Infinity, duration: 4, ease: "easeInOut" }}
                                            className="h-full bg-gradient-to-r from-blue-500 via-indigo-500 to-green-600 shadow-[0_0_10px_rgba(59,130,246,0.4)]"
                                        />
                                    </div>
                                    {/* ISSUE-991: no backend stage telemetry (allocation/resolution/
                                        upscaler) reaches the phone at all — this used to claim
                                        specific processing stages regardless of whether they were
                                        real, whether the job had even reached the provider, or
                                        whether it was an image job at all. Honest indeterminate
                                        copy only. */}
                                    <div className="flex justify-center items-center text-[9px] font-bold text-white/20 uppercase tracking-widest">
                                        <span>{isSending ? 'Working — no ETA available' : 'Waiting for desktop'}</span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {feedError && <RelayFeedAlert message={feedError} onRetry={retryFeed} />}

            {/* Empty State */}
            {!feedError && !isGenerating && !isSending && !isAgentProcessing && generatedImages.length === 0 && (
                <motion.div 
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    className="flex flex-col items-center justify-center py-12 text-center flex-1"
                >
                    <div className="w-20 h-20 rounded-[32px] bg-white/[0.02] border border-white/5 flex items-center justify-center mb-6 relative">
                        <motion.div
                            animate={prefersReducedMotion ? undefined : { rotate: [0, 90, 0], scale: [1, 1.1, 1] }}
                            transition={prefersReducedMotion ? undefined : { repeat: Infinity, duration: 6 }}
                            className="absolute inset-0 bg-blue-500/5 rounded-[32px] blur-xl"
                        />
                        <Wand2 className="w-8 h-8 text-white/10" />
                    </div>
                    <h3 className="text-sm font-bold text-white uppercase tracking-[0.2em] mb-2">Remote Creative</h3>
                    <p className="text-xs text-[#8e8e93] max-w-[220px] leading-relaxed">
                        Authorize image generation from your palm. Results sync to your studio automatically.
                    </p>
                </motion.div>
            )}

            {/* Error UI */}
            <AnimatePresence>
                {error && (
                    <motion.div
                        role="alert"
                        initial={prefersReducedMotion ? false : { opacity: 0, scale: 0.9 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={prefersReducedMotion ? undefined : { opacity: 0, scale: 0.9 }}
                        className="px-4 py-3 rounded-2xl bg-red-500/10 border border-red-500/20 flex items-center gap-3 text-red-400"
                    >
                        <AlertCircle className="w-4 h-4 flex-shrink-0" />
                        <span className="text-[10px] font-bold uppercase tracking-widest">{error}</span>
                        <button
                            type="button"
                            aria-label="Dismiss error"
                            onClick={() => setError(null)}
                            className="ml-auto opacity-40 hover:opacity-100 transition-opacity"
                        >
                            <RefreshCw className="w-3 h-3" />
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Input & Presets Section */}
            <div className="mt-auto space-y-4">
                {/* Presets */}
                <div className="flex items-center gap-3 overflow-x-auto no-scrollbar py-1">
                    <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center flex-shrink-0 border border-white/5" style={{ minWidth: '40px', minHeight: '40px' }}>
                        <Palette className="w-5 h-5 text-[#8e8e93]" />
                    </div>
                    <div className="flex gap-2.5">
                        {STYLE_PRESETS.map(preset => (
                            <motion.button
                                key={preset.label}
                                type="button"
                                whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                                onClick={() => handleStylePreset(preset)}
                                className={cn(
                                    "px-4.5 py-3 rounded-full text-[10px] font-extrabold uppercase tracking-widest whitespace-nowrap transition-all duration-300 border cursor-pointer",
                                    activeStylePreset === preset.label
                                        ? "bg-blue-500 text-white border-blue-400 shadow-[0_0_15px_rgba(59,130,246,0.3)]"
                                        : "bg-white/[0.03] text-[#8e8e93] border-white/5 hover:border-white/20"
                                )}
                                style={{ minHeight: '44px' }}
                            >
                                {preset.label}
                            </motion.button>
                        ))}
                    </div>
                </div>

                {/* Aspect Ratio */}
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-xl bg-white/5 flex items-center justify-center flex-shrink-0 border border-white/5" style={{ minWidth: '40px', minHeight: '40px' }}>
                        <ImageIcon className="w-5 h-5 text-[#8e8e93]" />
                    </div>
                    <div className="flex gap-2.5">
                        {ASPECT_RATIOS.map(ar => (
                            <motion.button
                                key={ar.value}
                                type="button"
                                whileTap={prefersReducedMotion ? undefined : { scale: 0.95 }}
                                onClick={() => setAspectRatio(ar.value)}
                                className={cn(
                                    "px-4.5 py-3 rounded-xl text-[9px] font-extrabold uppercase tracking-widest transition-all duration-300 border cursor-pointer flex items-center gap-1.5",
                                    aspectRatio === ar.value
                                        ? "bg-white/[0.08] text-white border-white/20"
                                        : "bg-transparent text-[#636366] border-white/5 hover:border-white/10"
                                )}
                                style={{ minHeight: '44px' }}
                            >
                                <span>{ar.icon}</span> <span>{ar.label}</span>
                            </motion.button>
                        ))}
                    </div>
                </div>

                {/* Prompt Bar */}
                <div className="relative group">
                    <div className="absolute inset-0 bg-blue-500/10 blur-xl opacity-0 group-focus-within:opacity-100 transition-opacity duration-500" />
                    <div className="relative flex items-center gap-3.5 p-3.5 rounded-[28px] bg-white/[0.03] border border-white/10 focus-within:border-white/20 transition-all duration-300">
                        <Wand2 className="w-5.5 h-5.5 text-blue-400 ml-2" />
                        <input
                            type="text"
                            value={inputPrompt}
                            onChange={e => {
                                setInputPrompt(e.target.value);
                                setError(null);
                            }}
                            onKeyDown={e => {
                                if (e.key === 'Enter') void handleGenerate();
                            }}
                            placeholder="Describe visual concept…"
                            disabled={isSending || !isPaired}
                            className="flex-1 bg-transparent text-sm text-white placeholder:text-[#636366] outline-none font-medium"
                        />
                        <motion.button
                            type="button"
                            aria-label="Generate image"
                            whileTap={prefersReducedMotion ? undefined : { scale: 0.9 }}
                            onClick={() => void handleGenerate()}
                            disabled={!isPaired || !inputPrompt.trim() || isSending}
                            className={cn(
                                "w-12 h-12 rounded-[20px] flex items-center justify-center transition-all shadow-lg cursor-pointer",
                                inputPrompt.trim() && !isSending 
                                    ? "bg-white text-black shadow-white/10" 
                                    : "bg-white/5 text-[#48484a] cursor-not-allowed"
                            )}
                            style={{ minWidth: '48px', minHeight: '48px' }}
                        >
                            {isSending ? (
                                <Loader2 className="w-5.5 h-5.5 animate-spin" />
                            ) : (
                                <Send className="w-5.5 h-5.5" />
                            )}
                        </motion.button>
                    </div>
                </div>
            </div>
        </div>
    );
}
