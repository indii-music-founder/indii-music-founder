import { visualizer } from 'rollup-plugin-visualizer';
/**
 * packages/renderer/vite.config.ts
 *
 * Renderer-only Vite config for browser dev mode (`npm run dev:web` on :4243).
 * The Electron desktop build still uses electron.vite.config.ts at the repo
 * root — keep these two files in sync for `resolve.alias` and any plugin
 * additions, otherwise web-only and desktop will drift.
 *
 * History: this file was missing on 2026-05-05 — `npm run dev:web` invoked
 * plain `vite --config electron.vite.config.ts`, which silently fell back to
 * repo root and served index.html for every request including /src/main.tsx.
 * That returned HTML where the browser expected a script module, producing a
 * spinner that never resolves because the entry never executed.
 */
import { defineConfig, type ResolvedConfig, type Plugin } from 'vite';
import type { Connect } from 'vite';
import { resolve } from 'path';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const repoRoot = resolve(__dirname, '..', '..');

const envSanitizerPlugin = (): Plugin => ({
    name: 'env-sanitizer',
    configResolved(config: ResolvedConfig) {
        const secrets = [
            'VITE_PINATA_SECRET',
            'VITE_PINATA_JWT',
            'VITE_DOCUSIGN_ACCESS_TOKEN',
            'VITE_NGROK_AUTHTOKEN',
            'VITE_PRINTFUL_API_KEY',
            'VITE_MEM0_API_KEY',
            'VITE_FIREBASE_APP_CHECK_DEBUG_TOKEN',
        ];
        for (const key of secrets) {
            if (key in config.env) {
                delete config.env[key];
            }
        }
        // ISSUE-765(d): any new Google API key (identifier, not a secret —
        // see CLAUDE.md §3.1) must be added here explicitly, or the AIza
        // sweep below silently strips it from every build.
        const whitelist = new Set([
            'VITE_FIREBASE_API_KEY',
            'VITE_GOOGLE_MAPS_API_KEY',
            'VITE_GOOGLE_MAPS_KEY',
            'VITE_GOOGLE_OAUTH_CLIENT_ID',
            'VITE_YOUTUBE_API_KEY',
        ]);
        for (const key of Object.keys(config.env)) {
            const val = config.env[key];
            if (typeof val === 'string' && val.includes('AIza') && !whitelist.has(key)) {
                delete config.env[key];
            }
        }
    }
});

const apiFallbackPlugin = (): Plugin => ({
    name: 'api-fallback',
    configureServer(server: { middlewares: Connect.Server }) {
        server.middlewares.use((req: Connect.IncomingMessage, res: import('node:http').ServerResponse, next: Connect.NextFunction) => {
            const url = req.url;
            if (url && (url === '/api' || url.startsWith('/api/') || url.startsWith('/api?'))) {
                res.statusCode = 404;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({
                    success: false,
                    error: {
                        code: 'NOT_FOUND',
                        message: `API endpoint ${url} not found on local dev server. Use Firebase emulator or local main process instead.`
                    }
                }));
                return;
            }
            next();
        });
    },
    configurePreviewServer(server: { middlewares: Connect.Server }) {
        server.middlewares.use((req: Connect.IncomingMessage, res: import('node:http').ServerResponse, next: Connect.NextFunction) => {
            const url = req.url;
            if (url && (url === '/api' || url.startsWith('/api/') || url.startsWith('/api?'))) {
                res.statusCode = 404;
                res.setHeader('Content-Type', 'application/json');
                res.end(JSON.stringify({
                    success: false,
                    error: {
                        code: 'NOT_FOUND',
                        message: `API endpoint ${url} not found on built preview server. Use Firebase hosting API routing in production.`
                    }
                }));
                return;
            }
            next();
        });
    }
});

