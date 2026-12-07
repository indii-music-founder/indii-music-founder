/**
 * Mobile Remote — Mobile Control Interface for indii
 *
 * The phone companion for indii: capture in the field, talk to the Studio,
 * listen to the vault, and handle the road. Four tabs (Capture with the feed
 * under it, Studio, Vault, Road) plus Settings behind the header button.
 * Look and feel come from remoteUi.ts: one gold accent, quiet surfaces.
 *
 * Capture, the feed, Vault and Road work without a paired computer; Studio
 * actions explain that they need it. Only a failed pairing link blocks the app.
 *
 * Access modes:
 *   • Cloud Relay mode: Subscribes to Firestore for true remote
 *     state synchronization anywhere on the internet.
 */

import { useEffect, useCallback, useState, useRef, lazy, Suspense } from 'react';
import {
  isFreshStudioState,
  remoteRelayService,
  studioStateFreshnessRemainingMs,
  type DesktopState,
} from '@/services/agent/RemoteRelayService';
import { auth } from '@/services/firebase';
import { onAuthStateChanged, signInWithCustomToken } from 'firebase/auth';
import { logger } from '@/utils/logger';
import { WifiOff, AlertCircle, RefreshCw, Pause, Play, Settings } from 'lucide-react';
import { cn } from '@/lib/utils';
import { remoteUi } from '@/modules/mobile-remote/remoteUi';
import { useStore } from '@/core/store';
import { getRemoteConnectionPhase } from '@/modules/mobile-remote/RemoteConnectionState';
import { isIpadOrTabletDevice, isRemoteSurfaceDevice, parseMobileShortcutAction } from '@/modules/mobile-remote/routing';
import IpadSurfacePrompt, { IPAD_REMOTE_PROMPT_KEY } from '@/modules/mobile-remote/components/IpadSurfacePrompt';
import { useMobile } from '@/hooks/useMobile';
import { MobileRemoteTabBar, type TabId } from '@/modules/mobile-remote/components/MobileRemoteTabBar';

// Helper for haptic feedback
export { triggerHaptic } from '@/modules/mobile-remote/haptics';
import { triggerHaptic } from '@/modules/mobile-remote/haptics';

// Lazy load sub-components for performance on remote devices
const QuickCaptureView = lazy(() => import('@/modules/mobile-remote/components/QuickCaptureView'));
const EncounterFeedView = lazy(() => import('@/modules/mobile-remote/components/EncounterFeedView'));
const StreamView = lazy(() => import('@/modules/mobile-remote/components/StreamView'));
const SettingsView = lazy(() => import('@/modules/mobile-remote/components/SettingsView'));
const StudioWorkView = lazy(() => import('@/modules/mobile-remote/components/StudioWorkView'));
const ApprovalQueue = lazy(() => import('@/modules/mobile-remote/components/ApprovalQueue'));
const RoadMode = lazy(() =>
  import('@/modules/touring/components/RoadMode').then(module => ({ default: module.RoadMode }))
);

/** Which bottom tab (or the header Settings button) a screen belongs to. */
const ROOM_FOR_TAB: Record<TabId, TabId> = {
  home: 'home', capture: 'home', encounters: 'home',
  studio: 'studio', boardroom: 'studio',
  stream: 'stream', road: 'road', settings: 'settings',
};

const TRANSIENT_HEARTBEAT_GRACE_MS = 10_000;

// ─── Tab Content Fallback ────────────────────────────────────────────────────

