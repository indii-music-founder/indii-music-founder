import { logger } from '@/utils/logger';
import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import App from '@/core/App';
import { ErrorBoundary } from '@/core/components/ErrorBoundary';
import { initViewportFixes, initKeyboardDetection } from '@/lib/mobile';
import { renderStartupFallback } from '@/startupFallback';
import { afterFirstScreen } from '@/core/startup/firstScreen';
import { initSentry } from '@/services/observability/SentryService';
import { startObservability } from '@/core/startup/observability';
import '@/core/i18n'; // Initialize i18n before any component renders

/** Remove the static boot splash once the app has committed its first frame. */
function dismissBootSplash(): void {
    requestAnimationFrame(() => {
        document.getElementById('boot-splash')?.remove();
    });
}

let booted = false;

/**
 * Starts the Studio: renders the full app into #root and starts its background
 * services. Runs once, either at startup or after someone signs in on the
 * sign-in form that startup drew alone (`bootSignIn`).
 */
export function bootStudio(): void {
    if (booted) return;
    booted = true;

    // Item 303: Consent is checked internally within initSentry (a second call is a no-op).
    try {
        initSentry();
    } catch (error: unknown) {
        logger.warn('[Startup] Sentry initialization failed (non-blocking):', error);
    }

    try {
        ReactDOM.createRoot(document.getElementById('root')!).render(
            <React.StrictMode>
                <BrowserRouter>
                    <ErrorBoundary>
                        <App />
                    </ErrorBoundary>
                </BrowserRouter>
            </React.StrictMode>,
        );
        dismissBootSplash();
    } catch (fatalError: unknown) {
        // LAST RESORT: If React fails to mount (Firebase crash, import chain break,
        // missing env vars), render a bare-metal fallback directly in the DOM.
        // This prevents the infinite CSS spinner that traps users on a blank page.
        // Incident 2026-03-11: App Check re-throw killed React before mount.
        logger.error('[FATAL] React failed to mount:', fatalError);
        const reason = fatalError instanceof Error ? fatalError.message : 'Unknown startup error';
        renderStartupFallback(`Something went wrong during startup. ${reason}`);
    }

    // Initialize mobile utilities (after React root is created)
    initViewportFixes();
    initKeyboardDetection();

    // Phase 1: Initialize the implemented PWA media cache. Firestore owns its
    // persistence behavior; there is no separate mutation queue until a real,
    // authenticated sync handler exists.
    import('@/services/cache/MediaCacheManager').then(({ initializeMediaCacheManager }) => (
        initializeMediaCacheManager()
    )).then(() => {
        logger.info('[Phase 1] PWA media cache initialized');
    }).catch(err => {
        logger.error('[Phase 1] Failed to initialize PWA media cache:', err);
    });

    // Phase 2: Initialize orchestration services. Agents only use them once someone
    // is working in the app, so they (and the model client they import) load after
    // the first screen instead of alongside it (ISSUE-1780).
    afterFirstScreen(() => {
        Promise.all([
            import('@/services/agent/ContextStackService').then(({ initializeContextStackService }) => initializeContextStackService()),
            import('@/services/agent/ReflectionLoop').then(({ initializeReflectionLoop }) => initializeReflectionLoop()),
        ]).then(() => {
            logger.info('[Phase 2] Memory and orchestration services initialized');
        }).catch(err => {
            logger.warn('[Phase 2] Failed to initialize orchestration services (non-blocking):', err);
        });
    });

    startObservability();
}
