/**
 * SettingsView — Mobile remote Settings tab.
 *
 * Surfaces desktop sleep/wake control:
 *   • Live desktop status (Active / Sleeping / Offline)
 *   • "Wake INDII" button (sends a [WAKE] command when the desktop is sleeping)
 *   • Sleep-mode toggle + auto-sleep timeout, persisted to
 *     users/{uid}/settings/remoteSettings (read by the desktop's useAutoSleep)
 *
 * Honest offline state: when the desktop process isn't running, there's no fake
 * wake — we tell the user to open INDII on their Mac.
 */

import { useEffect, useRef, useState } from 'react';
import { doc, onSnapshot, setDoc, serverTimestamp } from 'firebase/firestore';
import { Moon, Sun, Power, MonitorSmartphone, Check } from 'lucide-react';
import { auth, db } from '@/services/firebase';
import {
    isFreshStudioState,
    remoteRelayService,
    type DesktopState,
} from '@/services/agent/RemoteRelayService';
import {
    AUTO_SLEEP_TIMEOUT_OPTIONS,
    DEFAULT_REMOTE_SLEEP_SETTINGS,
    type RemoteSleepSettings,
} from '@/hooks/useAutoSleep';
import { logger } from '@/utils/logger';
import { cn } from '@/lib/utils';
import { remoteUi, chip } from '@/modules/mobile-remote/remoteUi';
import { triggerHaptic } from '@/modules/mobile-remote/haptics';
import { buildMobileRemoteUrl } from '@/modules/mobile-remote/routing';
import { pushNotificationService } from '@/services/notifications/PushNotificationService';
import { judgeMobileRemoteIntent, type MobileRemoteIntentJudgment } from '@/config/typesafeJudgments';
import { JevRemoteHintBar } from '@/modules/mobile-remote/components/JevRemoteHintBar';

interface SettingsViewProps {
    desktopState: DesktopState | null;
    isPaired: boolean;
    onNavigateTab?: (tab: 'home' | 'studio' | 'stream' | 'encounters' | 'road' | 'settings') => void;
}

type DesktopStatus = 'active' | 'sleeping' | 'offline';

function resolveStatus(state: DesktopState | null): DesktopStatus {
    if (!isFreshStudioState(state)) return 'offline';
    return state?.sleepMode ? 'sleeping' : 'active';
}

function timeoutLabel(minutes: number): string {
    return minutes <= 0 ? 'Never' : `${minutes} min`;
}