function TabFallback() {
  return (
    <div className="flex items-center justify-center py-12">
      <div className="w-5 h-5 border-2 border-stone-500 border-t-transparent rounded-full animate-spin" />
    </div>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────

export default function MobileRemote() {
  const mobile = useMobile();
  const looksLikeRemoteDevice = isRemoteSurfaceDevice(mobile);
  const isIpadOrTablet = isIpadOrTabletDevice(mobile);
  const [showIpadPrompt, setShowIpadPrompt] = useState(() => {
    if (typeof window === 'undefined') return false;
    try {
      const dismissed = sessionStorage.getItem(IPAD_REMOTE_PROMPT_KEY);
      return isIpadOrTablet && dismissed !== 'true';
    } catch {
      return isIpadOrTablet;
    }
  });
  const [isPaired, setIsPaired] = useState(false);
  const [connectionStatus, setConnectionStatus] = useState<'idle' | 'pairing' | 'connected' | 'error'>(() =>
    remoteRelayService.isAuthenticated() ? 'pairing' : 'idle'
  );
  const shortcutAction = typeof window !== 'undefined' ? parseMobileShortcutAction(window.location.search) : null;
  const [activeTab, setActiveTab] = useState<TabId>(() =>
    typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'studio'
      ? 'studio'
      : shortcutAction === 'vault' ? 'stream' : 'home'
  );
  const [pendingChatCommandId, setPendingChatCommandId] = useState<string | null>(null);
  const [pendingChatAttachment, setPendingChatAttachment] = useState<{ url: string; mimeType: string; name: string } | null>(null);
  const [desktopState, setDesktopState] = useState<DesktopState | null>(null);
  const visibleApproval = isPaired && isFreshStudioState(desktopState) &&
    desktopState?.pendingApproval && Date.now() < desktopState.pendingApproval.expiresAt
    ? desktopState.pendingApproval : null;
  const lastAlertedApprovalRef = useRef<string | null>(null);
  useEffect(() => {
    if (visibleApproval && lastAlertedApprovalRef.current !== visibleApproval.id) {
      triggerHaptic(80);
      lastAlertedApprovalRef.current = visibleApproval.id;
    }
  }, [visibleApproval]);

  const sendApprovalDecision = useCallback(async (action: 'approve' | 'reject', approvalId: string) => {
    if (!isPaired || !isFreshStudioState(desktopStateRef.current) ||
      desktopStateRef.current?.pendingApproval?.id !== approvalId) {
      throw new Error('Studio approval is unavailable.');
    }
    const commandId = await remoteRelayService.sendCommand(
      `[AGENT_ACTION] ${action}:${approvalId}`, undefined, undefined, 'studio',
    );
    if (!commandId) throw new Error('Studio did not accept the approval command.');
  }, [isPaired]);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const controllerBuild = import.meta.env.VITE_BUILD_SHA ? import.meta.env.VITE_BUILD_SHA.slice(0, 9) : 'development';

  const handleNavigateToChat = useCallback((attachment: { url: string; mimeType: string; name: string }) => {
    setPendingChatAttachment(attachment);
    setActiveTab('studio');
  }, []);

  const handleRoadRequest = useCallback(async (prompt: string) => {
    if (!isPaired) throw new Error('Reconnect Studio before sending a Road request.');
    const commandId = await remoteRelayService.sendCommand(prompt, 'road', {
      source: 'mobile-remote', conversationMode: 'department',
    }, 'studio');
    if (!commandId) throw new Error('The Road request was not accepted. Please retry.');
    setPendingChatCommandId(commandId);
    setActiveTab('studio');
  }, [isPaired]);

  const handleVaultToStudio = useCallback(async (prompt: string) => {
    if (!isPaired) {
      setActiveTab('studio');
      return;
    }
    const commandId = await remoteRelayService.sendCommand(prompt, 'creative', {
      source: 'mobile-remote', conversationMode: 'department',
    }, 'studio');
    if (!commandId) {
      throw new Error('The Vault request was not accepted by Studio. Please retry.');
    }
    setPendingChatCommandId(commandId);
    setActiveTab('studio');
  }, [isPaired]);

  // Reconnection state machine
  const [isReconnecting, setIsReconnecting] = useState(false);
  const [reconnectAttempts, setReconnectAttempts] = useState(0);
  const [subscriptionEpoch, setSubscriptionEpoch] = useState(0);
  const maxReconnectAttempts = 5;
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stalePresenceTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const transientHeartbeatTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pairingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshFeedbackTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Track auth readiness to re-subscribe when auth becomes available
  const [isAuth, setIsAuth] = useState(() => remoteRelayService.isAuthenticated());
  const [authResolved, setAuthResolved] = useState(() => remoteRelayService.isAuthenticated());

  // Listen to Auth State changes reactively
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      const authenticated = !!user;
      setIsAuth(authenticated);
      setAuthResolved(true);
      // The remote skips AppShell, so nothing else loads the profile. The feed's
      // "Share my card" needs the artist's name from it.
      if (user && useStore.getState().userProfile.uid !== user.uid) {
        useStore.getState().loadUserProfile(user.uid).catch((err: unknown) => {
          logger.warn('[MobileRemote] Could not load the artist profile.', err);
        });
      }
      if (authenticated) {
        setConnectionStatus(prev => prev === 'idle' ? 'pairing' : prev);
      } else {
        setConnectionStatus('idle');
        setIsPaired(false);
      }
    });
    return unsub;
  }, []);

  // Redeem handoff code on mount if present in URL query string
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlParams = new URLSearchParams(window.location.search);
    const code = urlParams.get('code');
    if (!code) return;

    // Single-use credential: drop it from the URL/history now so no reload or second effect run replays it.
    urlParams.delete('code');
    const rest = urlParams.toString();
    window.history.replaceState(window.history.state, document.title, `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
    // Validate 64-hex format for security (ISSUE-376)
    if (!/^[a-fA-F0-9]{64}$/.test(code)) {
      logger.warn('[MobileRemote] Invalid handoff code format');
      setHandoffError('This pairing link is invalid. Generate a new link from Desktop Studio → Settings → Mobile Remote.');
      setConnectionStatus('error');
      return;
    }

    logger.info('[MobileRemote] Found handoff code in URL, redeeming...');
    setConnectionStatus('pairing');
    setHandoffError(null);

    const redeem = async () => {
      try {
        const { endpointService } = await import('@/core/config/EndpointService');
        const redeemUrl = endpointService.getFunctionUrl('redeemHandoffCode');
        const response = await fetch(redeemUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code }),
        });

        if (!response.ok) {
          throw new Error(await response.text());
        }

        const data = await response.json();
        if (data.customToken) {
          logger.info('[MobileRemote] Redeem success, signing in with custom token...');
          await signInWithCustomToken(auth, data.customToken);
          logger.info('[MobileRemote] Signed in successfully!');
          setHandoffError(null);
        } else {
          throw new Error('No customToken returned');
        }
      } catch (err) {
        logger.error('[MobileRemote] Failed to redeem handoff code:', err);
        setHandoffError('This pairing link expired or could not be redeemed. Generate a new link from Desktop Studio → Settings → Mobile Remote.');
        setConnectionStatus('error');
      }
    };

    redeem();
  }, []);

  // Keep refs of connection status to avoid tearing down subscription in useEffect
  const isPairedRef = useRef(isPaired);
  const connectionStatusRef = useRef(connectionStatus);
  const desktopStateRef = useRef<DesktopState | null>(null);
  const gracePeriodUntilRef = useRef<number>(0);

  useEffect(() => {
    isPairedRef.current = isPaired;
    connectionStatusRef.current = connectionStatus;
  }, [isPaired, connectionStatus]);

  // Subscribe to Cloud Relay State
  useEffect(() => {
    // Wait for auth to be fully realized
    if (!isAuth) return;

    logger.info('[MobileRemote] Subscribing to desktop state updates…');

    const markDesktopOffline = () => {
      const currentIsPaired = isPairedRef.current;
      const currentStatus = connectionStatusRef.current;

      // If the page is hidden, do NOT mark desktop offline yet, as the timer is throttled
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        logger.info('[MobileRemote] Page is hidden. Deferring offline state transition.');
        return;
      }

      if (currentIsPaired || currentStatus === 'connected') {
        if (transientHeartbeatTimeoutRef.current) return;

        logger.info('[MobileRemote] Desktop heartbeat stale. Holding paired state during transient grace window…');
        setConnectionStatus('pairing');
        transientHeartbeatTimeoutRef.current = setTimeout(() => {
          transientHeartbeatTimeoutRef.current = null;
          if (isFreshStudioState(desktopStateRef.current)) {
            setConnectionStatus('connected');
            setIsReconnecting(false);
            setReconnectAttempts(0);
            scheduleStalePresenceCheck(desktopStateRef.current);
            return;
          }

          logger.warn('[MobileRemote] Desktop heartbeat still stale after grace window. Initiating auto-reconnect sequence…');
          // Pairing is an authenticated relationship, not a heartbeat. Keep the
          // controls available in Standby so a durable command can wake Studio.
          setIsReconnecting(true);
          setConnectionStatus('pairing');
          setReconnectAttempts(1);
        }, TRANSIENT_HEARTBEAT_GRACE_MS);
      } else {
        setConnectionStatus('idle');
        setIsReconnecting(false);
      }
    };

    const scheduleStalePresenceCheck = (state: DesktopState | null) => {
      if (stalePresenceTimeoutRef.current) {
        clearTimeout(stalePresenceTimeoutRef.current);
        stalePresenceTimeoutRef.current = null;
      }

      const remainingMs = studioStateFreshnessRemainingMs(state);
      if (remainingMs <= 0) {
        markDesktopOffline();
        return;
      }

      stalePresenceTimeoutRef.current = setTimeout(() => {
        stalePresenceTimeoutRef.current = null;
        // Timers can fire a few milliseconds early. Re-check the canonical
        // freshness predicate and reschedule instead of losing the stale edge.
        if (isFreshStudioState(desktopStateRef.current)) {
          scheduleStalePresenceCheck(desktopStateRef.current);
          return;
        }
        markDesktopOffline();
      }, remainingMs);
    };

    const unsub = remoteRelayService.onDesktopState((state) => {
      setDesktopState(state);
      desktopStateRef.current = state;

      if (stalePresenceTimeoutRef.current) {
        clearTimeout(stalePresenceTimeoutRef.current);
        stalePresenceTimeoutRef.current = null;
      }

      const isVisible = typeof document === 'undefined' || document.visibilityState === 'visible';

      if (isFreshStudioState(state)) {
        if (transientHeartbeatTimeoutRef.current) {
          clearTimeout(transientHeartbeatTimeoutRef.current);
          transientHeartbeatTimeoutRef.current = null;
        }
        setIsPaired(true);
        setConnectionStatus('connected');
        setIsReconnecting(false);
        setReconnectAttempts(0);
        
        if (isVisible) scheduleStalePresenceCheck(state);
      } else {
        // If state is not fresh, only trigger offline/standby transition if visible AND we are past the grace period
        if (isVisible && Date.now() > gracePeriodUntilRef.current) {
          markDesktopOffline();
        }
      }
    }, (error) => {
      logger.error('[MobileRemote] Desktop state subscription failed:', error);
      setConnectionStatus('error');
      setIsReconnecting(false);
    });

    // Visibility change listener to handle remote sleep/wake
    const onVisibilityChange = () => {
      if (typeof document === 'undefined') return;
      
      if (document.visibilityState === 'visible') {
        logger.info('[MobileRemote] App regained visibility. Refreshing connection state...');
        if (stalePresenceTimeoutRef.current) {
          clearTimeout(stalePresenceTimeoutRef.current);
          stalePresenceTimeoutRef.current = null;
        }
        
        setIsReconnecting(false);
        setReconnectAttempts(0);
        
        // Set the grace period for 15 seconds
        gracePeriodUntilRef.current = Date.now() + 15000;
        
        // Wait 15 seconds for Firestore sync before checking presence
        stalePresenceTimeoutRef.current = setTimeout(() => {
          stalePresenceTimeoutRef.current = null;
          logger.info('[MobileRemote] Delayed visibility check running...');
          if (isFreshStudioState(desktopStateRef.current)) {
            scheduleStalePresenceCheck(desktopStateRef.current);
          } else {
            markDesktopOffline();
          }
        }, 15000);
      } else {
        if (stalePresenceTimeoutRef.current) {
          clearTimeout(stalePresenceTimeoutRef.current);
          stalePresenceTimeoutRef.current = null;
        }
        if (transientHeartbeatTimeoutRef.current) {
          clearTimeout(transientHeartbeatTimeoutRef.current);
          transientHeartbeatTimeoutRef.current = null;
        }
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      unsub();
      if (stalePresenceTimeoutRef.current) {
        clearTimeout(stalePresenceTimeoutRef.current);
        stalePresenceTimeoutRef.current = null;
      }
      if (transientHeartbeatTimeoutRef.current) {
        clearTimeout(transientHeartbeatTimeoutRef.current);
        transientHeartbeatTimeoutRef.current = null;
      }
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [isAuth, subscriptionEpoch]);

  // Handle active retry polling for reconnects
  useEffect(() => {
    if (!isReconnecting) {
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      return;
    }

    if (reconnectAttempts > maxReconnectAttempts) {
      logger.warn('[MobileRemote] Active reconnection window ended. Remaining in Standby.');
      queueMicrotask(() => {
        setIsReconnecting(false);
        setConnectionStatus(isPairedRef.current ? 'pairing' : 'idle');
      });
      return;
    }

    // Schedule next reconnection attempt after progressive backoff
    const delay = Math.min(2000 + reconnectAttempts * 1000, 6000);
    logger.info(`[MobileRemote] Auto-reconnect attempt ${reconnectAttempts}/${maxReconnectAttempts} in ${delay}ms…`);

    reconnectTimeoutRef.current = setTimeout(() => {
      setSubscriptionEpoch(epoch => epoch + 1);
      setReconnectAttempts(prev => prev + 1);
    }, delay);

    return () => {
      if (reconnectTimeoutRef.current) clearTimeout(reconnectTimeoutRef.current);
    };
  }, [isReconnecting, reconnectAttempts]);

  // Safety timeout: if stuck in 'pairing' for >10s initially, fall back to 'idle'
  useEffect(() => {
    if (connectionStatus === 'pairing' && !isReconnecting && !isPaired) {
      pairingTimeoutRef.current = setTimeout(() => {
        // ISSUE-1290: sign-in worked; only a Studio presence is missing. The
        // "No Studio is online" banner says so without blocking Capture, the
        // feed, Vault or Road, which all work from the phone alone.
        setConnectionStatus('idle');
        setIsPaired(false);
        logger.info('[MobileRemote] Pairing timeout — desktop not found, falling back to idle');
      }, 10_000);
    } else {
      if (pairingTimeoutRef.current) {
        clearTimeout(pairingTimeoutRef.current);
        pairingTimeoutRef.current = null;
      }
    }
    return () => {
      if (pairingTimeoutRef.current) clearTimeout(pairingTimeoutRef.current);
    };
  }, [connectionStatus, isReconnecting, isPaired]);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const sendCommand = useCallback(async (command: { type: string; payload: any }): Promise<string | null> => {
    if (!isPaired) {
      logger.warn('[MobileRemote] Cannot send command: Remote not paired or reconnecting');
      return null;
    }

    let commandStr = '';

    if (command.type === 'navigate') {
      commandStr = `[NAVIGATE] ${command.payload.module || ''}`;
    } else if (command.type === 'agent_action') {
      commandStr = `[AGENT_ACTION] ${command.payload.action || ''}`;
    } else if (command.type === 'daw_control') {
      commandStr = `[DAW_CONTROL] ${command.payload.action || ''}`;
    } else if (command.type === 'media_playback') {
      commandStr = `[MEDIA_PLAYBACK] ${command.payload.action || ''}`;
    } else {
      commandStr = `[RAW] ${JSON.stringify(command)}`;
    }

    try {
      return await remoteRelayService.sendCommand(commandStr, undefined, undefined, 'studio');
    } catch (err) {
      logger.error('[MobileRemote] Failed to send command to relay:', err);
      return null;
    }
  }, [isPaired]);

  const handleManualRetry = () => {
    triggerHaptic(50);
    logger.info('[MobileRemote] Manual reconnect triggered by user');
    if (stalePresenceTimeoutRef.current) {
      clearTimeout(stalePresenceTimeoutRef.current);
      stalePresenceTimeoutRef.current = null;
    }
    if (transientHeartbeatTimeoutRef.current) {
      clearTimeout(transientHeartbeatTimeoutRef.current);
      transientHeartbeatTimeoutRef.current = null;
    }
    if (reconnectTimeoutRef.current) {
      clearTimeout(reconnectTimeoutRef.current);
      reconnectTimeoutRef.current = null;
    }
    gracePeriodUntilRef.current = 0;
    setSubscriptionEpoch(epoch => epoch + 1);
    setReconnectAttempts(1);
    setIsReconnecting(true);
    setConnectionStatus('pairing');
  };

  // Pull-to-refresh logic
  const [pullProgress, setPullProgress] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const touchStartY = useRef(0);
  const mainRef = useRef<HTMLElement>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (mainRef.current && mainRef.current.scrollTop === 0) {
      touchStartY.current = e.touches[0].clientY;
    } else {
      touchStartY.current = 0;
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStartY.current > 0) {
      const delta = e.touches[0].clientY - touchStartY.current;
      if (delta > 0) {
        setPullProgress(Math.min(delta / 2, 80));
      }
    }
  };

  const handleTouchEnd = () => {
    if (pullProgress > 60 && !isRefreshing) {
      setIsRefreshing(true);
      triggerHaptic([50, 100, 50]);
      handleManualRetry();
      if (refreshFeedbackTimeoutRef.current) {
        clearTimeout(refreshFeedbackTimeoutRef.current);
      }
      refreshFeedbackTimeoutRef.current = setTimeout(() => {
         setIsRefreshing(false);
         setPullProgress(0);
         refreshFeedbackTimeoutRef.current = null;
      }, 1500);
    } else {
      setPullProgress(0);
    }
    touchStartY.current = 0;
  };

  useEffect(() => {
    return () => {
      if (refreshFeedbackTimeoutRef.current) {
        clearTimeout(refreshFeedbackTimeoutRef.current);
        refreshFeedbackTimeoutRef.current = null;
      }
    };
  }, []);

  // ─── Render ────────────────────────────────────────────────────────────────

  const connectionPhase = getRemoteConnectionPhase({
    authenticated: isAuth,
    paired: isPaired,
    reconnecting: isReconnecting,
    status: connectionStatus,
  });

  const room = ROOM_FOR_TAB[activeTab];
  const feedRef = useRef<HTMLElement>(null);

  // Feed lives under Capture. Links that ask for the feed scroll to it.
  useEffect(() => {
    if (activeTab !== 'encounters') return;
    const frame = requestAnimationFrame(() => feedRef.current?.scrollIntoView({ block: 'start' }));
    return () => cancelAnimationFrame(frame);
  }, [activeTab]);

  const openTab = (tab: TabId) => {
    triggerHaptic(40);
    if (tab === 'home' && room === 'home' && mainRef.current) mainRef.current.scrollTop = 0;
    setActiveTab(tab);
  };

  const renderTabContent = () => {
    switch (activeTab) {
      case 'capture':
      case 'home':
      case 'encounters':
        return (
          <Suspense fallback={<TabFallback />}>
            <QuickCaptureView
              isPaired={isPaired}
              onNavigateToChat={handleNavigateToChat}
              onNavigateTab={(tab) => setActiveTab(tab)}
              shortcutAction={shortcutAction === 'photo' || shortcutAction === 'voice' ? shortcutAction : undefined}
            />
            <section ref={feedRef} aria-labelledby="remote-feed-heading" className="mt-8 scroll-mt-4">
              <h2 id="remote-feed-heading" className={cn(remoteUi.sectionTitle, 'mb-3')}>Your feed</h2>
              <EncounterFeedView isPaired={isPaired} onNavigateTab={(tab) => setActiveTab(tab)} />
            </section>
          </Suspense>
        );
      case 'studio':
      case 'boardroom':
        return (
          <Suspense fallback={<TabFallback />}>
            <StudioWorkView
              isPaired={isPaired}
              onSendCommand={sendCommand}
              initialSubTab={activeTab === 'boardroom' ? 'chat' : 'outputs'}
              activeDesktopModule={desktopState?.currentModule}
              onOpenChatCommand={(commandId) => {
                if (commandId) setPendingChatCommandId(commandId);
              }}
              onNavigateRemoteTab={(tab) => setActiveTab(tab)}
              pendingChatCommandId={pendingChatCommandId}
              onClearPendingCommand={() => setPendingChatCommandId(null)}
              pendingChatAttachment={pendingChatAttachment}
              onClearPendingAttachment={() => setPendingChatAttachment(null)}
            />
          </Suspense>
        );
      case 'road':
        return (
          <Suspense fallback={<TabFallback />}>
            <RoadMode onSubmitPrompt={handleRoadRequest} isPaired={isPaired} />
          </Suspense>
        );
      case 'stream':
        return (
          <Suspense fallback={<TabFallback />}>
            <StreamView desktopState={desktopState} onSendToStudio={handleVaultToStudio} />
          </Suspense>
        );
      case 'settings':
        return (
          <Suspense fallback={<TabFallback />}>
            <SettingsView desktopState={desktopState} isPaired={isPaired} onNavigateTab={(tab) => setActiveTab(tab)} />
            <p data-testid="controller-build" className={cn(remoteUi.muted, 'mt-6 px-1')}>
              Remote build {controllerBuild}
            </p>
          </Suspense>
        );
      default:
        return null;
    }
  };

  const status = isPaired
    ? connectionStatus !== 'connected'
      ? { label: 'Standby', dot: 'bg-stone-400 motion-safe:animate-pulse' }
      : desktopState?.sleepMode
        ? { label: 'Asleep', dot: 'bg-amber-400' }
        : { label: 'Connected', dot: 'bg-[#00C853]' }
    : isReconnecting
      ? { label: 'Reconnecting', dot: 'bg-amber-400 motion-safe:animate-pulse' }
      : isAuth && connectionStatus === 'pairing'
        ? { label: 'Connecting', dot: 'bg-amber-400 motion-safe:animate-pulse' }
        : isAuth
          ? { label: 'Studio offline', dot: 'bg-stone-500' }
          : { label: 'Not paired', dot: 'bg-stone-500' };

  // Only a pairing problem blocks the app. Everything else is a banner.
  const blockingNotice = handoffError
    ? { title: 'Pairing failed', body: handoffError }
    : authResolved && !isAuth && connectionStatus !== 'pairing'
      ? {
          title: 'Pair this phone',
          body: 'In indii on your computer, open Settings → Mobile Remote and open the pairing link on this phone.',
        }
      : null;
  const showOfflineBanner = !blockingNotice && isAuth && !isPaired && !isReconnecting &&
    (connectionStatus === 'idle' || connectionStatus === 'error');
  const hasNowPlaying = isPaired && Boolean(desktopState?.activeTrackTitle);

  const continueToStudioLink = !looksLikeRemoteDevice && (
    <button
      type="button"
      onClick={() => { window.location.href = '/'; }}
      className="mt-3 text-xs font-medium text-stone-400 underline underline-offset-4 hover:text-stone-200 cursor-pointer"
    >
      Not on your phone? Continue to indii Studio
    </button>
  );

  return (
    <div
      data-connection-phase={connectionPhase}
      className="h-[100dvh] min-h-[100dvh] bg-[#14100C] text-stone-100 flex flex-col font-sans selection:bg-[#FFB800]/30 overflow-hidden relative"
    >
      <IpadSurfacePrompt
        isOpen={showIpadPrompt}
        onDismiss={() => setShowIpadPrompt(false)}
      />

      <header
        className="sticky top-0 z-40 bg-[#14100C]/95 backdrop-blur-xl border-b border-white/[0.06]"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        <div className="max-w-md mx-auto flex items-center justify-between gap-3 pl-4 pr-2 h-14">
          <div className="flex items-center gap-2.5 min-w-0">
            {/* Orchid remote mark (design-assets/favicon-remote.svg): tells the remote apart on the home screen. */}
            <img src="/favicon-remote.svg" alt="" className="size-7 rounded-lg shrink-0" />
            <h1 className="text-[17px] font-semibold tracking-tight text-stone-50">
              <span className="indii-name">indii</span>
              <span className="ml-1.5 font-normal text-stone-400">Remote</span>
            </h1>
          </div>
          <div className="flex items-center gap-1">
            <span role="status" className="inline-flex items-center gap-1.5 px-2 text-xs font-medium text-stone-300">
              <span aria-hidden="true" className={cn('size-2 rounded-full', status.dot)} />
              {status.label}
            </span>
            <button
              type="button"
              onClick={() => openTab('settings')}
              aria-label="Settings"
              aria-current={room === 'settings' ? 'page' : undefined}
              className={cn(remoteUi.iconButton, room === 'settings' && 'text-[#FFB800] bg-white/[0.06]')}
            >
              <Settings className="size-5" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      <main
        ref={mainRef}
        onTouchStart={handleTouchStart}
        onTouchMove={handleTouchMove}
        onTouchEnd={handleTouchEnd}
        className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden relative z-10 custom-scrollbar"
      >
        {visibleApproval && (
          <div className="sticky top-0 z-30 mx-auto max-w-md p-3" role="region" aria-label="Studio approval request">
            <Suspense fallback={<TabFallback />}>
              <ApprovalQueue key={visibleApproval.id} approval={visibleApproval} onDecision={sendApprovalDecision} />
            </Suspense>
          </div>
        )}
        <div
          className={cn(
            'max-w-md mx-auto w-full relative px-4 pt-4',
            room === 'studio' && !blockingNotice && 'h-full flex flex-col',
            hasNowPlaying
              ? 'pb-[calc(9rem+env(safe-area-inset-bottom,0px))]'
              : 'pb-[calc(5rem+env(safe-area-inset-bottom,0px))]'
          )}
        >
          {/* Pull-to-refresh indicator */}
          <div
            aria-hidden="true"
            className="absolute top-0 left-0 right-0 flex justify-center items-center pointer-events-none transition-opacity duration-300"
            style={{ height: `${Math.max(0, pullProgress)}px`, opacity: pullProgress > 10 ? 1 : 0 }}
          >
            <RefreshCw
              className={cn('size-5 text-stone-300', isRefreshing && 'animate-spin')}
              style={{ transform: `rotate(${pullProgress * 3}deg)` }}
            />
          </div>

          {isReconnecting && (
            <div role="status" className={cn(remoteUi.card, 'mb-4 flex items-center gap-3 p-3')}>
              <RefreshCw className="size-4 shrink-0 text-amber-400 animate-spin" aria-hidden="true" />
              <p className="flex-1 text-sm text-stone-200">Reconnecting to Studio…</p>
              <span className="text-xs tabular-nums text-stone-400">{reconnectAttempts} of {maxReconnectAttempts}</span>
            </div>
          )}

          {showOfflineBanner && (
            <div className={cn(remoteUi.card, 'mb-4 p-3')}>
              <div className="flex items-start gap-3">
                <WifiOff className="mt-0.5 size-4 shrink-0 text-stone-400" aria-hidden="true" />
                <div className="flex-1 min-w-0">
                  <h2 className="text-sm font-semibold text-stone-100">No Studio is online</h2>
                  <p className="mt-0.5 text-xs text-stone-400 leading-relaxed">
                    Open indii on your computer to use Studio from here. Capture, your feed, Vault and Road still work.
                  </p>
                </div>
                <button type="button" onClick={handleManualRetry} className={cn(remoteUi.secondaryButton, 'min-h-9 px-3 text-xs')}>
                  Reconnect
                </button>
              </div>
              {continueToStudioLink}
            </div>
          )}

          {blockingNotice ? (
            <div className="flex flex-col items-center text-center pt-16 px-2">
              <div className="mb-6 flex size-16 items-center justify-center rounded-2xl border border-white/10 bg-[#1c1713]">
                {handoffError
                  ? <AlertCircle className="size-7 text-red-400" aria-hidden="true" />
                  : <WifiOff className="size-7 text-stone-400" aria-hidden="true" />}
              </div>
              <h2 className="text-xl font-semibold text-stone-50">{blockingNotice.title}</h2>
              <p className="mt-3 text-[15px] leading-relaxed text-stone-300">{blockingNotice.body}</p>
              <p data-testid="controller-build" className={cn(remoteUi.muted, 'mt-10')}>
                Remote build {controllerBuild}
              </p>
              {continueToStudioLink}
            </div>
          ) : (
            <div key={room} className={cn(room === 'studio' && 'flex-1 min-h-0 flex flex-col')}>
              {renderTabContent()}
            </div>
          )}
        </div>
      </main>

      {hasNowPlaying && desktopState && (
        <div className="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom,0px))] z-40 max-w-md mx-auto flex items-center gap-2 rounded-2xl border border-white/10 bg-[#211b16] p-1.5 pl-2">
          <button type="button" onClick={() => setActiveTab('stream')} className="min-w-0 flex-1 text-left px-1 min-h-11 cursor-pointer">
            <span className="block truncate text-sm font-medium text-stone-50">{desktopState.activeTrackTitle}</span>
            <span className="block truncate text-xs text-stone-400">{desktopState.activeTrackArtist || 'On your computer'} · {desktopState.isPlaying ? 'Playing' : 'Paused'}</span>
          </button>
          <button type="button" aria-label={desktopState.isPlaying ? 'Pause desktop playback' : 'Resume desktop playback'}
            onClick={() => sendCommand({ type: 'daw_control', payload: { action: desktopState.isPlaying ? 'pause' : 'resume' } })}
            className="flex size-11 shrink-0 items-center justify-center rounded-xl bg-[#FFB800] text-[#1A1205] cursor-pointer">
            {desktopState.isPlaying ? <Pause className="size-5" /> : <Play className="size-5" />}
          </button>
        </div>
      )}

      <MobileRemoteTabBar room={room} onSelect={openTab} />
    </div>
  );
}
