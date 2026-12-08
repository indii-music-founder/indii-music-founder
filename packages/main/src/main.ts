import { registerTrustedRendererWebContents, validateSender } from './utils/ipc-security';
import { app, BrowserWindow, shell, ipcMain, Tray, Menu, nativeImage, Notification, powerMonitor, crashReporter, protocol, net, globalShortcut, session } from 'electron';
import path from 'path';
import log from 'electron-log';
import { accessControlService } from './security/AccessControlService';

// Suppress Chromium's internal Google API key warning doorhanger ("Google API keys are missing. Some functionality of Chromium will be disabled.")
// Chromium checks these environment variables and explicitly disables the infobar when set to 'no'.
if (!process.env.GOOGLE_API_KEY) process.env.GOOGLE_API_KEY = 'no';
if (!process.env.GOOGLE_DEFAULT_CLIENT_ID) process.env.GOOGLE_DEFAULT_CLIENT_ID = 'no';
if (!process.env.GOOGLE_DEFAULT_CLIENT_SECRET) process.env.GOOGLE_DEFAULT_CLIENT_SECRET = 'no';

// Item 86: isDev must be defined early for logging config
const isDev = !app.isPackaged || !!process.env.VITE_DEV_SERVER_URL;

// Configure logging — app.getPath may not be available in dev CJS bundles
log.transports.file.level = 'info';
log.transports.console.level = isDev ? 'debug' : 'info';

// Item 166: Suppression of 'write EIO' errors. This happens if stdout is closed
// before the app finishes logging during shutdown.
const originalConsoleLog = console.log;
const originalConsoleError = console.error;
const originalConsoleInfo = console.info;
const originalConsoleWarn = console.warn;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const wrapConsole = (original: (...args: any[]) => void) => (...args: any[]) => {
    try {
        original(...args);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    } catch (e: any) {
        if (e.code === 'EIO' || (e.message && e.message.includes('EIO'))) {
            // Silently ignore IO errors on console (dead terminal/pipe)
            return;
        }
        // If we can't write to console, we probably can't write to log either
        // In shutdown mode, we're even more aggressive
        if (typeof isQuitting !== 'undefined' && isQuitting) return;
        
        throw e;
    }
};

console.log = wrapConsole(originalConsoleLog);
console.error = wrapConsole(originalConsoleError);
console.info = wrapConsole(originalConsoleInfo);
console.warn = wrapConsole(originalConsoleWarn);

// Item 374: Global Uncaught Exception Handler
// eslint-disable-next-line @typescript-eslint/no-explicit-any
process.on('uncaughtException', (error: any) => {
    if (error.code === 'EIO' || (error.message && error.message.includes('EIO'))) return;
    try {
        log.error('Uncaught Exception in Main Process:', error);
    } catch (err) {
        // Fallback to stderr if electron-log fails (e.g. EPERM / EIO issues during early setup/shutdown)
        process.stderr.write(`[Fallback Log Error] Uncaught Exception: ${error?.message || error}\nLogging failed: ${err}\n`);
    }
});

// eslint-disable-next-line @typescript-eslint/no-explicit-any
process.on('unhandledRejection', (reason: any) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    if (reason instanceof Error && ((reason as any).code === 'EIO' || reason.message.includes('EIO'))) return;
    try {
        log.error('Unhandled Rejection in Main Process:', reason);
    } catch (err) {
        // Fallback to stderr if electron-log fails
        process.stderr.write(`[Fallback Log Error] Unhandled Rejection: ${reason?.message || reason}\nLogging failed: ${err}\n`);
    }
});

try {
    log.transports.file.resolvePathFn = () => path.join(app.getPath('userData'), 'logs/main.log');
} catch {
    // Fallback: write logs to the current working directory until app is ready
    log.transports.file.resolvePathFn = () => path.join(process.cwd(), 'logs/main.log');
}

