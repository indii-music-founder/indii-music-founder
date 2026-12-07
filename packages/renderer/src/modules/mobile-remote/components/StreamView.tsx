/**
 * StreamView — The Music Library for Mobile Remote
 * Displays uploaded tracks and provides local streaming via TransportBar.
 */

import { useEffect, useState, useMemo } from 'react';
import type { HistoryItem } from '@/core/types/history';
import { StorageService } from '@/services/StorageService';
import TransportBar from '@/modules/mobile-remote/components/TransportBar';
import { motion } from 'motion/react';
import { Music, Play, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { remoteUi } from '@/modules/mobile-remote/remoteUi';
import { triggerHaptic } from '@/modules/mobile-remote/haptics';
import { logger } from '@/utils/logger';
import type { DesktopState } from '@/services/agent/RemoteRelayService';
import { judgeMobileRemoteIntent, type MobileRemoteIntentJudgment } from '@/config/typesafeJudgments';
import { JevRemoteHintBar } from '@/modules/mobile-remote/components/JevRemoteHintBar';

export default function StreamView({
    desktopState,
    onSendToStudio,
}: {
    desktopState?: DesktopState | null;
    onSendToStudio?: (prompt: string) => void;
}) {
    const [tracks, setTracks] = useState<HistoryItem[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [reloadToken, setReloadToken] = useState(0);
    const [activeTrackId, setActiveTrackId] = useState<string | null>(null);
    const [jevHint, setJevHint] = useState<MobileRemoteIntentJudgment | null>(null);

    useEffect(() => {
        let active = true;

        const fetchTracks = async () => {
            try {
                // Fetch user's history and filter for audio
                const items = await StorageService.loadHistory(100);
                if (active) {
                    const audioItems = items.filter(item => item.type === 'music');
                    setTracks(audioItems);
                    setLoadError(null);
                    setIsLoading(false);
                }
            } catch (err) {
                logger.error('[StreamView] Failed to load tracks:', err);
                if (active) {
                    setLoadError(err instanceof Error ? err.message : 'Unable to load Cloud Vault tracks.');
                    setIsLoading(false);
                }
            }
        };

        fetchTracks();
        return () => { active = false; };
    }, [reloadToken]);

    const activeTrack = useMemo(() => {
        return tracks.find(t => t.id === activeTrackId) || null;
    }, [tracks, activeTrackId]);
    const desktopTrack = tracks.find(track => track.id === desktopState?.activeTrackId);

    const focusedTrackTitle = activeTrack?.prompt || activeTrack?.subject || desktopState?.activeTrackTitle || '';

    useEffect(() => {
        if (!focusedTrackTitle) return;
        let cancelled = false;
        void judgeMobileRemoteIntent({
            tab: 'vault',
            text: focusedTrackTitle,
        }).then((judgment) => {
            if (!cancelled) setJevHint(judgment);
        });
        return () => { cancelled = true; };
    }, [focusedTrackTitle]);

    const handlePlayTrack = (track: HistoryItem) => {
        triggerHaptic(30);
        setActiveTrackId(track.id);
    };

    const handleNext = () => {
        if (!activeTrackId || tracks.length <= 1) return;
        const currentIndex = tracks.findIndex(t => t.id === activeTrackId);
        if (currentIndex === -1) return;
        const nextIndex = (currentIndex + 1) % tracks.length;
        setActiveTrackId(tracks[nextIndex].id);
    };

    const handlePrevious = () => {
        if (!activeTrackId || tracks.length <= 1) return;
        const currentIndex = tracks.findIndex(t => t.id === activeTrackId);
        if (currentIndex === -1) return;
        setActiveTrackId(tracks[(currentIndex - 1 + tracks.length) % tracks.length].id);
    };

    return (
        <div className="flex flex-col space-y-4">
            <div>
                <h2 className={remoteUi.title}>Vault</h2>
                <p className={cn(remoteUi.muted, 'mt-0.5')}>Your tracks, streamed to this phone.</p>
            </div>

            {desktopState?.activeTrackId && (
                <div className={cn(remoteUi.card, 'p-3 flex items-center gap-3')}>
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium text-stone-100">On your computer: {desktopState.activeTrackTitle || 'Current track'}</p>
                        <p className="text-xs text-stone-400">{desktopTrack ? 'Available for phone playback' : 'This track is not in Cloud Vault'}</p>
                    </div>
                    {desktopTrack && <button type="button" onClick={() => handlePlayTrack(desktopTrack)} className={cn(remoteUi.primaryButton, 'px-3 text-xs')}>Play here</button>}
                </div>
            )}

            <JevRemoteHintBar
                judgment={focusedTrackTitle ? jevHint : null}
                onAction={focusedTrackTitle && onSendToStudio ? () => {
                    void Promise.resolve(
                        onSendToStudio(`Help prepare release assets and distribution notes for track "${focusedTrackTitle}"`)
                    ).catch((err) => {
                        logger.error('[StreamView] Failed to send track to Studio:', err);
                        setLoadError(err instanceof Error ? err.message : 'Unable to send track to Studio.');
                    });
                } : undefined}
            />

            <div>
                {isLoading ? (
                    <div role="status" className="flex items-center justify-center gap-2 py-10 text-stone-400">
                        <Loader2 className="size-5 animate-spin" aria-hidden="true" />
                        <p className="text-sm">Loading your tracks…</p>
                    </div>
                ) : loadError ? (
                    <div role="alert" className="flex flex-col items-center justify-center h-full text-center space-y-4 py-12 px-4">
                        <p className="text-sm font-medium text-red-300">{loadError}</p>
                        <button
                            type="button"
                            onClick={() => {
                                setIsLoading(true);
                                setLoadError(null);
                                setReloadToken(t => t + 1);
                            }}
                            className={remoteUi.secondaryButton}
                        >
                            Retry
                        </button>
                    </div>
                ) : tracks.length === 0 ? (
                    <div className={cn(remoteUi.card, 'flex flex-col items-center justify-center py-10 px-6 text-center space-y-2')}>
                        <Music className="size-6 text-stone-500" aria-hidden="true" />
                        <p className="text-sm font-medium text-stone-200">No tracks in your vault yet</p>
                        <p className={remoteUi.muted}>Tracks you add to indii on your computer show up here.</p>
                    </div>
                ) : (
                    <div className="space-y-2">
                        {tracks.map((track) => {
                            const isPlaying = activeTrackId === track.id;
                            const title = track.prompt || track.subject || track.id;
                            return (
                                <motion.button
                                    key={track.id}
                                    whileTap={{ scale: 0.98 }}
                                    onClick={() => handlePlayTrack(track)}
                                    className={cn(
                                        "w-full flex items-center gap-3 p-3 rounded-xl border text-left transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#FFB800]/60",
                                        isPlaying
                                            ? "bg-[#FFB800]/[0.08] border-[#FFB800]/40"
                                            : "bg-[#1c1713] border-white/[0.08] hover:bg-[#241e18]"
                                    )}
                                >
                                    <div className={cn(
                                        "w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors",
                                        isPlaying ? "bg-[#FFB800] text-[#1A1205]" : "bg-white/[0.05] text-stone-300"
                                    )}>
                                        {isPlaying ? (
                                            <div className="flex gap-0.5 h-3">
                                                <div className="w-1 bg-[#1A1205] motion-safe:animate-pulse" />
                                                <div className="w-1 bg-[#1A1205] motion-safe:animate-pulse delay-75" />
                                                <div className="w-1 bg-[#1A1205] motion-safe:animate-pulse delay-150" />
                                            </div>
                                        ) : (
                                            <Play className="w-4 h-4 ml-0.5" />
                                        )}
                                    </div>
                                    <div className="min-w-0 flex-1">
                                        <h3 className={cn(
                                            "text-sm font-medium truncate",
                                            isPlaying ? "text-[#FFD27A]" : "text-stone-100"
                                        )}>
                                            {title}
                                        </h3>
                                        <p className="text-xs text-stone-500 mt-0.5">
                                            {new Date(track.timestamp).toLocaleDateString('en-US')}
                                        </p>
                                    </div>
                                </motion.button>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* Always mount TransportBar, pass track if active */}
            <TransportBar 
                track={activeTrack} 
                onNext={tracks.length > 1 ? handleNext : undefined} 
                onPrevious={tracks.length > 1 ? handlePrevious : undefined}
            />
        </div>
    );
}
