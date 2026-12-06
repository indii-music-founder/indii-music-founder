/**
 * useRemoteCommandListener — React mount point for the Studio Executor Core.
 *
 * Phase 2/3 of REMOTE_EXECUTOR_CORE_PLAN: every Category-A responsibility
 * (presence/heartbeat, subscriptions, claiming, locks/watchdog, backlog
 * sweeps, diagnostics, relay hygiene) now lives in the framework-free
 * StudioExecutorCore (`services/remote/StudioExecutorCore.ts`); all Indii
 * execution lives behind the StudioExecutionAdapter
 * (`services/remote/rendererExecutionAdapter.ts`). This hook is ONLY the
 * mount boundary: it wires auth/surface gating and starts/stops the Core.
 *
 * Single-executor invariant (plan §12): exactly one Core runs per mounted
 * Studio surface; unmount stops it deterministically.
 *
 * The Core and its execution adapter pull in the whole agent runtime, so they
 * are loaded on demand, once the first screen is up after sign-in, rather
 * than with the app's first script (ISSUE-1780). Import the adapter's helpers from
 * `@/services/remote/rendererExecutionAdapter`, not from this module.
 */

import { useEffect } from 'react';
import { useStore } from '@/core/store';
import { useShallow } from 'zustand/react/shallow';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '@/services/firebase';
import { logger } from '@/utils/logger';
import type { StudioExecutorCore } from '@/services/remote/StudioExecutorCore';
import { isAnonymousOrDemoUser } from '@/utils/authGuards';
import { importWithRetry } from '@/utils/dynamicImport';
import { afterFirstScreen } from '@/core/startup/firstScreen';

export function useRemoteCommandListener(executorSurfaceEnabled = true): void {
    const { user } = useStore(useShallow(state => ({ user: state.user })));

    useEffect(() => {
        logger.info('[RemoteRelay] 🔐 Setting up auth listener...');
        const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
            logger.info(`[RemoteRelay] 🔐 Auth state changed: ${nextUser ? 'SIGNED IN (' + nextUser.uid.substring(0, 8) + ')' : 'SIGNED OUT'}`);
        });
        return unsubscribe;
    }, []);

    // Disable remote command listener completely for guest sessions or mock user to prevent
    // console permission errors and unneeded firestore polling.
    const isAuthenticated = !isAnonymousOrDemoUser(user) && !!user;
    const isGuest = isAnonymousOrDemoUser(user);
    const shouldEnableRelay = executorSurfaceEnabled && isAuthenticated && !isGuest;

    useEffect(() => {
        if (!shouldEnableRelay) return;

        let stopped = false;
        let core: StudioExecutorCore | null = null;
        const cancelDeferredStart = afterFirstScreen(() => {
            importWithRetry(() => import('@/services/remote/studioExecutorCore.wiring'))
                .then(({ createDefaultStudioExecutorCore }) => {
                    // Signed out or unmounted while the executor was loading: never start it.
                    if (stopped) return;
                    core = createDefaultStudioExecutorCore();
                    core.start();
                    logger.info('[RemoteRelay/Firestore] ⚡ Studio Executor Core mounted');
                })
                .catch((error: unknown) => {
                    logger.error('[RemoteRelay/Firestore] Studio Executor Core failed to load; remote commands will not run on this surface:', error);
                });
        });

        return () => {
            stopped = true;
            cancelDeferredStart();
            if (core) {
                void core.stop();
                core = null;
                logger.info('[RemoteRelay/Firestore] ⏸️ Studio Executor Core stopped');
            }
        };
    }, [shouldEnableRelay]);
}