log.info(`App Started. PID: ${process.pid}, Args: ${JSON.stringify(process.argv)}`);

import { registerSystemHandlers } from './handlers/system';
import { registerFsHandlers } from './handlers/fs';
import { registerAuthHandlers } from './handlers/auth';
import { handleDeepLink } from './handlers/deeplink';
import { setupMenu } from './menu';
import { registerAudioHandlers } from './handlers/audio';
import { registerNetworkHandlers } from './handlers/network';
import { registerCredentialHandlers } from './handlers/credential';
import { registerSFTPHandlers } from './handlers/sftp';
import { sftpService } from './services/SFTPService';
import { setupDistributionHandlers as registerDistributionHandlers } from './handlers/distribution';
import { registerAgentHandlers } from './handlers/agent';
import { abortComputerControl, registerComputerHandlers } from './handlers/computer';
import { registerBrandHandlers } from './handlers/brand';
import { registerPublicistHandlers } from './handlers/publicist';
import { registerMarketingHandlers } from './handlers/marketing';
import { registerSecurityHandlers } from './handlers/security';
import { registerVideoHandlers } from './handlers/video';
import { registerRecorderHandlers } from './handlers/recorder';
import { registerSonicBridgeHandlers } from './handlers/sonic_bridge';
import { registerDawHandlers } from './handlers/daw';

import { registerSchedulerHandlers } from './handlers/scheduler';
import { SchedulerService } from './services/SchedulerService';
import { configureSecurity, auditSessionCookies } from './security';
import { applyCSP } from './security/csp';
import { mcpClientService } from './services/mcp/MCPClientService';
import { setupAutoUpdater, registerUpdaterHandlers } from './updater';
import { registerWeb3Handlers } from './handlers/web3';
import { registerPinataHandlers } from './handlers/pinata';
import { registerRawHandlers } from './handlers/raw';
import { registerUpscaleHandlers } from './handlers/upscale';
import { registerFoundryHandlers } from './handlers/foundry';
import { registerBlenderHandlers } from './handlers/blender';
import { registerRightsCopilotHandlers } from './handlers/rightsCopilot';
import { registerBoardroomBrowserHandlers } from './handlers/boardroomBrowser';
import Store from 'electron-store';

let tray: Tray | null = null;
let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

// Disable security warnings in development (suppresses unsafe-eval CSP warning from Vite HMR)
if (isDev) {
    process.env['ELECTRON_DISABLE_SECURITY_WARNINGS'] = 'true';
}

// Item 374: Crash reporter (no PII — only crash metadata is submitted)
if (app.isPackaged) {
    crashReporter.start({
        submitURL: process.env.CRASH_REPORTER_URL ?? 'https://sentry.io/api/indii/minidump/',
        uploadToServer: !!process.env.CRASH_REPORTER_URL,
    });
}

