// Polyfill: crypto.randomUUID is unavailable in non-secure contexts (HTTP IP addresses).
// The app may be accessed via http://192.168.x.x:4243 from phones on the local network.
// This polyfill uses crypto.getRandomValues which IS available in non-secure contexts.
if (typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function') {
    crypto.randomUUID = function randomUUID(): `${string}-${string}-${string}-${string}-${string}` {
        const bytes = new Uint8Array(16);
        crypto.getRandomValues(bytes);
        bytes[6] = (bytes[6]! & 0x0f) | 0x40; // Version 4
        bytes[8] = (bytes[8]! & 0x3f) | 0x80; // Variant 10
        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
    };
}

import { logger } from '@/utils/logger';
import { renderStartupFallback } from '@/startupFallback';
import { shouldStartOnSignInForm } from '@/core/startup/signInFastPath';
import { isBrowserSupported, renderUnsupportedBrowserNotice } from '@/core/startup/browserSupport';
import { isFirebaseE2EMockEnabled } from '@/utils/e2eMode';
import { INDII_BRAND_TITLE } from '@shared/brand';
import '@/index.css';

logger.debug("indii.music");
document.title = INDII_BRAND_TITLE;

if (!isBrowserSupported()) {
    // The rest of the app cannot load in this browser (core/startup/browserSupport).
    renderUnsupportedBrowserNotice();
} else {
    // A signed-out visitor who will only see the sign-in form gets the form alone,
    // and the Studio downloads behind it (core/startup/bootSignIn). Everyone else,
    // including anyone this browser remembers as signed in, starts the Studio at once.
    shouldStartOnSignInForm(isFirebaseE2EMockEnabled)
        .then((signInForm) => signInForm
            ? import('@/core/startup/bootSignIn').then(({ bootSignIn }) => bootSignIn())
            : import('@/core/startup/bootStudio').then(({ bootStudio }) => bootStudio()))
        .catch((fatalError: unknown) => {
            // LAST RESORT: the startup code itself failed to load (network, import chain break).
            logger.error('[FATAL] Startup failed:', fatalError);
            const reason = fatalError instanceof Error ? fatalError.message : 'Unknown startup error';
            renderStartupFallback(`Something went wrong during startup. ${reason}`);
        });
}

// Disable Default Drag-and-Drop (HEY Audit Hardening)
// Prevents the app from navigating to dropped files (potential RCE)
document.addEventListener('dragover', (event) => event.preventDefault());
document.addEventListener('drop', (event) => {
    event.preventDefault();
});
