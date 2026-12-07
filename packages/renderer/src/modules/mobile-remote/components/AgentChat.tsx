/**
 * AgentChat — Phone-side chat using Firestore Cloud Relay.
 *
 * Features:
 *   • Full Sync — Messages persist across refreshes via Firestore.
 *   • Real-time — Streaming agent responses with zero lag.
 *   • Multi-Agent — Targeted routing to specialized departments.
 *   • Premium UX — Framer Motion animations and high-end aesthetics.
 *
 * Fully polished to guarantee >= 44x44px touch target grid for all interactive buttons.
 */

import { useState, useRef, useEffect, useCallback, useMemo, memo } from 'react';
import { 
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    Send, Bot, User, Loader2, Wifi, WifiOff, LogIn, 
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    ChevronDown, LayoutGrid, Users, User as UserIcon,
    Sparkles, Star
} from 'lucide-react';
import {
    DESKTOP_HEARTBEAT_STALE_MS,
    isFreshStudioState,
    remoteRelayService,
    type RemoteResponse,
    type DesktopState
} from '@/services/agent/RemoteRelayService';
import { AgentModePicker } from '@/components/AgentModePicker';
import { ConversationMode } from '@/core/store/slices/agent/agentUISlice';
import { auth } from '@/services/firebase';
import { onAuthStateChanged } from 'firebase/auth';
import { logger } from '@/utils/logger';
import { toMillisSafe } from '@/utils/timestamps';
import { cn } from '@/lib/utils';
import { motion, AnimatePresence } from 'motion/react';
import { useVoice } from '@/core/context/VoiceContext';
import { resolveEntryCommand } from '@/services/commands/EntryCommandRegistry';
import { resolveAgentVisualIdentity } from '@/services/agent/AgentVisualIdentity';
import { liveConversationService, type LiveConversationStartOptions } from '@/services/intelligence/LiveConversationService';
import VoiceTextViewingStage from '@/modules/mobile-remote/components/VoiceTextViewingStage';
import RelayFeedAlert from '@/modules/mobile-remote/components/RelayFeedAlert';
import { useRelayFeed } from '@/modules/mobile-remote/useRelayFeed';

interface ChatMessage {
    id: string;
    commandId?: string;
    role: 'user' | 'model';
    text: string;
    imageUrls?: string[];
    videoUrls?: string[];
    timestamp: number;
    agentId?: string;
    isStreaming?: boolean;
    boardroomMessageId?: string;
    rating?: number;
    /** Issue #330: cloud-relay responses declare their advisory runtime. */
    runtime?: string;
}

interface AgentChatProps {
    initialCommandId?: string | null;
    onClearInitialCommand?: () => void;
    onSendCommand: (command: { type: string; payload: unknown }) => void;
    isPaired: boolean;
    initialAttachment?: { url: string; mimeType: string; name: string } | null;
    onClearInitialAttachment?: () => void;
}

const MessageRating = memo(({
    sessionId,
    boardroomMessageId,
    currentRating
}: {
    sessionId?: string;
    boardroomMessageId?: string;
    currentRating?: number;
}) => {
    const [hoverRating, setHoverRating] = useState<number>(0);
    const [optimisticRating, setOptimisticRating] = useState<number | undefined>(currentRating);

    const handleRate = async (rating: number) => {
        if (!boardroomMessageId || !sessionId) return;
        setOptimisticRating(rating);
        try {
            const { sessionService } = await import('@/services/agent/SessionService');
            await sessionService.updateMessage(sessionId, boardroomMessageId, { rating });
        } catch (err) {
            logger.error('[AgentChat] Failed to save rating:', err);
            // Revert on failure
            setOptimisticRating(currentRating);
        }
    };

    if (!boardroomMessageId || !sessionId) return null;

    return (
        <div className="flex items-center gap-1 mt-3 pt-3 border-t border-white/5 opacity-60 hover:opacity-100 transition-opacity">
            <span className="text-[11px] text-stone-500 mr-2">Rate this reply</span>
            {[1, 2, 3, 4, 5].map((star) => (
                <button
                    key={star}
                    type="button"
                    onClick={() => handleRate(star)}
                    onMouseEnter={() => setHoverRating(star)}
                    onMouseLeave={() => setHoverRating(0)}
                    className="w-11 h-11 min-w-[44px] min-h-[44px] flex items-center justify-center focus:outline-none transition-transform hover:scale-110 active:scale-95 cursor-pointer"
                    aria-label={`Rate ${star} stars`}
                >
                    <Star
                        size={16}
                        className={`transition-colors ${(hoverRating || optimisticRating || 0) >= star ? 'text-yellow-400 fill-yellow-400' : 'text-gray-600 hover:text-gray-400'}`}
                    />
                </button>
            ))}
        </div>
    );
});
MessageRating.displayName = 'MessageRating';