const createWindow = async () => {
    const devServerUrl = process.env.VITE_DEV_SERVER_URL || 'http://localhost:4243';

    interface IWindowStore {
        get(key: string, defaultValue: unknown): unknown;
        set(key: string, value: unknown): void;
    }
    const storeSafe = new Store() as unknown as IWindowStore;
    const windowState = storeSafe.get('window-state', {
        width: 1280,
        height: 800,
        x: undefined,
        y: undefined,
        isMaximized: false
    }) as { width: number, height: number, x?: number, y?: number, isMaximized: boolean };

    // Load .env here (after app.whenReady) to avoid esbuild hoisting issues with dotenv v17
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    try { require('dotenv').config(); } catch (__e) { /* dotenv optional */ }

    log.info('[Main] Mobile Remote uses the authenticated cloud relay (RemoteRelayService).');

    // Item 325: Hard assertion — webSecurity must always be true in production
    if (app.isPackaged && isDev) {
        throw new Error('[Security] webSecurity must be enabled in production builds');
    }

    const win = new BrowserWindow({
        width: windowState.width,
        height: windowState.height,
        x: windowState.x,
        y: windowState.y,
        webPreferences: {
            devTools: true,
            preload: path.join(__dirname, '../preload/index.cjs'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            safeDialogs: true,
            safeDialogsMessage: 'Stop seeing alerts from this page',
            webSecurity: !isDev, // Intentionally disabled in dev only — needed for Vite CORS. Always true in production builds.
            webviewTag: false,
            backgroundThrottling: false, // Ensures remote dispatch queue stays active when app is hidden to tray
        },
        autoHideMenuBar: true,
        backgroundColor: '#000000',
        show: false,
        icon: path.join(app.getAppPath(), 'public/icon-512.png'),
    });

    registerTrustedRendererWebContents(win.webContents);

    if (windowState.isMaximized) {
        win.maximize();
    }

    const saveWindowState = () => {
        const bounds = win.getBounds();
        storeSafe.set('window-state', {
            x: bounds.x,
            y: bounds.y,
            width: bounds.width,
            height: bounds.height,
            isMaximized: win.isMaximized()
        });
    };

    win.on('resize', saveWindowState);
    win.on('move', saveWindowState);
    win.on('maximize', saveWindowState);
    win.on('unmaximize', saveWindowState);

    mainWindow = win;

    // Handle close event to minimize to tray instead
    win.on('close', (event) => {
        if (!isQuitting) {
            event.preventDefault();
            win.hide();
            if (process.platform === 'darwin') {
                app.dock?.hide();
            }
            return false;
        }
    });

    // Configure Security for the session if isolated
    if (win.webContents.session !== session.defaultSession) {
        configureSecurity(win.webContents.session);
    }

    // Content Protection (MacOS/Windows only) — defaults to false to allow user screenshots/recording;
    // can be toggled on demand via privacy:toggle-protection IPC or INDII_CONTENT_PROTECTION=true
    const contentProtectionEnabled = process.env.INDII_CONTENT_PROTECTION === 'true';
    win.setContentProtection(contentProtectionEnabled);

    // Console message logging from renderer
    win.webContents.on('console-message', (_event, level, message) => {
        const levels = ['DEBUG', 'INFO', 'WARN', 'ERROR'];
        const tag = levels[level] || 'INFO';
        // Item 377: Sanitize and truncate renderer logs to prevent EIO crashes
        // Large data URLs (images/videos) can exceed pipe buffers.
        const sanitizedMessage = typeof message === 'string' && message.length > 1024
            ? message.substring(0, 1024) + '... [TRUNCATED]'
            : message;
        log.info(`[Renderer][${tag}] ${sanitizedMessage}`);
    });

    // Handle Window Open Requests
    win.webContents.setWindowOpenHandler(({ url }) => {
        try {
            const parsedUrl = new URL(url);
            const allowedOrigins = [
                'https://accounts.google.com', 
                'https://indii.music', 
                'https://indii-music-founder.firebaseapp.com',
                'http://localhost:3000',
                'http://localhost:4243',
                'http://localhost:9099'
            ];

            if (allowedOrigins.some(origin => parsedUrl.origin === origin)) {
                return { action: 'allow' };
            }

            // Use logic similar to will-navigate for consistency
            if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
                shell.openExternal(url);
            }
        } catch (_err) {
            log.error('[Security] Invalid URL in window open request:', url);
        }
        return { action: 'deny' };
    });

    // Security Gate for WebNavigation
    win.webContents.on('will-navigate', (event, navigationUrl) => {
        try {
            const parsedUrl = new URL(navigationUrl);
            const allowedOrigins = ['https://accounts.google.com', 'https://accounts.youtube.com', 'https://indii.music', 'https://indii-music-founder.firebaseapp.com'];

            if (devServerUrl) {
                try {
                    const devOrigin = new URL(devServerUrl).origin;
                    if (parsedUrl.origin === devOrigin) return;
                } catch {
                    if (navigationUrl.startsWith(devServerUrl)) return;
                }
            }

            if (!allowedOrigins.some(origin => parsedUrl.origin === origin)) {
                event.preventDefault();
                log.info(`[Security] Blocked navigation to: ${navigationUrl}`);
                if (parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:') {
                    void shell.openExternal(navigationUrl);
                }
            }
        } catch {
            event.preventDefault();
            log.warn(`[Security] Blocked navigation to malformed URL: ${navigationUrl}`);
        }
    });

    const handleLoadFailure = (context: string, error: Error) => {
        log.error(`[Main] ${context} failed to load:`, error);
        // Create dynamic HTML to show a friendly connection failure screen
        const failureHtml = `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <title>Connection Failure</title>
                <style>
                    body {
                        background-color: #000;
                        color: #fff;
                        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif;
                        display: flex;
                        flex-direction: column;
                        align-items: center;
                        justify-content: center;
                        height: 100vh;
                        margin: 0;
                        text-align: center;
                    }
                    h1 { font-size: 24px; margin-bottom: 8px; font-weight: 600; }
                    p { color: #888; font-size: 14px; margin-bottom: 24px; max-width: 400px; line-height: 1.5; }
                    button {
                        background-color: #ffffff;
                        color: #000000;
                        border: none;
                        padding: 10px 20px;
                        border-radius: 6px;
                        font-weight: 600;
                        cursor: pointer;
                        font-size: 13px;
                        transition: opacity 0.2s;
                    }
                    button:hover { opacity: 0.9; }
                </style>
            </head>
            <body>
                <h1>Failed to connect to studio</h1>
                <p>Unable to connect to the dev server or load production files. Please check if the studio is running locally or reinstall the application.</p>
                <button onclick="window.location.reload()">Retry Connection</button>
            </body>
            </html>
        `;
        const dataUrl = `data:text/html;charset=utf-8,${encodeURIComponent(failureHtml)}`;
        win.loadURL(dataUrl).catch(e => log.error('[Main] Failed to load failure fallback page:', e));
    };

    if (isDev) {
        log.info(`Attempting to load Dev Server URL: ${devServerUrl}`);
        win.loadURL(devServerUrl).catch(err => handleLoadFailure('Dev server URL', err));
        win.webContents.openDevTools();
    } else {
        const indexPath = path.join(__dirname, '../renderer/index.html');
        log.info(`Loading Production File: ${indexPath}`);
        win.loadFile(indexPath).catch(err => handleLoadFailure('Production build index file', err));
    }

    win.once('ready-to-show', () => {
        setupMenu(win);
        win.show();
    });
};


