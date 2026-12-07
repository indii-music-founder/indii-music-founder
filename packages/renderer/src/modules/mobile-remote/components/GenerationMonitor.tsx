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
import { Loader2, Send, AlertCircle } from 'lucide-react';
import { remoteRelayService, type RemoteCommand, type RemoteResponse } from '@/services/agent/RemoteRelayService';
import RelayFeedAlert from '@/modules/mobile-remote/components/RelayFeedAlert';
import { useRelayFeed } from '@/modules/mobile-remote/useRelayFeed';
import type { Unsubscribe } from 'firebase/firestore';
import { cn } from '@/lib/utils';
import { remoteUi, segmentItem, chip } from '@/modules/mobile-remote/remoteUi';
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

    const isWorking = isGenerating || isSending || (isAgentProcessing && currentModule === 'creative');

    return (
        <div className="flex flex-col gap-5">
            {/* Prompt first: it's what this screen is for. */}
            <div className="space-y-2">
                <label htmlFor="remote-generate-prompt" className={remoteUi.label}>Describe the image</label>
                <div className="flex items-center gap-2">
                    <input
                        id="remote-generate-prompt"
                        type="text"
                        value={inputPrompt}
                        onChange={e => {
                            setInputPrompt(e.target.value);
                            setError(null);
                        }}
                        onKeyDown={e => {
                            if (e.key === 'Enter') void handleGenerate();
                        }}
                        placeholder={isPaired ? 'Album cover, night drive, rain on glass…' : 'Connect Studio to generate'}
                        disabled={isSending || !isPaired}
                        className={remoteUi.input}
                    />
                    <button
                        type="button"
                        aria-label="Generate image"
                        onClick={() => void handleGenerate()}
                        disabled={!isPaired || !inputPrompt.trim() || isSending}
                        className={cn(remoteUi.sendButton, 'size-11')}
                    >
                        {isSending ? <Loader2 className="size-4 animate-spin" /> : <Send className="size-4" />}
                    </button>
                </div>
            </div>

            <div className="space-y-2">
                <p className={remoteUi.label}>Style</p>
                <div className="flex flex-wrap gap-2">
                    {STYLE_PRESETS.map(preset => (
                        <button
                            key={preset.label}
                            type="button"
                            aria-pressed={activeStylePreset === preset.label}
                            onClick={() => handleStylePreset(preset)}
                            className={chip(activeStylePreset === preset.label)}
                        >
                            {preset.label}
                        </button>
                    ))}
                </div>
            </div>

            <div className="space-y-2">
                <p className={remoteUi.label}>Shape</p>
                <div className={remoteUi.segment} role="group" aria-label="Image shape">
                    {ASPECT_RATIOS.map(ar => (
                        <button
                            key={ar.value}
                            type="button"
                            aria-pressed={aspectRatio === ar.value}
                            onClick={() => setAspectRatio(ar.value)}
                            className={segmentItem(aspectRatio === ar.value)}
                        >
                            {ar.label}
                        </button>
                    ))}
                </div>
            </div>

            {error && (
                <div role="alert" className="flex items-start gap-3 rounded-xl border border-red-500/25 bg-red-500/10 px-3 py-2.5 text-sm text-red-200">
                    <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                    <span className="flex-1">{error}</span>
                    <button
                        type="button"
                        aria-label="Dismiss error"
                        onClick={() => setError(null)}
                        className="shrink-0 text-xs font-medium text-red-200/80 underline underline-offset-4 cursor-pointer"
                    >
                        Dismiss
                    </button>
                </div>
            )}

            {isWorking && (
                <div role="status" className={cn(remoteUi.card, 'p-4')}>
                    <div className="flex items-center gap-3">
                        <Loader2 className="size-5 shrink-0 animate-spin text-[#FFB800]" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium text-stone-100">
                                {isSending ? 'Studio is generating…' : isGenerating ? 'Rendering…' : 'Your team is working on it…'}
                            </p>
                            {/* ISSUE-991: no stage telemetry reaches the phone, so no fake progress. */}
                            <p className="truncate text-xs text-stone-400">
                                {isSending ? inputPrompt : (storePrompt || 'Waiting for your computer')}
                            </p>
                        </div>
                    </div>
                    {isSending && (
                        <button type="button" onClick={handleCancel} disabled={!activeCommandId} className={cn(remoteUi.secondaryButton, 'mt-3 w-full')}>
                            Cancel request
                        </button>
                    )}
                </div>
            )}

            {feedError && <RelayFeedAlert message={feedError} onRetry={retryFeed} />}

            {generatedImages.length > 0 ? (
                <section className="space-y-2" aria-label="Recent images">
                    <div className="flex items-baseline justify-between">
                        <p className={remoteUi.label}>Recent</p>
                        <p className={remoteUi.muted}>{generatedImages.length} images · all in Outputs</p>
                    </div>
                    <div className="grid grid-cols-2 gap-2">
                        {generatedImages.slice(0, 4).map((img, i) => (
                            <div key={`${img.url}-${i}`} className="relative aspect-square overflow-hidden rounded-xl border border-white/[0.08] bg-white/[0.02]">
                                <img src={img.url} alt={img.prompt} className="h-full w-full object-cover" loading="lazy" />
                            </div>
                        ))}
                    </div>
                </section>
            ) : !isWorking && !feedError && (
                <p className={cn(remoteUi.muted, 'text-center py-4')}>
                    {isPaired
                        ? 'Images are made on your computer and land in Outputs.'
                        : 'Generating needs indii open on your computer.'}
                </p>
            )}
        </div>
    );
}
