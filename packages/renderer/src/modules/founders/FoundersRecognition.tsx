import React, { useEffect, useState } from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { ArrowLeft, Award, Share2 } from 'lucide-react';
import { ShareSheet } from '@/components/share/ShareSheet';
import { SIGNATURE_BUTTON_BASE, SIGNATURE_BUTTON_TONES } from '@shared/share/signatureButton';
import type { PublicFounderRecord } from '@shared/founders/publicFounderRecord';
import { fetchFounderRecord, fetchPublicFounders, PUBLIC_FOUNDERS_URL } from '@/services/founders/FoundersService';
import { logger } from '@/utils/logger';

const GOLD_TONE = SIGNATURE_BUTTON_TONES.gold;

type LoadState = 'loading' | 'ready' | 'error';

export default function FoundersRecognition() {
    const { setModule, user } = useStore(
        useShallow(state => ({
            setModule: state.setModule,
            user: state.user,
        }))
    );
    const [founders, setFounders] = useState<PublicFounderRecord[]>([]);
    const [loadState, setLoadState] = useState<LoadState>('loading');
    const [ownSeat, setOwnSeat] = useState<number | null>(null);

    useEffect(() => {
        let cancelled = false;
        fetchPublicFounders()
            .then((records) => {
                if (cancelled) return;
                setFounders(records);
                setLoadState('ready');
            })
            .catch((error: unknown) => {
                logger.error('[FoundersRecognition] Could not load the founder record:', error);
                if (!cancelled) setLoadState('error');
            });
        return () => { cancelled = true; };
    }, []);

    // The public record carries no account id: the viewer's own seat comes from
    // founders/{uid}, which only that founder (and admins) can read.
    useEffect(() => {
        if (!user?.uid) return;
        let cancelled = false;
        fetchFounderRecord(user.uid)
            .then((record) => { if (!cancelled) setOwnSeat(record?.seat ?? null); })
            .catch(() => { /* not a founder, or offline: no share button */ });
        return () => { cancelled = true; };
    }, [user?.uid]);

    const handleShareSeat = (founder: PublicFounderRecord) => {
        void ShareSheet.call({
            title: 'Founder Seat Card',
            template: {
                kind: 'founder',
                name: founder.name,
                seat: founder.seat,
                joinedAt: founder.joinedAt,
                verificationHash: founder.verificationHash,
            },
            options: {
                brandColors: ['#FFB800', '#E65100'],
            },
        });
    };

    return (
        <div className="flex flex-col items-center justify-center min-h-full p-6 md:p-8 overflow-y-auto relative bg-background text-foreground">
            <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_var(--tw-gradient-stops))] from-amber-500/5 via-background to-background pointer-events-none" />

            <button
                onClick={() => setModule('dashboard')}
                className="fixed top-6 left-6 z-20 flex items-center gap-2 text-sm text-gray-500 hover:text-gray-200 transition-colors group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70 focus-visible:ring-offset-2 focus-visible:ring-offset-black rounded-lg px-1"
            >
                <ArrowLeft size={14} className="group-hover:-translate-x-0.5 transition-transform" />
                Return to Studio
            </button>

            <div className="z-10 max-w-3xl w-full text-center mt-12">
                <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-mono tracking-widest uppercase mb-8">
                    <Award size={14} /> Founder Recognition
                </div>

                <h1 className="text-xl font-black tracking-tighter text-white mb-4">
                    Meet the <span className="text-amber-400">Founders</span>.
                </h1>

                <p className="text-gray-400 text-base md:text-lg max-w-2xl mx-auto leading-relaxed mb-12">
                    These early believers backed indii's mission to build an artist-controlled operating system for the business behind the music.
                    Their commitment enabled this platform to exist.
                </p>

                {loadState === 'loading' && (
                    <p className="text-sm text-gray-500" role="status">Loading the founder record…</p>
                )}
                {loadState === 'error' && (
                    <div className="bg-white/[0.02] border border-white/10 rounded-xl p-8 text-center" role="alert">
                        <p className="text-gray-300">The founder record could not be loaded.</p>
                        <p className="text-xs text-gray-500 mt-2">It is also published at <a className="text-amber-400 hover:underline" href={PUBLIC_FOUNDERS_URL} target="_blank" rel="noopener noreferrer">indii.music/founders</a>.</p>
                    </div>
                )}
                {loadState === 'ready' && founders.length === 0 && (
                    <div className="bg-white/[0.02] border border-white/10 rounded-xl p-12 text-center">
                        <p className="text-gray-400">Founder recognition records will appear here as early supporters join the mission.</p>
                        <p className="text-xs text-gray-600 mt-4">
                            Secure Founder Access for $2,500 and receive lifetime platform access + permanent recognition.
                        </p>
                    </div>
                )}
                {loadState === 'ready' && founders.length > 0 && (
                    <>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {founders.map((founder) => {
                            const isOwnSeat = ownSeat !== null && founder.seat === ownSeat;
                            return (
                                <div
                                    key={founder.verificationHash}
                                    className="bg-white/[0.02] border border-white/10 rounded-lg p-4 text-left hover:border-amber-500/30 transition-all"
                                >
                                    <div className="flex items-start justify-between mb-2">
                                        <div>
                                            <p className="font-bold text-white text-sm">{founder.name}</p>
                                            <p className="text-xs text-gray-500 font-mono">Seat #{founder.seat}</p>
                                        </div>
                                        <span className="text-xs font-bold text-amber-400 bg-amber-500/10 px-2 py-1 rounded">
                                            Founder
                                        </span>
                                    </div>
                                    <div className="flex items-center justify-between gap-2 mt-2">
                                        <p className="text-xs text-gray-600">
                                            Joined {new Date(founder.joinedAt).toLocaleDateString()}
                                        </p>
                                        {isOwnSeat && (
                                            <button
                                                type="button"
                                                onClick={() => handleShareSeat(founder)}
                                                className={`${SIGNATURE_BUTTON_BASE} ${GOLD_TONE.button} px-3 py-1.5 text-xs`}
                                            >
                                                <Share2 size={13} className={GOLD_TONE.icon} />
                                                <span className={GOLD_TONE.label}>Share my seat</span>
                                                <span aria-hidden="true" className={GOLD_TONE.sweep} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                    <p className="text-xs text-gray-500 mt-6">
                        Every seat and agreement hash is public at{' '}
                        <a className="text-amber-400 hover:underline" href={PUBLIC_FOUNDERS_URL} target="_blank" rel="noopener noreferrer">indii.music/founders</a>.
                    </p>
                    </>
                )}

                <div className="bg-amber-500/5 border border-amber-500/10 rounded-lg p-6 max-w-2xl mx-auto mt-12 text-left">
                    <h3 className="text-amber-400 font-semibold mb-2">About Founder Access</h3>
                    <p className="text-sm text-gray-400 mb-3">
                        Founder Access grants lifetime, full-platform access including:
                    </p>
                    <ul className="text-xs text-gray-500 space-y-1 list-disc list-inside">
                        <li>All current and future founder-level modules and features</li>
                        <li>Boardroom and Conductor access</li>
                        <li>Beta participation and priority feature voting</li>
                        <li>Desktop application installers (Mac + Windows)</li>
                        <li>Permanent founder recognition in the indii platform</li>
                    </ul>
                    <p className="text-xs text-gray-600 mt-3">
                        Founder Access is available for $2,500 (one-time payment).
                        Future pricing will increase as indii moves toward wider release.
                    </p>
                </div>
            </div>
        </div>
    );
}