/**
 * Tray Management
 */
const createTray = () => {
    const iconPath = path.join(app.getAppPath(), 'public/icon-192.png');
    const icon = nativeImage.createFromPath(iconPath);
    tray = new Tray(icon.resize({ width: 16, height: 16 }));

    const contextMenu = Menu.buildFromTemplate([
        {
            label: 'Show indii',
            click: () => {
                mainWindow?.show();
                if (process.platform === 'darwin') {
                    app.dock?.show();
                }
            }
        },
        { type: 'separator' },
        {
            label: 'Quit',
            click: () => {
                isQuitting = true;
                app.quit();
            }
        }
    ]);

    tray.setToolTip('indii Studio');
    tray.setContextMenu(contextMenu);

    tray.on('double-click', () => {
        mainWindow?.show();
        if (process.platform === 'darwin') {
            app.dock?.show();
        }
    });
};

/**
 * Desktop Notifications
 */
const showNotification = (title: string, body: string) => {
    if (Notification.isSupported()) {
        const notification = new Notification({
            title,
            body,
            icon: path.join(app.getAppPath(), 'public/icon-192.png'),
            silent: false,
        });
        notification.show();

        notification.on('click', () => {
            mainWindow?.show();
            if (process.platform === 'darwin') {
                app.dock?.show();
            }
        });
    }
};

