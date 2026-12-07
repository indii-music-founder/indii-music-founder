/**
 * TransportBar — Audio transport controls for Secure Cloud Streaming.
 * Connects directly to an HTML5 Audio element for standalone mobile playback.
 */

import { useRef, useEffect, useState } from 'react';
import type { HistoryItem } from '@/core/types/history';
import {
    Play, Pause, SkipForward, Volume2, VolumeX,
    Square, Music2, Headphones, Activity
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
 
import { cn } from '@/lib/utils';
import { logger } from '@/utils/logger';

interface TransportBarProps {
    track: HistoryItem | null;
    onNext?: () => void;
    onPrevious?: () => void;
}

function formatTime(seconds: number): string {
    if (!seconds || !isFinite(seconds)) return '0:00';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
}

export default function TransportBar({ track, onNext, onPrevious }: TransportBarProps) {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const playbackRequestRef = useRef(0);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [isMuted, setIsMuted] = useState(false);
    const [playbackError, setPlaybackError] = useState<string | null>(null);

    useEffect(() => {
        const audio = audioRef.current;
        return () => {
            playbackRequestRef.current += 1;
            if (audio) {
                audio.pause();
            }
        };
    }, []);

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const updatePosition = () => {
            if (!('mediaSession' in navigator) || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
            try {
                navigator.mediaSession.setPositionState({
                    duration: audio.duration,
                    position: Math.min(audio.currentTime, audio.duration),
                    playbackRate: audio.playbackRate,
                });
            } catch { /* Position state is optional on some browsers. */ }
        };
        const handleTimeUpdate = () => { setCurrentTime(audio.currentTime); updatePosition(); };
        const handleDurationChange = () => { setDuration(audio.duration); updatePosition(); };
        const handleEnded = () => {
            playbackRequestRef.current += 1;
            setIsPlaying(false);
            if (onNext) onNext();
        };
        const handleError = () => {
            playbackRequestRef.current += 1;
            setIsPlaying(false);
            setPlaybackError('Unable to stream this track right now.');
        };

        audio.addEventListener('timeupdate', handleTimeUpdate);
        audio.addEventListener('durationchange', handleDurationChange);
        audio.addEventListener('ended', handleEnded);
        audio.addEventListener('error', handleError);

        return () => {
            audio.removeEventListener('timeupdate', handleTimeUpdate);
            audio.removeEventListener('durationchange', handleDurationChange);
            audio.removeEventListener('ended', handleEnded);
            audio.removeEventListener('error', handleError);
        };
    }, [onNext]);

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        const requestId = ++playbackRequestRef.current;

        if (track?.url) {
            audio.src = track.url;
            audio.load();
            void (async () => {
                setPlaybackError(null);
                try {
                    await audio.play();
                    if (playbackRequestRef.current === requestId) setIsPlaying(true);
                } catch (err) {
                    if (playbackRequestRef.current === requestId) {
                        logger.error('[TransportBar] Playback failed:', err);
                        setIsPlaying(false);
                        setPlaybackError('Unable to stream this track right now.');
                    }
                }
            })();
        } else if (!track) {
            audio.pause();
            audio.src = '';
            // eslint-disable-next-line react-hooks/set-state-in-effect
            setIsPlaying(false);
            setPlaybackError(null);
            setCurrentTime(0);
            setDuration(0);
        }

        return () => {
            if (playbackRequestRef.current === requestId) playbackRequestRef.current += 1;
        };
    }, [track]);

    useEffect(() => {
        if (!track?.url || !('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
        const session = navigator.mediaSession;
        const audio = audioRef.current;
        if (!audio) return;
        const artwork = track.thumbnailUrl && /^https:\/\//.test(track.thumbnailUrl)
            ? [{ src: track.thumbnailUrl }]
            : [{ src: '/icon-remote-512.png', sizes: '512x512', type: 'image/png' }];
        session.metadata = new MediaMetadata({
            title: track.prompt || track.subject || 'Master Preview',
            artist: 'indii Vault',
            album: 'Cloud Vault',
            artwork,
        });
        const handlers: Array<[MediaSessionAction, MediaSessionActionHandler]> = [
            ['play', () => {
                const requestId = ++playbackRequestRef.current;
                void audio.play().then(() => {
                    if (playbackRequestRef.current === requestId) setIsPlaying(true);
                }).catch(error => logger.warn('[TransportBar] Lock-screen play failed:', error));
            }],
            ['pause', () => { playbackRequestRef.current += 1; audio.pause(); setIsPlaying(false); }],
            ['seekto', details => {
                if (!Number.isFinite(details.seekTime) || !Number.isFinite(audio.duration)) return;
                const position = Math.max(0, Math.min(details.seekTime!, audio.duration));
                if (details.fastSeek && typeof audio.fastSeek === 'function') audio.fastSeek(position);
                else audio.currentTime = position;
            }],
        ];
        if (onNext) handlers.push(['nexttrack', onNext]);
        if (onPrevious) handlers.push(['previoustrack', onPrevious]);
        for (const [action, handler] of handlers) {
            try { session.setActionHandler(action, handler); } catch { /* Unsupported OS control. */ }
        }
        return () => {
            for (const [action] of handlers) {
                try { session.setActionHandler(action, null); } catch { /* Unsupported OS control. */ }
            }
            session.metadata = null;
            session.playbackState = 'none';
        };
    }, [track, onNext, onPrevious]);

    useEffect(() => {
        if ('mediaSession' in navigator && track) {
            navigator.mediaSession.playbackState = isPlaying ? 'playing' : 'paused';
        }
    }, [isPlaying, track]);

    const togglePlay = () => {
        if (!audioRef.current || !track) return;
        if (isPlaying) {
            playbackRequestRef.current += 1;
            audioRef.current.pause();
            setIsPlaying(false);
        } else {
            const requestId = ++playbackRequestRef.current;
            const audio = audioRef.current;
            setPlaybackError(null);
            void (async () => {
                try {
                    await audio.play();
                    if (playbackRequestRef.current === requestId) setIsPlaying(true);
                } catch (err) {
                    if (playbackRequestRef.current === requestId) {
                        logger.error('[TransportBar] Toggle play failed:', err);
                        setIsPlaying(false);
                        setPlaybackError('Unable to stream this track right now.');
                    }
                }
            })();
        }
    };

    const toggleMute = () => {
        if (!audioRef.current) return;
        audioRef.current.muted = !isMuted;
        setIsMuted(!isMuted);
    };

    const handleStop = () => {
        if (!audioRef.current) return;
        playbackRequestRef.current += 1;
        audioRef.current.pause();
        audioRef.current.currentTime = 0;
        setIsPlaying(false);
        setPlaybackError(null);
    };

    const progress = duration > 0 ? (currentTime / duration) * 100 : 0;
    const trackTitle = track?.prompt || track?.subject || track?.type || null;

    return (
        <motion.div 
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            className={cn(track ? 'relative overflow-hidden rounded-2xl border border-white/[0.08] bg-[#1c1713] p-5' : 'hidden')}
        >
            <audio ref={audioRef} style={{ display: 'none' }} playsInline crossOrigin="anonymous" />

            <AnimatePresence mode="wait">
                {!track ? (
                    <motion.div 
                        key="empty"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="flex flex-col items-center justify-center py-6 text-center"
                    >
                        <div className="w-16 h-16 rounded-full bg-white/[0.03] border border-white/5 flex items-center justify-center mb-4">
                            <Headphones className="w-8 h-8 text-white/20" />
                        </div>
                        <h4 className="text-sm font-medium text-stone-300 mb-1">Nothing playing</h4>
                        <p className="text-xs text-white/50">Select a track to stream from Cloud</p>
                    </motion.div>
                ) : (
                    <motion.div 
                        key="active"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        className="space-y-6"
                    >
                        {/* Track Info */}
                        <div className="flex items-start justify-between gap-4">
                            <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-2 mb-1">
                                    <Activity className="w-3 h-3 text-[#FFB800]" aria-hidden="true" />
                                    <span className="text-xs font-medium text-[#FFB800]">Playing on this phone</span>
                                </div>
                                <h4 className="text-base font-semibold text-stone-50 truncate">
                                    {trackTitle || 'Master Preview'}
                                </h4>
                                <p className="text-xs text-stone-400 mt-0.5">From your vault</p>
                            </div>
                            <div className="w-12 h-12 rounded-xl bg-white/[0.05] flex items-center justify-center">
                                <Music2 className="w-6 h-6 text-stone-300" aria-hidden="true" />
                            </div>
                        </div>

                        {/* Progress Bar */}
                        <div className="space-y-2">
                            <div className="relative h-2 rounded-full bg-white/5 overflow-hidden">
                                <motion.div 
                                    initial={{ width: 0 }}
                                    animate={{ width: `${progress}%` }}
                                    transition={{ duration: 0.3, ease: "linear" }}
                                    className="absolute inset-0 bg-[#FFB800]"
                                />
                            </div>
                            <div className="flex justify-between items-center px-1">
                                <span className="text-[11px] tabular-nums text-stone-500">{formatTime(currentTime)}</span>
                                <span className="text-[11px] tabular-nums text-stone-500">{formatTime(duration)}</span>
                            </div>
                        </div>

                        {playbackError && (
                            <p role="alert" className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                                {playbackError}
                            </p>
                        )}

                        {/* Transport Controls */}
                        <div className="flex items-center justify-between gap-4 pt-2">
                            <motion.button
                                whileTap={{ scale: 0.9 }}
                                onClick={toggleMute}
                                aria-label={isMuted ? 'Unmute' : 'Mute'}
                                className="w-12 h-12 rounded-2xl flex items-center justify-center bg-white/[0.03] border border-white/5 text-[#8e8e93] hover:text-white transition-all cursor-pointer"
                            >
                                {isMuted ? <VolumeX className="w-5 h-5 text-red-400" /> : <Volume2 className="w-5 h-5" />}
                            </motion.button>

                            <div className="flex items-center gap-6">
                                <motion.button
                                    whileTap={{ scale: 0.9 }}
                                    onClick={handleStop}
                                    aria-label="Stop"
                                    className="w-12 h-12 rounded-2xl flex items-center justify-center bg-white/[0.03] border border-white/5 text-white/60 hover:text-white transition-all cursor-pointer"
                                >
                                    <Square className="w-5 h-5" />
                                </motion.button>

                                <motion.button
                                    whileTap={{ scale: 0.92 }}
                                    onClick={togglePlay}
                                    aria-label={isPlaying ? 'Pause' : 'Play'}
                                    className="size-16 rounded-full bg-[#FFB800] flex items-center justify-center text-[#1A1205] hover:brightness-105 active:scale-[0.96] transition-all cursor-pointer"
                                >
                                    {isPlaying ? <Pause className="w-8 h-8" /> : <Play className="w-8 h-8 ml-1" />}
                                </motion.button>

                                <motion.button
                                    whileTap={{ scale: 0.9 }}
                                    onClick={onNext}
                                    disabled={!onNext}
                                    aria-label="Next Track"
                                    className={cn(
                                        "w-12 h-12 rounded-2xl flex items-center justify-center bg-white/[0.03] border border-white/5 transition-all",
                                        onNext ? "text-white/60 hover:text-white cursor-pointer" : "text-white/20 cursor-not-allowed"
                                    )}
                                >
                                    <SkipForward className="w-5 h-5" />
                                </motion.button>
                            </div>

                            <div className="w-12 h-12" /> {/* Layout Spacer */}
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Ambient Background Blur */}
        </motion.div>
    );
}
