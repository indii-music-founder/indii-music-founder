import React from 'react';
import ReactDOM from 'react-dom/client';
import LoginForm from '@/core/components/auth/LoginForm';
import { ErrorBoundary } from '@/core/components/ErrorBoundary';
import { loadLoginAuthStore, onSignedIn, startStandaloneLogin } from '@/core/components/auth/loginAuthBridge';
import { FirstScreenMarker } from '@/core/startup/FirstScreenMarker';
import { afterFirstScreen } from '@/core/startup/firstScreen';
import { startObservability } from '@/core/startup/observability';
import { initSentry } from '@/services/observability/SentryService';
import { renderStartupFallback } from '@/startupFallback';
import { logger } from '@/utils/logger';

const loadStudio = () => import('@/core/startup/bootStudio');

/**
 * Startup for a visitor who will only see the sign-in form
 * (`signInFastPath.shouldStartOnSignInForm`): draws the form alone, then
 * downloads the Studio while the visitor types, and starts it once they are
 * signed in. The form is the same component the full app shows; it reaches the
 * store through `loginAuthBridge`, loading it on the first button press if the
 * preload has not finished.
 */
export function bootSignIn(): void {
    try {
        initSentry();
    } catch (error: unknown) {
        logger.warn('[Startup] Sentry initialization failed (non-blocking):', error);
    }

    startStandaloneLogin();
    const root = ReactDOM.createRoot(document.getElementById('root')!);
    root.render(
        <React.StrictMode>
            <ErrorBoundary>
                <LoginForm />
                <FirstScreenMarker />
            </ErrorBoundary>
        </React.StrictMode>,
    );
    requestAnimationFrame(() => document.getElementById('boot-splash')?.remove());

    // Once the form is on screen: the Studio, so that signing in does not wait for it.
    afterFirstScreen(() => {
        startObservability();
        loadLoginAuthStore().catch((error: unknown) => {
            logger.warn('[Startup] Preloading sign-in services failed; the Sign In button will retry.', error);
        });
        loadStudio().catch((error: unknown) => {
            logger.warn('[Startup] Preloading the Studio failed; it will load after sign-in.', error);
        });
    });

    const stop = onSignedIn(() => {
        stop();
        void (async () => {
            try {
                // The auth listener the Studio starts reports the new session; until it
                // does, the Studio shows its loading screen, not the sign-in form again.
                (await loadLoginAuthStore()).setState({ authLoading: true });
                const { bootStudio } = await loadStudio();
                root.unmount();
                bootStudio();
            } catch (error: unknown) {
                logger.error('[Startup] The Studio failed to load after sign-in:', error);
                const reason = error instanceof Error ? error.message : 'Unknown startup error';
                renderStartupFallback(`Signed in, but the Studio could not load. ${reason}`);
            }
        })();
    });
}