export default function SettingsView({ desktopState, isPaired, onNavigateTab }: SettingsViewProps) {
    const [settings, setSettings] = useState<RemoteSleepSettings>(DEFAULT_REMOTE_SLEEP_SETTINGS);
    const [isWaking, setIsWaking] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [pushStatus, setPushStatus] = useState<string | null>(null);
    const [isEnablingPush, setIsEnablingPush] = useState(false);
    const wakeResetTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const status = resolveStatus(desktopState);
    const [jevHint, setJevHint] = useState<MobileRemoteIntentJudgment | null>(null);

    useEffect(() => {
        let cancelled = false;
        void judgeMobileRemoteIntent({
            tab: 'settings',
            text: `desktop ${status}`,
        }).then((judgment) => {
            if (!cancelled) setJevHint(judgment);
        });
        return () => { cancelled = true; };
    }, [status]);

    // Load settings reactively (desktop writes nothing here, but other devices might).
    useEffect(() => {
        const uid = auth.currentUser?.uid;
        if (!uid) return;
        const ref = doc(db, 'users', uid, 'settings', 'remoteSettings');
        const unsub = onSnapshot(
            ref,
            (snap) => {
                const data = snap.data();
                if (data) {
                    setSettings({
                        sleepEnabled: typeof data.sleepEnabled === 'boolean'
                            ? data.sleepEnabled
                            : DEFAULT_REMOTE_SLEEP_SETTINGS.sleepEnabled,
                        autoSleepMinutes: typeof data.autoSleepMinutes === 'number'
                            ? data.autoSleepMinutes
                            : DEFAULT_REMOTE_SLEEP_SETTINGS.autoSleepMinutes,
                    });
                }
            },
            (err) => logger.warn('[SettingsView] settings snapshot failed:', err)
        );
        return unsub;
    }, []);

    useEffect(() => {
        return () => {
            if (wakeResetTimeoutRef.current) {
                clearTimeout(wakeResetTimeoutRef.current);
                wakeResetTimeoutRef.current = null;
            }
        };
    }, []);

    const persist = async (next: RemoteSleepSettings) => {
        const previous = settings;
        setSettings(next); // optimistic
        setSaveError(null);
        const uid = auth.currentUser?.uid;
        if (!uid) return;
        try {
            await setDoc(
                doc(db, 'users', uid, 'settings', 'remoteSettings'),
                { ...next, updatedAt: serverTimestamp() },
                { merge: true }
            );
        } catch (err) {
            logger.error('[SettingsView] Failed to persist remote settings:', err);
            // Show what is actually stored instead of a toggle that would revert on reload.
            setSettings(previous);
            setSaveError('Could not save your remote settings. Check your connection and try again.');
        }
    };

    const handleWake = async () => {
        if (status !== 'sleeping' || isWaking) return;
        triggerHaptic(50);
        setIsWaking(true);
        try {
            await remoteRelayService.sendCommand('[WAKE]', undefined, undefined, 'studio');
            if (wakeResetTimeoutRef.current) clearTimeout(wakeResetTimeoutRef.current);
            // Heartbeat clears sleepMode within ~5s; release the button after a beat.
            wakeResetTimeoutRef.current = setTimeout(() => {
                setIsWaking(false);
                wakeResetTimeoutRef.current = null;
            }, 6000);
        } catch (err) {
            logger.error('[SettingsView] Wake command failed:', err);
            setIsWaking(false);
        }
    };

    const enablePush = async () => {
        if (isEnablingPush) return;
        setIsEnablingPush(true);
        try {
            const token = await pushNotificationService.requestPermissionAndGetToken();
            setPushStatus(token ? 'Notifications enabled for this device.' : 'Notifications are unavailable or permission was not granted on this device.');
        } catch {
            setPushStatus('Notifications could not be enabled. Please retry.');
        } finally {
            setIsEnablingPush(false);
        }
    };

    const statusMeta: Record<DesktopStatus, { label: string; dot: string; copy: string }> = {
        active: {
            label: 'Connected',
            dot: 'bg-[#00C853]',
            copy: 'indii is open on your computer and ready.',
        },
        sleeping: {
            label: 'Asleep',
            dot: 'bg-amber-400',
            copy: 'indii is resting in the tray. Wake it to bring the window back.',
        },
        offline: {
            label: 'Offline',
            dot: 'bg-stone-500',
            copy: "indii isn't running. Open it on your computer.",
        },
    };
    const meta = statusMeta[status];

    return (
        <div className="space-y-4">
            <h2 className={remoteUi.title}>Settings</h2>

            <JevRemoteHintBar
                judgment={jevHint}
                onAction={(judgment) => {
                    if (status === 'sleeping') {
                        void handleWake();
                    } else if (onNavigateTab) {
                        onNavigateTab(judgment.recommendedTab);
                    }
                }}
            />

            {/* Your computer: status and wake */}
            <section className={cn(remoteUi.card, 'p-4')} aria-labelledby="remote-settings-computer">
                <div className="flex items-start gap-3">
                    <MonitorSmartphone className="mt-0.5 size-5 shrink-0 text-stone-400" aria-hidden="true" />
                    <div className="flex-1 min-w-0">
                        <h3 id="remote-settings-computer" className={remoteUi.sectionTitle}>Your computer</h3>
                        <p className="mt-1 flex items-center gap-2 text-sm text-stone-200">
                            <span aria-hidden="true" className={cn('size-2 rounded-full', meta.dot)} />
                            {meta.label}
                        </p>
                        <p className={cn(remoteUi.muted, 'mt-0.5')}>{meta.copy}</p>
                    </div>
                </div>
                {status === 'sleeping' && (
                    <button
                        onClick={handleWake}
                        disabled={isWaking || !isPaired}
                        className={cn(remoteUi.primaryButton, 'mt-4 w-full')}
                    >
                        <Power className="size-4" aria-hidden="true" />
                        {isWaking ? 'Waking indii…' : 'Wake indii'}
                    </button>
                )}
            </section>

            {/* Auto-sleep */}
            {saveError && <p role="alert" className="text-sm text-red-300">{saveError}</p>}
            <section className={cn(remoteUi.card, 'p-4')}>
                <button
                    role="switch"
                    aria-checked={settings.sleepEnabled}
                    onClick={() => { triggerHaptic(40); persist({ ...settings, sleepEnabled: !settings.sleepEnabled }); }}
                    className="w-full flex items-center justify-between gap-3 text-left cursor-pointer"
                >
                    <span className="flex items-start gap-3">
                        {settings.sleepEnabled
                            ? <Moon className="mt-0.5 size-5 shrink-0 text-stone-400" aria-hidden="true" />
                            : <Sun className="mt-0.5 size-5 shrink-0 text-stone-400" aria-hidden="true" />}
                        <span>
                            <span className={cn(remoteUi.sectionTitle, 'block')}>Auto-sleep</span>
                            <span className={cn(remoteUi.muted, 'block mt-0.5')}>Rest indii in the tray after a quiet stretch.</span>
                        </span>
                    </span>
                    <span
                        aria-hidden="true"
                        className={cn(
                            'relative w-12 h-7 rounded-full transition-colors duration-200 flex-shrink-0',
                            settings.sleepEnabled ? 'bg-[#FFB800]' : 'bg-white/10'
                        )}
                    >
                        <span
                            className={cn(
                                'absolute top-1 w-5 h-5 rounded-full transition-transform duration-200',
                                settings.sleepEnabled ? 'translate-x-6 bg-[#1A1205]' : 'translate-x-1 bg-stone-200'
                            )}
                        />
                    </span>
                </button>

                {settings.sleepEnabled && (
                    <div className="mt-4 pt-4 border-t border-white/[0.06]">
                        <p className={cn(remoteUi.label, 'mb-2')}>Sleep after</p>
                        <div className="grid grid-cols-4 gap-2">
                            {AUTO_SLEEP_TIMEOUT_OPTIONS.map((minutes) => {
                                const selected = settings.autoSleepMinutes === minutes;
                                return (
                                    <button
                                        key={minutes}
                                        aria-pressed={selected}
                                        onClick={() => { triggerHaptic(30); persist({ ...settings, autoSleepMinutes: minutes }); }}
                                        className={chip(selected, 'w-full px-2 rounded-xl')}
                                    >
                                        {selected && <Check className="size-3.5" aria-hidden="true" />}
                                        {timeoutLabel(minutes)}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}
            </section>
            <p className={cn(remoteUi.muted, 'px-1')}>
                Waking works while indii runs in the background on your computer. If you quit it, open it there to reconnect.
            </p>

            {/* Notifications */}
            <section className={cn(remoteUi.card, 'p-4')} aria-labelledby="remote-settings-notifications">
                <h3 id="remote-settings-notifications" className={remoteUi.sectionTitle}>Notifications</h3>
                <p className={cn(remoteUi.muted, 'mt-1')}>Get an alert when an image or video is ready, or when an agent needs your approval. On iPhone, add this site to your Home Screen first.</p>
                <button type="button" onClick={() => void enablePush()} disabled={isEnablingPush} className={cn(remoteUi.secondaryButton, 'mt-3 w-full')}>
                    {isEnablingPush ? 'Turning on…' : 'Turn on notifications'}
                </button>
                {pushStatus && <p role="status" className={cn(remoteUi.muted, 'mt-2')}>{pushStatus}</p>}
            </section>

            {/* Phone shortcuts */}
            <section className={cn(remoteUi.card, 'p-4')} aria-labelledby="remote-settings-shortcuts">
                <h3 id="remote-settings-shortcuts" className={remoteUi.sectionTitle}>Phone shortcuts</h3>
                <p className={cn(remoteUi.muted, 'mt-1')}>Add one of these links as an Open URL action in Apple Shortcuts or your launcher. Your phone still asks before it opens the camera or microphone.</p>
                <ul className="mt-3 divide-y divide-white/[0.06] rounded-xl border border-white/[0.06]">
                    {([
                        ['Photo capture', '?action=photo'],
                        ['Voice memo', '?action=voice'],
                        ['Vault listening', '?action=vault'],
                    ] as const).map(([label, query]) => (
                        <li key={query}>
                            <a className="flex min-h-11 items-center justify-between px-3 text-sm text-stone-100 hover:bg-white/[0.04]" href={buildMobileRemoteUrl(query)}>
                                {label} link
                                <span className="text-xs text-stone-500">Open</span>
                            </a>
                        </li>
                    ))}
                </ul>
            </section>

            {/* What the computer can do from here */}
            {status !== 'offline' && desktopState?.capabilities && (
                <section className={cn(remoteUi.card, 'p-4')} aria-labelledby="remote-settings-capabilities">
                    <h3 id="remote-settings-capabilities" className={remoteUi.sectionTitle}>What Studio can do from here</h3>
                    <ul className="mt-3 space-y-2">
                        {([
                            ['agent', 'Agents'],
                            ['computer', 'Computer control'],
                            ['audio', 'Local audio'],
                            ['daw', 'DAW'],
                            ['ui', 'Screen'],
                        ] as const).map(([key, label]) => {
                            const available = desktopState.capabilities![key];
                            return (
                                <li key={key} className="flex items-center justify-between text-sm">
                                    <span className={available ? 'text-stone-200' : 'text-stone-500'}>{label}</span>
                                    <span className={cn('text-xs', available ? 'text-green-300' : 'text-stone-500')}>
                                        {available ? 'Available' : 'Not available'}
                                    </span>
                                </li>
                            );
                        })}
                    </ul>
                    <p className={cn(remoteUi.muted, 'mt-3')}>
                        Unavailable means Studio is reachable but that needs the desktop app or isn't supported there.
                    </p>
                </section>
            )}
        </div>
    );
}