export default defineConfig({
    root: __dirname,
    define: {
        'import.meta.env.VITE_BUILD_SHA': JSON.stringify(
            process.env.GITHUB_SHA || process.env.VITE_BUILD_SHA || 'development',
        ),
    },
    envDir: repoRoot,
    envPrefix: [
        'VITE_E2E',
        'VITE_FIREBASE_',
        'VITE_FCM_',
        'VITE_VERTEX_',
        'VITE_FUNCTIONS_',
        'VITE_USE_',
        'VITE_INGESTION_',
        'VITE_ENABLE_',
        'VITE_SHOW_',
        'VITE_SKIP_',
        'VITE_A0_',
        'VITE_APP_TARGET',
        'VITE_BOARDROOM_BROWSER_',
        'VITE_APP_VERSION',
        'VITE_RAG_',
        'VITE_ADMIN_PIN',
        'VITE_WALLETCONNECT_PROJECT_ID',
        'VITE_EXPOSE_',
        'VITE_GOOGLE_',
        'VITE_META_',
        'VITE_SPOTIFY_',
        'VITE_TIKTOK_',
        'VITE_YOUTUBE_',
        'VITE_SENTRY_',
        'VITE_DEBUG_SENTRY',
    ],
    plugins: [
        react(),
        tailwindcss(),
        visualizer({
            filename: resolve(repoRoot, 'dist/renderer/stats.html'),
            title: 'Indii Music Production Bundle Audit',
            template: 'treemap',
            gzipSize: true,
            brotliSize: true,
        }),
        envSanitizerPlugin(),
        apiFallbackPlugin()
    ],
    resolve: {
        alias: {
            '@': resolve(__dirname, 'src'),
            '@agents': resolve(repoRoot, 'agents'),
            '@shared': resolve(repoRoot, 'packages/shared/src'),
            '@indii/shared': resolve(repoRoot, 'packages/shared/src'),
            '@indii/video-compiler/fontAssets': resolve(repoRoot, 'packages/video-compiler/src/fontAssets.generated'),
            '@indii/video-compiler': resolve(repoRoot, 'packages/video-compiler/src'),
            'react': resolve(repoRoot, 'node_modules/react'),
            'react-dom': resolve(repoRoot, 'node_modules/react-dom'),
        },
    },
    server: {
        port: Number(process.env.PORT) || 4243,
        host: 'localhost',
        strictPort: true,
        fs: {
            allow: [repoRoot],
        },
        watch: {
            ignored: [
                '**/node_modules/**',
                '**/.git/**',
                '**/.agent/**',
                '**/dist/**',
                '**/artifacts/**',
            ],
        },
    },
    build: {
        modulePreload: {
            resolveDependencies(filename, deps) {
                return deps.filter(dep => {
                    const isHeavy = dep.includes('vendor-three') ||
                                    dep.includes('vendor-fabric') ||
                                    dep.includes('vendor-audio') ||
                                    dep.includes('vendor-recharts') ||
                                    dep.includes('vendor-video') ||
                                    dep.includes('vendor-pdfjs') ||
                                    dep.includes('vendor-tesseract') ||
                                    dep.includes('vendor-reactflow') ||
                                    dep.includes('vendor-yjs') ||
                                    dep.includes('vendor-driver') ||
                                    dep.includes('vendor-virtuoso') ||
                                    dep.includes('vendor-firebase-messaging');
                    return !isHeavy;
                });
            }
        },
        outDir: resolve(repoRoot, 'dist/renderer'),
        sourcemap: true,
        chunkSizeWarningLimit: 1000, // ISSUE-1202: lowered from 2500 — 1000KB is the realistic threshold for a production web app
        // ISSUE-548: Strip console.log/debug/info and debugger statements in production.
        // Agent system prompt strings ("You are a ...") are functional feature code,
        // not accidental leakage — they are intentionally client-side for offline use.
        // Stripping console output removes runtime state exposure without breaking features.
        minify: 'esbuild',
        // esbuild drop options are passed via the vite esbuild config at top level
        // (kept here for documentation; actual drop config lives below)
        rollupOptions: {
            external: [
                                                'fs',
                'path',
                'child_process',
                'util'
            ],
            input: {
                index: resolve(__dirname, 'index.html'),
            },
            output: {
                // Do not hoist transitive imports into the entry chunk. With the
                // default (true), the entry statically imports every transitive
                // dependency of every lazy chunk it references (e.g. ProjectService
                // → video module → recharts/video.js/three), forcing the browser to
                // fetch and execute ~640KB of vendor code on the login page.
                hoistTransitiveImports: false,
                manualChunks(id) {
                    // Vite's dynamic-import preload helper is shared by every chunk
                    // that uses import(). Give it its own tiny chunk so the 1MB
                    // vendor-three chunk is not pulled into the graph of every
                    // lazy-loading chunk.
                    if (id.includes('vite/preload-helper')) {
                        return 'vendor-preload-helper';
                    }
                    const m = id.match(/[\\/]node_modules[\\/](?:\.pnpm[\\/](?:@[^\\/]+\+)?[^\\/]+[\\/]node_modules[\\/])?(@[^\\/]+[\\/][^\\/]+|[^\\/]+)/);
                    if (!m) return undefined;
                    const pkg = m[1];

                    if (pkg === 'three' || pkg.startsWith('@react-three/')) {
                        return 'vendor-three';
                    }
                    if (pkg === 'fabric') {
                        return 'vendor-fabric';
                    }
                    if (pkg === 'wavesurfer.js' || pkg === 'wavesurfer' || pkg === 'essentia.js' || pkg.startsWith('essentia')) {
                        return 'vendor-audio';
                    }
                    if (pkg === 'recharts' || pkg.startsWith('d3-')) {
                        return 'vendor-recharts';
                    }
                    if (pkg === 'framer-motion' || pkg === 'motion') {
                        return 'vendor-motion';
                    }
                    // Firebase Messaging is only needed at runtime when a user opts into
                    // web push (getFirebaseMessaging()). Carve it out of the eager
                    // vendor-firebase chunk so the ~200KB FCM module is fetched
                    // lazily, not on the startup critical path.
                    if (pkg === '@firebase/messaging' || pkg === '@firebase/messaging-compat') {
                        return 'vendor-firebase-messaging';
                    }
                    if (pkg === 'firebase' && id.includes('/messaging/')) {
                        return 'vendor-firebase-messaging';
                    }
                    if (pkg === 'firebase' || pkg.startsWith('@firebase/')) {
                        return 'vendor-firebase';
                    }
                    if (pkg === 'video.js' || pkg.startsWith('@videojs/') || pkg.startsWith('videojs-')) {
                        return 'vendor-video';
                    }
                    if (pkg === 'lucide-react') {
                        return 'vendor-lucide';
                    }
                    if (pkg === 'pdfjs-dist') {
                        return 'vendor-pdfjs';
                    }
                    if (pkg === 'tesseract.js' || pkg.startsWith('tesseract.js-')) {
                        return 'vendor-tesseract';
                    }
                    if (pkg === 'reactflow' || pkg.startsWith('@reactflow/')) {
                        return 'vendor-reactflow';
                    }
                    if (pkg === 'yjs' || pkg === 'y-websocket' || pkg === 'y-protocols') {
                        return 'vendor-yjs';
                    }
                    // Internationalization (i18n)
                    if (pkg === 'i18next' || pkg === 'react-i18next' || pkg.startsWith('i18next-')) {
                        return 'vendor-i18n';
                    }
                    // UI Utilities & Primitives
                    // Shared babel helpers (extends etc.) are imported by many lazy
                    // chunks; keep them out of the heavy vendor-video chunk.
                    if (pkg === '@babel/runtime') {
                        return 'vendor-babel-runtime';
                    }
                    if (
                        pkg === 'tailwind-merge' ||
                        pkg === 'clsx' ||
                        pkg === 'classnames' ||
                        pkg.startsWith('@radix-ui/') ||
                        pkg === 'zod' ||
                        pkg === 'zod-to-json-schema' ||
                        pkg === 'zustand'
                    ) {
                        return 'vendor-ui';
                    }
                    // Lazy-only UI libs: only lazy chunks import these, so they get
                    // their own chunks instead of riding the eagerly-loaded
                    // vendor-ui bundle (which is on the critical path).
                    if (pkg === 'driver.js') {
                        return 'vendor-driver';
                    }
                    if (pkg === 'react-virtuoso') {
                        return 'vendor-virtuoso';
                    }
                    if (
                        pkg === 'react' ||
                        pkg === 'react-dom' ||
                        pkg === 'react-router' ||
                        pkg === 'react-router-dom' ||
                        pkg === '@remix-run/router' ||
                        pkg === 'scheduler' ||
                        pkg === 'react-is' ||
                        // prop-types (react-dropzone, others) is a leaf in production builds. Unassigned,
                        // rollup parked it in vendor-three, so Files downloaded three.js and recharts
                        // on every visit (ISSUE-1753).
                        pkg === 'prop-types'
                    ) {
                        return 'vendor-react';
                    }
                    return undefined;
                }
            }
        },
    },
    // ISSUE-548: Strip console/debugger statements in production (top-level esbuild option).
    esbuild: {
        drop: ['console', 'debugger'],
    },
    test: {
        environment: 'jsdom',
        setupFiles: [resolve(__dirname, 'src/test/setup.ts')],
        globals: true,
        clearMocks: true,
        restoreMocks: true,
        environmentOptions: {
            url: 'http://localhost/'
        }
    }
});
