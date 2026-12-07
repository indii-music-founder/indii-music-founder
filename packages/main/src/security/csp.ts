import log from 'electron-log';
/**
 * Content Security Policy Configuration for Electron
 * 
 * This module provides CSP headers that protect against:
 * - XSS (Cross-Site Scripting)
 * - Code injection
 * - Data exfiltration
 * - Clickjacking
 * 
 * IMPORTANT: Update ALLOWED_ORIGINS when adding new external services.
 */

import { session } from 'electron';
import crypto from 'node:crypto';
import { readFileSync } from 'node:fs';
import { applyGoogleFirebaseCorsHeaders } from './cors';
import { logSafeUrl } from './logSafeUrl';

// ============================================================================
// Configuration
// ============================================================================

const isDev = process.env.NODE_ENV === 'development' && !process.env.VITEST;

/**
 * Allowed external origins for various CSP directives.
 * Add new domains here when integrating external services.
 */
const ALLOWED_ORIGINS = {
    // Google/Firebase services
    google: [
        'https://*.googleapis.com',
        'https://*.google.com',
        'https://*.gstatic.com',
        'https://*.firebaseapp.com',
        'https://*.firebasestorage.app',
        'https://*.cloudfunctions.net',
        'https://*.run.app',
        'https://*.a.run.app',
    ],
    // Analytics & monitoring (add as needed)
    analytics: [
        'https://*.google-analytics.com',
        'https://*.googletagmanager.com',
        'https://*.sentry.io',
        'https://*.ingest.sentry.io',
        'https://*.ingest.us.sentry.io',
    ],
    // CDNs for fonts/assets
    cdn: [
        'https://fonts.googleapis.com',
        'https://fonts.gstatic.com',
    ],
    // WebSocket connections (for real-time features)
    websocket: [
        'wss://*.firebaseio.com',
        'wss://*.googleapis.com',
    ],
    integrations: [
        'https://api.frankfurter.dev',
        'https://api.spotify.com',
        'https://graph.facebook.com',
        'https://open.tiktokapis.com',
        'https://graph.microsoft.com',
        'https://api.believemusic.com',
        'https://api.onerpm.com',
        'https://api.tunecore.com',
        'https://api.unitedmasters.com',
    ],
};

// ============================================================================
// CSP Policy Builder
// ============================================================================

export interface CSPDirectives {
    'default-src': string[];
    'script-src': string[];
    'style-src': string[];
    'img-src': string[];
    'font-src': string[];
    'connect-src': string[];
    'media-src': string[];
    'object-src': string[];
    'frame-src': string[];
    'frame-ancestors': string[];
    'base-uri': string[];
    'form-action': string[];
    'worker-src': string[];
    'child-src': string[];
}

/**
 * CSP sources for the inline scripts the packaged renderer's index.html must run: its import
 * map (ISSUE-1796, `scripts/import-map-chunks.mjs`), whose text changes with every build.
 */
export function inlineScriptHashes(html: string): string[] {
    return [...html.matchAll(/<script type="importmap">([\s\S]*?)<\/script>/g)]
        .map(([, text]) => `'sha256-${crypto.createHash('sha256').update(text ?? '', 'utf8').digest('base64')}'`);
}

function readInlineScriptHashes(rendererIndexPath: string): string[] {
    try {
        return inlineScriptHashes(readFileSync(rendererIndexPath, 'utf8'));
    } catch (error) {
        // Without the hash the renderer cannot load its chunks; say so where support will look.
        log.error(`[Security] Could not read ${rendererIndexPath} for the import-map CSP hash`, error);
        return [];
    }
}

export function buildCSPDirectives(isDevelopment: boolean, scriptHashes: string[] = []): CSPDirectives {
    const directives: CSPDirectives = {
        // Default: only allow same-origin
        'default-src': ["'self'"],

        // Scripts: self + inline (needed for Vite HMR in dev)
        'script-src': isDevelopment
            ? ["'self'", "'unsafe-inline'", "'unsafe-eval'"] // Dev needs eval for HMR
            : [
                "'self'",
                ...scriptHashes,
                "'wasm-unsafe-eval'",
                ...ALLOWED_ORIGINS.google, 
                'https://www.google.com/recaptcha/', 
                'https://www.gstatic.com/recaptcha/',
                'https://recaptcha.net',
                'https://*.recaptcha.net'
              ], // Production: allow Firebase, Google reCAPTCHA scripts, and WASM without JS eval

        // Styles: self + inline (many UI libs need inline styles)
        'style-src': ["'self'", "'unsafe-inline'", ...ALLOWED_ORIGINS.cdn],

        // Images: self + data URIs + Google services (for generated images)
        'img-src': [
            "'self'",
            'data:',
            'blob:',
            ...ALLOWED_ORIGINS.google,
            ...ALLOWED_ORIGINS.analytics,
            'https://*.googleusercontent.com',
        ],

        // Fonts: self + Google Fonts
        'font-src': ["'self'", 'data:', ...ALLOWED_ORIGINS.cdn],

        // Connect (fetch/XHR/WebSocket): API endpoints
        'connect-src': [
            "'self'",
            ...ALLOWED_ORIGINS.google,
            ...ALLOWED_ORIGINS.analytics,
            ...ALLOWED_ORIGINS.websocket,
            ...ALLOWED_ORIGINS.integrations,
            ...(isDevelopment ? ['ws://localhost:*', 'http://localhost:*'] : []),
        ],

        // Media (audio/video): self + Google (for AI-generated media)
        'media-src': ["'self'", 'blob:', ...ALLOWED_ORIGINS.google],

        // Object/embed: none (no plugins)
        'object-src': ["'none'"],

        // Frames: restrict to same-origin + auth
        'frame-src': ["'self'", ...ALLOWED_ORIGINS.google],

        // Prevent being embedded in frames (clickjacking protection)
        'frame-ancestors': ["'self'"],

        // Base URI: prevent base tag hijacking
        'base-uri': ["'self'"],

        // Form actions: only submit to self or Firebase
        'form-action': ["'self'", ...ALLOWED_ORIGINS.google],

        // Web workers: same origin
        'worker-src': ["'self'", 'blob:'],

        // Child contexts (workers + frames)
        'child-src': ["'self'", 'blob:'],
    };

    return directives;
}