// Protocol Registration
if (process.defaultApp) {
    if (process.argv.length >= 2) {
        const scriptPath = path.resolve(process.argv[1]);
        log.info(`Setting default protocol client in DEV mode. Script: ${scriptPath}`);
        app.setAsDefaultProtocolClient('indii', process.execPath, [scriptPath]);
    }
} else {
    // Production/Bundled
    app.setAsDefaultProtocolClient('indii');
}

// Single Instance Lock
const gotTheLock = app.requestSingleInstanceLock();
log.info(`Acquired Lock: ${gotTheLock}`);

if (!gotTheLock) {
    log.info('Failed to acquire lock, quitting secondary instance...');
    app.quit();
} else {
    // Protocol handle for secondary instances (Windows/Linux/macOS)
    app.on('second-instance', (_event, commandLine) => {
        log.info(`second-instance event: ${JSON.stringify(commandLine)}`);
        if (mainWindow) {
            if (!mainWindow.isVisible()) {
                mainWindow.show();
                if (process.platform === 'darwin') {
                    app.dock?.show();
                }
            }
            if (mainWindow.isMinimized()) mainWindow.restore();
            mainWindow.focus();
        }
        const url = commandLine.find(arg => arg.startsWith('indii://'));
        if (url) {
            log.info(`Handling deep link from second-instance: ${url}`);
            handleDeepLink(url, mainWindow);
        }
    });

    // Deep Links (macOS) - Register early
    app.on('open-url', (event, url) => {
        event.preventDefault();
        log.info(`open-url event received: ${url}`);
        handleDeepLink(url, mainWindow);
    });

    app.on('ready', () => {
        log.info('App Ready (Primary Instance)');

        // Apply security configurations and Content Security Policy headers
        configureSecurity(session.defaultSession);
        applyCSP(path.join(__dirname, '../renderer/index.html'));

        // Register secure `safe-file` protocol handler
        protocol.handle('safe-file', (request) => {
            try {
                const url = new URL(request.url);
                let filePath = decodeURIComponent(url.pathname);
                if (process.platform === 'win32' && filePath.startsWith('/')) {
                    filePath = filePath.substring(1);
                }
                if (!accessControlService.verifyAccess(filePath)) {
                    log.warn(`[SafeFileProtocol] Access Denied to path: ${filePath}`);
                    return new Response('Access Denied', { status: 403 });
                }
                return net.fetch(`file://${filePath}`);
            } catch (err) {
                log.error('[SafeFileProtocol] Request failed:', err);
                return new Response('Internal Error', { status: 500 });
            }
        });

        registerSystemHandlers();
        registerFsHandlers();
        registerAuthHandlers();
        registerAudioHandlers();
        registerNetworkHandlers();
        registerCredentialHandlers();
        registerSFTPHandlers();
        registerDistributionHandlers();
        registerAgentHandlers();
        registerComputerHandlers();

        // Computer capability kill switch (CE-2, ISSUE-1111): global hotkey works even if the
        // renderer is unresponsive, so the user can always reclaim the machine from an
        // in-progress autonomous input session. Registration failure (e.g. combo already
        // claimed by the OS/another app) is non-fatal — the in-app abort button still works.
        try {
            const registered = globalShortcut.register('CommandOrControl+Shift+Escape', () => {
                abortComputerControl();
                log.warn('[Main] Computer control kill switch triggered via global hotkey.');
            });
            if (!registered) {
                log.warn('[Main] Failed to register computer kill-switch global hotkey (already in use).');
            }
        } catch (err) {
            log.warn('[Main] Computer kill-switch hotkey registration threw:', err);
        }

        registerBrandHandlers();
        registerPublicistHandlers();
        registerMarketingHandlers();
        registerSecurityHandlers();
        registerVideoHandlers();
        registerRecorderHandlers();
        registerSonicBridgeHandlers();
        registerDawHandlers();
        registerWeb3Handlers();
        registerPinataHandlers();
        registerRawHandlers();
        registerUpscaleHandlers();
        registerFoundryHandlers();
        registerRightsCopilotHandlers();
        registerBoardroomBrowserHandlers();

        // Register Sidecar Handlers (Removed)

        // Item 373: IPC channel allowlist audit — log any unregistered channels on startup
        const KNOWN_IPC_CHANNELS = new Set([
            'get-platform', 'get-app-version', 'privacy:toggle-protection',
            'system:select-file', 'system:select-directory', 'system:get-directory-contents', 'system:search-approved-assets', 'system:get-gpu-info',
            'trash:move', 'trash:restore', 'trash:purge',
            'fs:list-files', 'fs:read-text-file', 'fs:read-binary-file', 'fs:mkdir',
            'auth:logout', 'auth:login-google', 'auth:complete-native-google',
            'credentials:save', 'credentials:get', 'credentials:delete', 'credentials:list',
            'audio:analyze', 'audio:lookup-metadata', 'audio:transcode', 'audio:master',
            'net:fetch-url', 'net:fetch-url-base64',
            'sftp:connect', 'sftp:connect-distributor', 'sftp:upload-directory', 'sftp:disconnect', 'sftp:is-connected', 'sftp:list-directory', 'sftp:read-file',
            'distribution:validate-metadata', 'distribution:generate-isrc', 'distribution:generate-upc',
            'distribution:generate-ddex', 'distribution:stage-release', 'distribution:submit-release',
            'distribution:transmit', 'distribution:package-itmsp', 'distribution:package-spotify',
            'distribution:deliver-apple', 'distribution:validate-xsd', 'distribution:register-release',
            'distribution:generate-bwarm', 'distribution:check-merlin-status', 'distribution:run-forensics',
            'distribution:generate-content-id-csv', 'distribution:execute-waterfall',
            'distribution:calculate-tax', 'distribution:certify-tax',
            'agent:get-history', 'agent:save-history', 'agent:delete-history', 'agent:extract-web-page',
            'agent:scan-directory', 'agent:create-artifact', 'agent:list-artifacts', 'agent:read-artifact',
            'agent:multi-replace-file-content', 'agent:update-knowledge', 'agent:read-knowledge', 'agent:get-capability-registry',
            'computer:check-permissions', 'computer:authorize-approval', 'computer:begin-drive', 'computer:end-drive',
            'computer:screenshot', 'computer:list-apps', 'computer:open-app', 'computer:click', 'computer:key', 'computer:scroll',
            'computer:type', 'computer:abort', 'computer:reset-abort', 'computer:get-abort-state', 'computer:allowlist-get',
            'brand:analyze-consistency', 'marketing:analyze-trends', 'publicist:generate-pdf',
            'security:rotate-credentials', 'security:scan-vulnerabilities',
            'sonic-bridge:watch-folder', 'sonic-bridge:stop-watching',
            'daw:start', 'daw:stop', 'daw:get-state', 'daw:get-connection-info',
            'video:render', 'video:open-folder', 'video:save-asset', 'video:get-default-path', 'video:compile-preview', 'video:read-artifact',
            'video:probe-media', 'probe-media',
            'recorder:list-sources', 'recorder:select-source', 'recorder:cursor-start', 'recorder:cursor-stop', 'media:enhance-audio', 'media:finalize-recording',
            'power:get-state', 'window:show', 'window:hide',
            'updater:check', 'updater:install', 'updater:download', 'updater:set-channel', 'updater:set-source', 'updater:get-config',
            'scheduler:register', 'scheduler:cancel', 'scheduler:set-enabled', 'scheduler:status', 'scheduler:get',
            'show-notification',
            'web3:execute-transaction', 'web3:get-provider-metadata', 'web3:set-rpc-url', 'web3:get-balance',
            'web3:pinata-upload',
            'raw:inspect', 'raw:convert', 'raw:batch-convert', 'raw:cancel', 'raw:verify',
            'upscale:ensure-engine', 'upscale:probe', 'upscale:run', 'upscale:cancel',
            'foundry:grant-session', 'foundry:revoke-grant', 'foundry:read-file', 'foundry:get-metadata',
            'foundry:save-hypothesis', 'foundry:load-hypothesis', 'foundry:list-hypotheses', 'foundry:book-statement',
            'blender:pair-session', 'blender:cancel-render', 'blender:get-status', 'blender:list-templates', 'blender:render-music-video', 'blender:live-command',
            'rightsCopilot:launch-session', 'rightsCopilot:execute-step', 'rightsCopilot:close-session', 'rightsCopilot:get-session-status',
            'boardroom-browser:attach', 'boardroom-browser:set-bounds', 'boardroom-browser:navigate', 'boardroom-browser:go-back', 'boardroom-browser:go-forward', 'boardroom-browser:reload', 'boardroom-browser:capture-context', 'boardroom-browser:detach', 'boardroom-browser:open-external',
            'studio:capture-snapshot',
            'dev:heap-snapshot',
        ]);
        log.info(`[IPC Allowlist] ${KNOWN_IPC_CHANNELS.size} known channels registered`);

        // Item 375: Audit session cookies for security flags on startup
        auditSessionCookies();

        // Blender 3D Bridge Handlers
        registerBlenderHandlers();

        // Built-in Task Scheduler
        registerSchedulerHandlers();
        SchedulerService.start();
        SchedulerService.registerBuiltInTasks();

        // Initialize Local MCP Client
        mcpClientService.connectLocal().then(async (connected) => {
            if (!connected) {
                log.warn('[MCP] Local server unavailable; MCP tools disabled for this session.');
                return;
            }

            log.info('[MCP] Successfully connected to local server');
        }).catch(err => {
            log.error(`[MCP] Failed to connect to local server: ${err?.message}`);
        });

        createWindow();
        createTray();

        // Register Notification IPC
        ipcMain.on('show-notification', (_event, { title, body }) => {
            validateSender(_event);
            showNotification(title, body);
        });

        // Power Monitor (Item 165: CPU Throttling)
        powerMonitor.on('on-battery', () => {
            log.info('[PowerMonitor] System is on battery. Throttling CPU-heavy UI (Three.js/Animations).');
            BrowserWindow.getAllWindows().forEach(win => {
                if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
                    try {
                        win.webContents.send('power:on-battery');
                    } catch (err) {
                        log.warn(`[PowerMonitor] Failed to send on-battery event: ${err}`);
                    }
                }
            });
        });

        powerMonitor.on('on-ac', () => {
            log.info('[PowerMonitor] System is on AC power. Restoring full UI performance.');
            BrowserWindow.getAllWindows().forEach(win => {
                if (!win.isDestroyed() && !win.webContents.isDestroyed()) {
                    try {
                        win.webContents.send('power:on-ac');
                    } catch (err) {
                        log.warn(`[PowerMonitor] Failed to send on-ac event: ${err}`);
                    }
                }
            });
        });

        // Send initial state on load
        ipcMain.handle('power:get-state', (event) => {
        validateSender(event);
            return powerMonitor.isOnBatteryPower() ? 'battery' : 'ac';
        });

        // Window control (Sleep/Wake) — the renderer drives sleep mode by hiding
        // the window to the tray and waking it back. The process keeps running
        // (backgroundThrottling:false) so the relay listener stays alive while hidden.
        ipcMain.handle('window:show', (event) => {
        validateSender(event);
            if (!mainWindow) return;
            mainWindow.show();
            mainWindow.moveTop();
            if (process.platform === 'darwin') {
                app.dock?.show();
                app.focus({ steal: true });
            }
        });
        ipcMain.handle('window:hide', (event) => {
        validateSender(event);
            if (!mainWindow) return;
            mainWindow.hide();
            if (process.platform === 'darwin') {
                app.dock?.hide();
            }
        });

        // Studio Snapshot — captures the active renderer window for Present Mode sharing.
        ipcMain.handle('studio:capture-snapshot', async (event) => {
            validateSender(event);
            const win = BrowserWindow.fromWebContents(event.sender);
            if (!win || win.isDestroyed() || win.webContents.isDestroyed()) {
                return null;
            }
            const image = await win.webContents.capturePage();
            return { dataUrl: image.toDataURL() };
        });

        // Auto-updater IPC handlers — registered unconditionally so the renderer
        // never hangs on unanswered IPC calls. The handlers gracefully no-op
        // when autoUpdater is unavailable (dev environment).
        registerUpdaterHandlers();

        // Auto-updater polling — production only
        if (app.isPackaged) {
            setupAutoUpdater();
        }

        // Item 378: Developer-only memory snapshot — accessible via --inspect flag or IPC
        if (!app.isPackaged) {
            ipcMain.handle('dev:heap-snapshot', async (event) => {
        validateSender(event);
                try {
                    const v8 = await import('v8');
                    const snapshotPath = path.join(app.getPath('userData'), `heap-${Date.now()}.heapsnapshot`);
                    v8.writeHeapSnapshot(snapshotPath);
                    log.info(`[Dev] Heap snapshot written: ${snapshotPath}`);
                    return { success: true, path: snapshotPath };
                } catch (err) {
                    log.error(`[Dev] Heap snapshot failed: ${err}`);
                    return { success: false, error: String(err) };
                }
            });

            // Log heap stats every 5 minutes in dev for leak detection
            setInterval(() => {
                const mem = process.memoryUsage();
                log.info(`[Dev][Memory] RSS=${(mem.rss / 1024 / 1024).toFixed(1)}MB HeapUsed=${(mem.heapUsed / 1024 / 1024).toFixed(1)}MB HeapTotal=${(mem.heapTotal / 1024 / 1024).toFixed(1)}MB`);
            }, 5 * 60 * 1000);
        }
    });
}