// How long the phone waits for the studio before surfacing a clear,
// user-visible "couldn't reach your studio" message instead of a silent
// spinner death.
const RESPONSE_TIMEOUT_MS = 120_000;

export default function AgentChat({
    onSendCommand: _onSendCommand,
    isPaired,
    initialAttachment,
    onClearInitialAttachment,
    initialCommandId,
    onClearInitialCommand,
}: AgentChatProps) {
    const [input, setInput] = useState('');
    const [stagedAttachments, setStagedAttachments] = useState<Array<{ url: string; mimeType: string; name: string }>>([]);
    const stagedAttachmentsRef = useRef(stagedAttachments);
    stagedAttachmentsRef.current = stagedAttachments;
    const [attachmentError, setAttachmentError] = useState<string | null>(null);
    const [pendingUploads, setPendingUploads] = useState(0);
    const pendingUploadsRef = useRef(0);
    const [isWaiting, setIsWaiting] = useState(false);
    const [isAuthenticated, setIsAuthenticated] = useState(false);
    const { commands: rawCommands, responses: rawResponses, feedError, retryFeed } = useRelayFeed(isAuthenticated);
    const [desktopState, setDesktopState] = useState<DesktopState | null>(null);
    const isStudioOnline = isFreshStudioState(desktopState);

    useEffect(() => {
        if (initialAttachment) {
            setStagedAttachments(prev => {
                if (prev.some(a => a.url === initialAttachment.url)) return prev;
                return [...prev, initialAttachment];
            });
            onClearInitialAttachment?.();
        }
    }, [initialAttachment, onClearInitialAttachment]);
    
    // Mode and targeting state for mobile remote
    const [selectedMode, setSelectedMode] = useState<ConversationMode>('boardroom');
    const [selectedDept, setSelectedDept] = useState<string | null>(null);
    const [selectedAgent, setSelectedAgent] = useState<string | null>(null);
    const selectedAgentRef = useRef(selectedAgent);
    selectedAgentRef.current = selectedAgent;
    
    const [showAgentPicker, setShowAgentPicker] = useState(false);
    // Locally-generated system notices (e.g. "couldn't reach your studio").
    // These are NOT persisted to Firestore — they're transient UI feedback.
    const [systemNotices, setSystemNotices] = useState<ChatMessage[]>([]);
    const scrollRef = useRef<HTMLDivElement>(null);
    const messagesEndRef = useRef<HTMLDivElement>(null);
    const textareaRef = useRef<HTMLTextAreaElement | null>(null);

    // Free, on-device real-time dictation via the app-wide Web Speech context.
    const { isListening, toggleListening, transcript } = useVoice();
    // Text already in the box when dictation starts, so we append rather than overwrite.
    const dictationBaseRef = useRef('');
    const wasListeningRef = useRef(false);
    // Only show the mic if this browser actually supports speech recognition.
    const voiceSupported = useMemo(
        () => typeof window !== 'undefined' && ('SpeechRecognition' in window || 'webkitSpeechRecognition' in window),
        []
    );

    // Track the in-flight command's response listener + timeout so we can
    // tear them down on completion or unmount (no leaks, no stale closures).
    const isMountedRef = useRef(true);
    const responseUnsubRef = useRef<(() => void) | null>(null);
    const responseTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const stalePresenceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        isMountedRef.current = true;
        return () => {
            isMountedRef.current = false;
        };
    }, []);

    // Tear down any active response listener + timeout. Safe to call repeatedly.
    const teardownResponseWatch = useCallback(() => {
        if (responseUnsubRef.current) {
            responseUnsubRef.current();
            responseUnsubRef.current = null;
        }
        if (responseTimeoutRef.current) {
            clearTimeout(responseTimeoutRef.current);
            responseTimeoutRef.current = null;
        }
    }, []);

    const watchCommandResponse = useCallback((commandId: string) => {
        setIsWaiting(true);
        // Clear any previous in-flight watcher before starting a new one.
        teardownResponseWatch();

        // Listen for THIS command's response directly (no polling, no stale
        // closures). The global feed subscription still renders the message;
        // this listener only governs the spinner + timeout for this send.
        responseUnsubRef.current = remoteRelayService.onResponse(commandId, (response: RemoteResponse) => {
            // Ignore the interim "processing" streaming placeholder — wait
            // for a final (non-streaming) response before clearing the spinner.
            if (response.isStreaming) return;

            teardownResponseWatch();
            if (!isMountedRef.current) return;
            setIsWaiting(false);

            if (response.text) {
                void Promise.resolve(
                    liveConversationService.notifyAgentResponse(
                        response.agentId || selectedAgentRef.current || 'generalist',
                        response.text,
                        response.id || response.commandId
                    )
                ).catch((err) => {
                    logger.warn('[AgentChat] Live conversation response notification failed:', err);
                });
            }
        }, () => {
            // Firestore ended this listener: the reply can no longer arrive here, so stop
            // the spinner now instead of waiting out the timeout and misreporting it.
            // The command itself was accepted; Studio may still complete it.
            teardownResponseWatch();
            if (!isMountedRef.current) return;
            setIsWaiting(false);
            setSystemNotices(prev => [
                ...prev,
                {
                    id: `notice-${commandId}-listener`,
                    commandId,
                    role: 'model',
                    text: 'Lost the live connection to Studio replies. Your message was sent; check the desktop studio for the reply before resending.',
                    timestamp: Date.now(),
                },
            ]);
        });

        // Explicit, user-visible timeout instead of a silent spinner death.
        responseTimeoutRef.current = setTimeout(() => {
            teardownResponseWatch();
            if (!isMountedRef.current) return;
            setIsWaiting(false);
            void remoteRelayService.cancelCommand(commandId).then((cancelled) => {
                if (!isMountedRef.current) return;
                setSystemNotices(prev => [
                    ...prev,
                    {
                        id: `notice-${commandId}-timeout`,
                        commandId,
                        role: 'model',
                        text: cancelled
                            ? "Your studio did not claim this request, so it was cancelled. Reconnect the desktop studio before trying again."
                            : "Your studio started this request but did not return a final response. Check the desktop studio before retrying.",
                        timestamp: Date.now(),
                    },
                ]);
            }).catch(() => {
                if (!isMountedRef.current) return;
                setSystemNotices(prev => [
                    ...prev,
                    {
                        id: `notice-${commandId}-timeout`,
                        commandId,
                        role: 'model',
                        text: "Your studio did not return a final response. Check the desktop studio before retrying.",
                        timestamp: Date.now(),
                    },
                ]);
            });
        }, RESPONSE_TIMEOUT_MS);
    }, [teardownResponseWatch]);

    useEffect(() => {
        if (!initialCommandId) return;
        try {
            watchCommandResponse(initialCommandId);
        } catch {
            teardownResponseWatch();
            setIsWaiting(false);
            setSystemNotices(previous => [...previous, {
                id: `notice-${initialCommandId}-watch`, commandId: initialCommandId,
                role: 'model', text: 'Request sent. Reconnect or check Studio to confirm its result.', timestamp: Date.now(),
            }]);
        }
        onClearInitialCommand?.();
    }, [initialCommandId, onClearInitialCommand, watchCommandResponse, teardownResponseWatch]);

    // Clean up the listener/timeout when the component unmounts.
    useEffect(() => {
        return () => {
            teardownResponseWatch();
        };
    }, [teardownResponseWatch]);

    // On the rising edge of dictation, remember the text already typed so the
    // live transcript appends to it instead of overwriting it.
    useEffect(() => {
        if (isListening && !wasListeningRef.current) {
            dictationBaseRef.current = input ? input.trimEnd() + ' ' : '';
        }
        wasListeningRef.current = isListening;
    }, [isListening, input]);

    // Stream the live transcript into the input box while dictating.
    useEffect(() => {
        if (isListening) {
            setInput(dictationBaseRef.current + transcript);
        }
    }, [transcript, isListening]);

    // Watch auth state
    useEffect(() => {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const unsubscribe = onAuthStateChanged(auth, (user: any) => {
            setIsAuthenticated(!!user);
        });
        return unsubscribe;
    }, []);

    // Subscribe to ALL commands and responses for full sync
    useEffect(() => {
        if (!isAuthenticated) return;

        const unsubState = remoteRelayService.onDesktopState((state) => {
            if (stalePresenceTimeoutRef.current) {
                clearTimeout(stalePresenceTimeoutRef.current);
                stalePresenceTimeoutRef.current = null;
            }

            if (isFreshStudioState(state)) {
                setDesktopState(state);
                stalePresenceTimeoutRef.current = setTimeout(() => {
                    setDesktopState(null);
                    stalePresenceTimeoutRef.current = null;
                }, DESKTOP_HEARTBEAT_STALE_MS);
            } else {
                setDesktopState(null);
            }
        });

        return () => {
            unsubState();
            if (stalePresenceTimeoutRef.current) {
                clearTimeout(stalePresenceTimeoutRef.current);
                stalePresenceTimeoutRef.current = null;
            }
        };
    }, [isAuthenticated]);

    // Merge and sort messages
    const messages = useMemo(() => {
        const all: ChatMessage[] = [];
        
        rawCommands.forEach(cmd => {
            const ts = toMillisSafe(cmd.timestamp);

            const userImageUrls = cmd.attachments
                ?.filter(a => a.url && (a.mimeType?.startsWith('image/') || a.url.match(/\.(jpg|jpeg|png|webp|gif)/i)))
                .map(a => a.url as string);

            all.push({
                id: cmd.id || `cmd-${ts}`,
                commandId: cmd.id,
                role: 'user',
                text: cmd.text,
                ...(userImageUrls && userImageUrls.length > 0 ? { imageUrls: userImageUrls } : {}),
                timestamp: ts,
            });
        });

        rawResponses.forEach(res => {
            const ts = toMillisSafe(res.timestamp);

            all.push({
                id: res.id || `res-${ts}`,
                commandId: res.commandId,
                role: 'model',
                text: res.text,
                imageUrls: res.imageUrls,
                videoUrls: res.videoUrls,
                timestamp: ts,
                agentId: res.agentId,
                isStreaming: res.isStreaming,
                boardroomMessageId: res.boardroomMessageId,
                rating: res.rating,
                runtime: res.runtime,
            });
        });

        // Fold in any transient, locally-generated system notices.
        all.push(...systemNotices);

        // Sort by timestamp and ensure model responses for a command appear after the command
        return all.sort((a, b) => {
            if (a.timestamp !== b.timestamp) return a.timestamp - b.timestamp;
            return a.role === 'user' ? -1 : 1;
        });
    }, [rawCommands, rawResponses, systemNotices]);

    // Auto-scroll to bottom
    useEffect(() => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [messages.length, messages[messages.length - 1]?.text]);

    const handleSend = useCallback(async () => {
        const hasContent = input.trim() || stagedAttachments.length > 0;
        if (!hasContent || isWaiting || pendingUploadsRef.current > 0 || !isAuthenticated || !isPaired) return;
        if (isListening) toggleListening(); // stop dictation before sending
        const userText = input.trim();
        const currentAttachments = [...stagedAttachments];
        setAttachmentError(null);
        setInput('');
        setStagedAttachments([]);
        setIsWaiting(true);
        if (textareaRef.current && typeof window !== 'undefined' && window.innerWidth < 768) {
            textareaRef.current.blur();
        }

        try {
            let targetAgentId: string | undefined = undefined;
            if (selectedMode === 'department' && selectedDept) {
                targetAgentId = selectedDept;
            } else if (selectedMode === 'direct' && selectedAgent) {
                targetAgentId = selectedAgent;
            }

            const entryCommand = userText ? resolveEntryCommand(userText) : null;
            const commandMetadata = {
                // The desktop must route by what THIS surface selected
                // (Boardroom / Department / Direct), not by whatever mode
                // the desktop Studio last had open.
                conversationMode: selectedMode,
                ...(entryCommand ? { entryCommandId: entryCommand.id, source: 'mobile-remote' } : {}),
                ...(currentAttachments.length > 0 ? { attachments: currentAttachments } : {}),
            };
            const commandId = currentAttachments.length > 0
                ? await remoteRelayService.sendCommand(
                    userText || 'Analyze attached media',
                    targetAgentId,
                    commandMetadata,
                    'studio',
                    currentAttachments
                )
                : await remoteRelayService.sendCommand(
                    userText || 'Analyze attached media',
                    targetAgentId,
                    commandMetadata,
                    'studio'
                );
            if (!commandId) throw new Error('Failed to send command');

            logger.info(`[AgentChat] 📱 Sent command ${commandId}`);

            watchCommandResponse(commandId);

        } catch (error: unknown) {
            logger.error('[AgentChat] Failed to send command:', error);
            teardownResponseWatch();
            if (!isMountedRef.current) return;
            setIsWaiting(false);
            setInput(userText); // Restore input on failure
            setStagedAttachments(currentAttachments); // Restore attachments on failure
            setAttachmentError('Message could not be sent to Studio. Check your connection and try again.');
        }
    }, [input, stagedAttachments, isWaiting, isAuthenticated, isPaired, selectedAgent, selectedMode, selectedDept, teardownResponseWatch, watchCommandResponse, isListening, toggleListening]);

    const handleAddAttachmentFile = async (file: File) => {
        setAttachmentError(null);
        pendingUploadsRef.current += 1;
        setPendingUploads(pendingUploadsRef.current);
        try {
            const { auth: firebaseAuth } = await import('@/services/firebase');
            const userId = firebaseAuth.currentUser?.uid;
            if (!userId) throw new Error('User not authenticated');

            const { StorageService } = await import('@/services/StorageService');
            const extension = file.name.split('.').pop()?.toLowerCase();
            const filename = `chat_attachment_${crypto.randomUUID()}.${extension && /^[a-z0-9]{1,10}$/.test(extension) ? extension : 'jpg'}`;
            const path = `users/${userId}/assets/boardroom_attachments/${filename}`;
            const downloadUrl = await StorageService.uploadFile(file, path);

            if (!isMountedRef.current) return;
            setStagedAttachments(prev => [
                ...prev,
                {
                    url: downloadUrl,
                    mimeType: file.type || 'image/jpeg',
                    name: file.name || filename,
                }
            ]);
        } catch (err) {
            logger.error('[AgentChat] Failed to upload chat attachment:', err);
            if (isMountedRef.current) {
                setAttachmentError('Attachment could not be uploaded. Please try adding it again.');
            }
        } finally {
            pendingUploadsRef.current = Math.max(0, pendingUploadsRef.current - 1);
            if (isMountedRef.current) {
                setPendingUploads(pendingUploadsRef.current);
            }
        }
    };

    const liveStartOptions = useMemo<LiveConversationStartOptions>(() => ({
        source: 'mobile-remote',
        targetAgentId: selectedAgent || selectedDept || undefined,
        onLiveTranscript: (text: string) => {
            setInput(text);
        },
        onCommitTurn: async (text: string) => {
            const clean = text.trim();
            if (!clean || !isAuthenticated || !isPaired) return;
            if (pendingUploadsRef.current > 0) {
                setInput(clean);
                setAttachmentError('Wait for the attachment to finish uploading, then send your message.');
                return;
            }
            const currentAttachments = [...stagedAttachmentsRef.current];
            setAttachmentError(null);
            setInput('');
            setIsWaiting(true);

            let targetAgentId: string | undefined = undefined;
            if (selectedMode === 'department' && selectedDept) {
                targetAgentId = selectedDept;
            } else if (selectedMode === 'direct' && selectedAgent) {
                targetAgentId = selectedAgent;
            }

            const commandMetadata = {
                conversationMode: selectedMode,
                source: 'mobile-remote',
                ...(currentAttachments.length ? { attachments: currentAttachments } : {}),
            };

            try {
                const commandId = await remoteRelayService.sendCommand(
                    clean,
                    targetAgentId,
                    commandMetadata,
                    'studio',
                    currentAttachments.length ? currentAttachments : undefined
                );
                if (!isMountedRef.current) return;
                if (commandId) {
                    setStagedAttachments(previous => previous.filter(item => !currentAttachments.some(sent => sent.url === item.url)));
                    watchCommandResponse(commandId);
                } else {
                    setInput(clean);
                    setIsWaiting(false);
                    setAttachmentError('Message could not be sent to Studio. Check your connection and try again.');
                }
            } catch (err) {
                logger.error('[AgentChat] Live turn relay failed:', err);
                if (!isMountedRef.current) return;
                setInput(clean);
                setIsWaiting(false);
                setAttachmentError('Message could not be sent to Studio. Check your connection and try again.');
            }
        },
    }), [isAuthenticated, isPaired, selectedAgent, selectedDept, selectedMode, watchCommandResponse]);

    if (!isAuthenticated) {
        return (
            <div className="flex flex-col h-[60vh] items-center justify-center text-center p-8">
                <div className="size-14 rounded-2xl bg-white/[0.05] flex items-center justify-center mb-5 border border-white/10">
                    <LogIn className="size-6 text-stone-300" aria-hidden="true" />
                </div>
                <h3 className="text-base font-semibold text-stone-50 mb-2">Sign in to chat with your team</h3>
                <p className="text-sm text-[#a1a1a6] font-sans leading-relaxed max-w-[280px]">
                    Pair this phone with indii on your computer to talk to your agents from here.
                </p>
            </div>
        );
    }

    return (
        <div className="flex flex-col h-full relative">
            {/* Connection status */}
            <p role="status" className="mb-3 flex items-center gap-2 text-xs text-stone-400">
                <span aria-hidden="true" className={cn('size-2 rounded-full', isStudioOnline ? 'bg-[#00C853]' : isPaired ? 'bg-amber-400' : 'bg-stone-500')} />
                {isStudioOnline
                    ? 'Studio connected'
                    : isPaired
                        ? 'Studio on standby. Sending a message wakes it.'
                        : 'Studio is offline. Open indii on your computer to chat.'}
            </p>

            {/* Messages Area */}
            <div
                ref={scrollRef}
                onTouchStart={() => {
                    if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) {
                        document.activeElement.blur();
                    }
                }}
                className="flex-1 overflow-y-auto space-y-6 pr-1 custom-scrollbar pb-4"
            >
                {messages.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-16 text-center">
                        <Sparkles className="size-8 text-stone-500 mb-3" aria-hidden="true" />
                        <p className="text-[15px] font-semibold text-stone-100">Start a conversation</p>
                        <p className="text-sm text-stone-400 mt-1.5 max-w-[260px]">Ask your team about a release, artwork, a show or your numbers.</p>
                    </div>
                ) : (
                    messages.map((msg) => {
                        const isUser = msg.role === 'user';
                        const showAgentHeader = !isUser && msg.agentId && msg.agentId !== 'generalist';
                        const agentIdentity = msg.agentId ? resolveAgentVisualIdentity(msg.agentId) : null;
                        
                        return (
                            <motion.div 
                                key={msg.id}
                                initial={{ opacity: 0, y: 10, scale: 0.95 }}
                                animate={{ opacity: 1, y: 0, scale: 1 }}
                                transition={{ duration: 0.4, ease: [0.23, 1, 0.32, 1] }}
                                className={cn(
                                    "flex flex-col gap-1.5",
                                    isUser ? "items-end" : "items-start"
                                )}
                            >
                                {showAgentHeader && agentIdentity && (
                                    <span
                                        className="text-xs font-semibold ml-2 mb-0.5"
                                        style={{ color: agentIdentity.cssProperties['--agent-accent'] }}
                                    >
                                        {agentIdentity.displayName}
                                    </span>
                                )}
                                {showAgentHeader && msg.runtime === 'cloud-advisory' && (
                                    <span className="text-[11px] ml-2 mb-0.5 text-stone-500">
                                        Cloud advisory — Studio runtime unavailable
                                    </span>
                                )}
                                
                                <div className={cn(
                                    "max-w-[85%] px-4 py-3.5 rounded-[22px] text-sm leading-[1.6] shadow-lg font-sans",
                                    isUser 
                                        ? "bg-[#2b241d] border border-white/10 text-stone-100 rounded-tr-none"
                                        : "bg-[#1c1713] border border-white/[0.08] text-stone-100 rounded-tl-none"
                                )}>
                                    {msg.text}
                                    {msg.imageUrls && msg.imageUrls.length > 0 && (
                                        <div className={cn(
                                            "mt-3 grid gap-2",
                                            msg.imageUrls.length > 1 ? "grid-cols-2" : "grid-cols-1"
                                        )}>
                                            {msg.imageUrls.map((url, imageIdx) => (
                                                <a
                                                    key={`${msg.id}-image-${imageIdx}`}
                                                    href={url}
                                                    target="_blank"
                                                    rel="noreferrer"
                                                    className="block overflow-hidden rounded-2xl border border-white/10 bg-black/30"
                                                >
                                                    <img
                                                        src={url}
                                                        alt={`Generated result ${imageIdx + 1}`}
                                                        className="aspect-square w-full object-cover"
                                                        loading="lazy"
                                                    />
                                                </a>
                                            ))}
                                        </div>
                                    )}
                                    {msg.videoUrls?.map((url, videoIdx) => (
                                        <video
                                            key={`${msg.id}-video-${videoIdx}`}
                                            src={url}
                                            controls
                                            playsInline
                                            preload="metadata"
                                            className="mt-3 w-full rounded-2xl border border-white/10 bg-black"
                                        />
                                    ))}
                                    {msg.isStreaming && (
                                        <span className="inline-block w-2 h-3.5 bg-[#FFB800] motion-safe:animate-pulse ml-1 align-middle rounded-xs" />
                                    )}
                                    {/* Agent Grading / Feedback */}
                                    {!isUser && !msg.isStreaming && msg.boardroomMessageId && desktopState?.activeSessionId && (
                                        <MessageRating
                                            sessionId={desktopState.activeSessionId}
                                            boardroomMessageId={msg.boardroomMessageId}
                                            currentRating={msg.rating}
                                        />
                                    )}
                                </div>
                                
                                <span className="text-[11px] text-stone-500 mx-2 tabular-nums">
                                    {new Date(msg.timestamp).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })}
                                </span>
                            </motion.div>
                        );
                    })
                )}
                <div ref={messagesEndRef} />

                {/* Processing Indicator */}
                <AnimatePresence>
                    {isWaiting && !messages[messages.length - 1]?.isStreaming && (
                        <motion.div 
                            initial={{ opacity: 0, y: 10 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, y: 10 }}
                            className="flex items-center gap-3 px-4 py-3.5 rounded-[20px] bg-white/[0.04] border border-white/10 w-fit"
                        >
                            <Loader2 className="size-4 text-stone-400 animate-spin" aria-hidden="true" />
                            <span className="text-xs text-stone-400">Thinking…</span>
                        </motion.div>
                    )}
                </AnimatePresence>
            </div>

            {/* Agent Mode Picker Popover */}
            <AnimatePresence>
                {showAgentPicker && (
                    <motion.div 
                        initial={{ opacity: 0, y: 20, scale: 0.95 }}
                        animate={{ opacity: 1, y: 0, scale: 1 }}
                        exit={{ opacity: 0, y: 20, scale: 0.95 }}
                        className="absolute bottom-24 left-0 right-0 z-50 overflow-hidden rounded-[32px] bg-[#1a1512]/95 backdrop-blur-2xl border border-white/10 shadow-[0_32px_64px_-16px_rgba(0,0,0,0.6)]"
                    >
                        <div className="p-2">
                            <AgentModePicker 
                                className="border-none bg-transparent"
                                allowAutomaticRouting={false}
                                mode={selectedMode}
                                onModeChange={setSelectedMode}
                                departmentId={selectedDept}
                                onDepartmentChange={setSelectedDept}
                                agentId={selectedAgent}
                                onAgentChange={setSelectedAgent}
                            />
                        </div>
                        <button 
                            onClick={() => setShowAgentPicker(false)}
                            className="w-full py-3 bg-white/[0.04] text-stone-100 text-sm font-medium border-t border-white/[0.06] hover:bg-white/[0.08] transition-colors cursor-pointer"
                            style={{ minHeight: '44px' }}
                        >
                            Done
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Input Bar & Live Viewing Stage */}
            <div className="mt-auto pt-3 relative z-40 bg-transparent">
                {feedError && <RelayFeedAlert message={feedError} onRetry={retryFeed} />}
                {attachmentError && <p role="alert" className="mb-2 text-sm text-amber-300">{attachmentError}</p>}
                {pendingUploads > 0 && <p role="status" className="mb-2 text-sm text-stone-300">Uploading attachment…</p>}
                <VoiceTextViewingStage
                    value={input}
                    onChange={setInput}
                    onSubmit={handleSend}
                    placeholder={
                        isListening ? "Listening… speak now" :
                        selectedMode === 'boardroom' ? "Broadcast to Boardroom…" :
                        selectedMode === 'department' ? `Message ${selectedDept || 'Dept'}…` :
                        `Direct message ${selectedAgent || 'Agent'}…`
                    }
                    isWaiting={isWaiting}
                    isUploading={pendingUploads > 0}
                    isPaired={isPaired}
                    isListening={isListening}
                    onToggleListening={toggleListening}
                    voiceSupported={voiceSupported}
                    targetLabel={
                        selectedMode === 'boardroom' ? 'Boardroom' :
                        selectedMode === 'department' ? (selectedDept || 'Department') :
                        (selectedAgent || 'Agent')
                    }
                    onTargetClick={() => setShowAgentPicker(!showAgentPicker)}
                    targetIcon={
                        selectedMode === 'boardroom' ? <LayoutGrid className="size-5 text-stone-200" /> :
                        selectedMode === 'department' ? <Users className="size-5 text-stone-200" /> :
                        <UserIcon className="size-5 text-stone-200" />
                    }
                    submitLabel="Send"
                    attachments={stagedAttachments}
                    onRemoveAttachment={(idx) => setStagedAttachments(prev => prev.filter((_, i) => i !== idx))}
                    onAddAttachmentFile={handleAddAttachmentFile}
                    startOptions={liveStartOptions}
                />
            </div>
        </div>
    );
}