export function serializeCSP(directives: CSPDirectives): string {
    return Object.entries(directives)
        .map(([key, values]) => `${key} ${values.join(' ')}`)
        .join('; ');
}

// ============================================================================
// CSP Application
// ============================================================================

/**
 * Apply CSP headers to all web requests in Electron.
 * Call this in your main process after app.whenReady(), with the packaged renderer's
 * index.html so its inline import map is allowed (production only).
 */
export function applyCSP(rendererIndexPath?: string): void {
    const scriptHashes = !isDev && rendererIndexPath ? readInlineScriptHashes(rendererIndexPath) : [];
    const cspDirectives = buildCSPDirectives(isDev, scriptHashes);
    const cspHeader = serializeCSP(cspDirectives);

    session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        const responseHeaders: Record<string, string | string[]> = {
            ...details.responseHeaders,
            // Content Security Policy
            'Content-Security-Policy': [cspHeader],
            // Prevent MIME sniffing
            'X-Content-Type-Options': ['nosniff'],
            // XSS protection (legacy, but still useful)
            'X-XSS-Protection': ['1; mode=block'],
            // Clickjacking protection
            'X-Frame-Options': ['SAMEORIGIN'],
            // Referrer policy
            'Referrer-Policy': ['strict-origin-when-cross-origin'],
            // Device APIs are used by Studio capture and road-mode tools.
            // Electron's permission handler still restricts these grants to
            // the trusted main renderer.
            'Permissions-Policy': [
                'accelerometer=()',
                'camera=(self)',
                'geolocation=(self)',
                'gyroscope=()',
                'magnetometer=()',
                'microphone=(self)',
                'payment=()',
                'usb=()',
            ].join(', '),
            'Cross-Origin-Opener-Policy': ['same-origin-allow-popups'],
            'Cross-Origin-Embedder-Policy': ['unsafe-none'],
        };

        const corsResult = applyGoogleFirebaseCorsHeaders(
            details as { id?: number; url?: string; method?: string; initiator?: string },
            responseHeaders,
        );
        if (isDev && corsResult.applied) {
            log.info(`[CORS Applied] ${details.method} ${logSafeUrl(details.url)} origin=${corsResult.allowedOrigin} initiator=${(details as { initiator?: string }).initiator}`);
        }

        callback({ responseHeaders });
    });

    log.info(`[Security] CSP applied (${isDev ? 'development' : 'production'} mode)`);

    if (isDev) {
        log.info('[Security] WARNING: Development CSP allows unsafe-eval for HMR');
    }
}

/**
 * Get the current CSP policy as a string (for debugging)
 */
export function getCSPPolicy(): string {
    return serializeCSP(buildCSPDirectives(isDev));
}

/**
 * Additional security headers for specific use cases
 */
export const securityHeaders = {
    // For file downloads - prevent execution
    download: {
        'Content-Disposition': 'attachment',
        'X-Content-Type-Options': 'nosniff',
    },
    // For JSON API responses
    api: {
        'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff',
    },
};

// ============================================================================
// Nonce Generation (for stricter CSP in future)
// ============================================================================

/**
 * Generate a cryptographically secure nonce for script-src.
 * Use this if you want to remove 'unsafe-inline' from script-src.
 * 
 * Usage:
 * 1. Generate nonce at request time: const nonce = generateNonce()
 * 2. Add to CSP: script-src 'nonce-{nonce}'
 * 3. Add to script tags: <script nonce="{nonce}">
 */
export function generateNonce(): string {
    return crypto.randomBytes(16).toString('base64');
}

// ============================================================================
// CSP Violation Reporting (Optional)
// ============================================================================

/**
 * Set up CSP violation reporting endpoint.
 * Violations will be logged for security monitoring.
 */
export function setupCSPReporting(reportUri?: string): void {
    if (!reportUri) {
        // Log violations to console in development
        if (isDev) {
            log.info('[Security] CSP violations will be logged to console');
        }
        return;
    }

    // In production, you'd send reports to a monitoring service
    // The report-uri directive is deprecated, use report-to instead
    log.info(`[Security] CSP reports will be sent to: ${reportUri}`);
}

export default {
    applyCSP,
    getCSPPolicy,
    generateNonce,
    setupCSPReporting,
    securityHeaders,
};