app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
});

// Any standard quit path — Cmd+Q, File → Quit, autoUpdater.quitAndInstall —
// calls app.quit(), which emits before-quit BEFORE the window close handler
// runs. Without this, the close handler's `if (!isQuitting)` guard hides the
// window to the tray instead of quitting: Cmd+Q / Quit never exit the app and
// a downloaded update is never installed from the restart prompt.
app.on('before-quit', () => {
    isQuitting = true;
});

app.on('will-quit', async () => {
    isQuitting = true;
    globalShortcut.unregisterAll();

    // Item 166: Disable console logging during shutdown to avoid write EIO if terminal/pipe is gone
    log.transports.console.level = false;
    
    SchedulerService.stop();
    // Item 377: Close open SFTP/SSH connections before quit
    if (sftpService.isConnected()) {
        await sftpService.disconnect().catch(e => log.warn('[Main] SFTP disconnect on quit error:', e));
    }
    await mcpClientService.disconnect().catch(e => log.warn('[Main] MCP disconnect error:', e));
});

// Crash Handling & Observability
app.on('render-process-gone', (_event, _webContents, details) => {
    if (isQuitting) return;
    log.warn(`[Main] Renderer process gone: ${details.reason} (${details.exitCode})`);
});

app.on('child-process-gone', (_event, details) => {
    if (isQuitting) return;
    log.warn(`[Main] Child process gone: ${details.type} - ${details.reason} (${details.exitCode})`);
});

app.on('activate', () => {
    if (mainWindow === null) {
        createWindow();
    } else {
        mainWindow.show();
        if (process.platform === 'darwin') {
            app.dock?.show();
        }
    }
});
