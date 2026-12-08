import { contextBridge, ipcRenderer } from 'electron';

console.log('[preload] Preload script loaded.');

// Type definitions for IPC communication
interface Credentials {
    apiKey?: string;
    apiSecret?: string;
    accessToken?: string;
    refreshToken?: string;
    [key: string]: string | undefined;
}

interface SFTPConfig {
    host: string;
    port?: number;
    username: string;
    password?: string;
    privateKey?: string;
}

contextBridge.exposeInMainWorld('electronAPI', {
    // General
    getPlatform: () => ipcRenderer.invoke('get-platform'),
    getAppVersion: () => ipcRenderer.invoke('get-app-version'),
    setPrivacyMode: (enabled: boolean) => ipcRenderer.invoke('privacy:toggle-protection', enabled),
    selectFile: (options?: unknown) => ipcRenderer.invoke('system:select-file', options),
    selectDirectory: (options?: unknown) => ipcRenderer.invoke('system:select-directory', options),
    getDirectoryContents: (dirPath: string, options?: { recursive?: boolean, extensions?: string[] }) => ipcRenderer.invoke('system:get-directory-contents', dirPath, options),
    searchApprovedAssets: (dirPath: string, options?: { query?: string, extensions?: string[], maxResults?: number }) => ipcRenderer.invoke('system:search-approved-assets', dirPath, options),
    getGpuInfo: () => ipcRenderer.invoke('system:get-gpu-info'),
    showNotification: (title: string, body: string) => ipcRenderer.send('show-notification', { title, body }),
    probeMedia: (filePath: string) => ipcRenderer.invoke('video:probe-media', filePath),
    captureSnapshot: () => ipcRenderer.invoke('studio:capture-snapshot'),

    // Filesystem (Safe Local IPC Bridge for Inbox Watcher & Agent Tools)
    fs: {
        listFiles: (dirPath: string) => ipcRenderer.invoke('fs:list-files', dirPath),
        readTextFile: (filePath: string) => ipcRenderer.invoke('fs:read-text-file', filePath),
        readBinaryFile: (filePath: string) => ipcRenderer.invoke('fs:read-binary-file', filePath),
        mkdir: (dirPath: string) => ipcRenderer.invoke('fs:mkdir', dirPath),
    },

    // Auth (Simplified - login handled via Firebase SDK in renderer)
    auth: {
        logout: () => ipcRenderer.invoke('auth:logout'),
        onUserUpdate: (callback: (tokens: { idToken: string, accessToken?: string | null, source?: string | null } | null) => void) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const handler = (_event: unknown, tokens: any) => callback(tokens);
            ipcRenderer.on('auth:user-update', handler);
            return () => ipcRenderer.removeListener('auth:user-update', handler);
        },
        onError: (callback: (data: { message: string }) => void) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const handler = (_event: unknown, data: any) => callback(data);
            ipcRenderer.on('auth:error', handler);
            return () => ipcRenderer.removeListener('auth:error', handler);
        }
    },

    // Credentials (Secure Main Process Storage)
    credentials: {
        save: (id: string, creds: Credentials) => ipcRenderer.invoke('credentials:save', id, creds),
        get: (id: string): Promise<Credentials | null> => ipcRenderer.invoke('credentials:get', id),
        delete: (id: string) => ipcRenderer.invoke('credentials:delete', id),
        list: (): Promise<string[]> => ipcRenderer.invoke('credentials:list')
    },

    // Audio (Native Processing)
    audio: {
        analyze: (filePath: string) => ipcRenderer.invoke('audio:analyze', filePath),
        getMetadata: (hash: string) => ipcRenderer.invoke('audio:lookup-metadata', hash),
        transcode: (options: unknown) => ipcRenderer.invoke('audio:transcode', options),
        master: (options: unknown) => ipcRenderer.invoke('audio:master', options)
    },

    // Network (Main Process Fetching)
    network: {
        fetchUrl: (url: string) => ipcRenderer.invoke('net:fetch-url', url),
        fetchUrlBase64: (url: string) => ipcRenderer.invoke('net:fetch-url-base64', url)
    },

    // SFTP (Distribution)
    sftp: {
        connect: (config: SFTPConfig) => ipcRenderer.invoke('sftp:connect', config),
        connectDistributor: (distributorId: string) => ipcRenderer.invoke('sftp:connect-distributor', distributorId),
        uploadDirectory: (localPath: string, remotePath: string) => ipcRenderer.invoke('sftp:upload-directory', localPath, remotePath),
        disconnect: () => ipcRenderer.invoke('sftp:disconnect'),
        isConnected: () => ipcRenderer.invoke('sftp:is-connected'),
        listDirectory: (remotePath: string) => ipcRenderer.invoke('sftp:list-directory', remotePath),
        readFile: (remotePath: string) => ipcRenderer.invoke('sftp:read-file', remotePath),
    },
    // Brand Capabilities
    brand: {
        analyzeConsistency: (assetPath: string, brandKit: unknown) => ipcRenderer.invoke('brand:analyze-consistency', assetPath, brandKit),
    },
    publicist: {
        generatePdf: (data: unknown) => ipcRenderer.invoke('publicist:generate-pdf', data),
    },
    marketing: {
        analyzeTrends: (data: unknown) => ipcRenderer.invoke('marketing:analyze-trends', data),
    },
    security: {
        rotateCredentials: (data: unknown) => ipcRenderer.invoke('security:rotate-credentials', data),
        scanVulnerabilities: (data: unknown) => ipcRenderer.invoke('security:scan-vulnerabilities', data),
    },
    // Agent Capabilities
    agent: {
        extractWebPage: (url: string) => ipcRenderer.invoke('agent:extract-web-page', url),
        saveHistory: (id: string, data: unknown) => ipcRenderer.invoke('agent:save-history', id, data),
        getHistory: (id: string) => ipcRenderer.invoke('agent:get-history', id),
        deleteHistory: (id: string) => ipcRenderer.invoke('agent:delete-history', id),
        scanDirectory: () => ipcRenderer.invoke('agent:scan-directory'),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        createArtifact: (filename: string, content: string, options: any) => ipcRenderer.invoke('agent:create-artifact', filename, content, options),
        listArtifacts: () => ipcRenderer.invoke('agent:list-artifacts'),
        readArtifact: (filename: string) => ipcRenderer.invoke('agent:read-artifact', filename),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        multiReplaceFileContent: (args: any) => ipcRenderer.invoke('agent:multi-replace-file-content', args),
        readKnowledge: (agentId: string, idToken: string, appCheckToken?: string) => ipcRenderer.invoke('agent:read-knowledge', agentId, idToken, appCheckToken),
        updateKnowledge: (filePath: string, action: 'add' | 'remove', content: string, idToken: string, appCheckToken?: string) => ipcRenderer.invoke('agent:update-knowledge', filePath, action, content, idToken, appCheckToken),
        getCapabilityRegistry: () => ipcRenderer.invoke('agent:get-capability-registry'),
    },
    // Computer Capability (CE-1: read path, ISSUE-1110. CE-2: input control + kill switch, ISSUE-1111)
    computer: {
        checkPermissions: () => ipcRenderer.invoke('computer:check-permissions'),
        authorizeApproval: (args: { idToken: string; approvalId: string; rendererSessionId: string; appCheckToken?: string }) => ipcRenderer.invoke('computer:authorize-approval', args),
        beginDrive: (goal: string, maxSteps: number, authorization: { token: string; rendererSessionId: string; agentId: string }) => ipcRenderer.invoke('computer:begin-drive', { goal, maxSteps, authorization }),
        endDrive: (sessionToken: string) => ipcRenderer.invoke('computer:end-drive', { sessionToken }),
        screenshot: (options: { displayId?: number; authorization?: { token: string; rendererSessionId: string; agentId: string }; driveSessionToken?: string }) => ipcRenderer.invoke('computer:screenshot', options),
        listApps: () => ipcRenderer.invoke('computer:list-apps'),
        openApp: (app: string, authorization?: { token: string; rendererSessionId: string; agentId: string }) => ipcRenderer.invoke('computer:open-app', { app, authorization }),
        click: (x: number, y: number, button?: 'left' | 'right' | 'double', authorization?: { token: string; rendererSessionId: string; agentId: string }, driveSessionToken?: string) => ipcRenderer.invoke('computer:click', { x, y, button, authorization, driveSessionToken }),
        type: (text: string) => ipcRenderer.invoke('computer:type', { text }),
        key: (combo: string, authorization?: { token: string; rendererSessionId: string; agentId: string }, driveSessionToken?: string) => ipcRenderer.invoke('computer:key', { combo, authorization, driveSessionToken }),
        scroll: (dx: number, dy: number, authorization?: { token: string; rendererSessionId: string; agentId: string }, driveSessionToken?: string) => ipcRenderer.invoke('computer:scroll', { dx, dy, authorization, driveSessionToken }),
        abort: () => ipcRenderer.invoke('computer:abort'),
        resetAbort: () => ipcRenderer.invoke('computer:reset-abort'),
        getAbortState: () => ipcRenderer.invoke('computer:get-abort-state'),
        allowlistGet: () => ipcRenderer.invoke('computer:allowlist-get'),
    },

    // Video (Local Asset Management)
    video: {
        saveAsset: (url: string, filename: string) => ipcRenderer.invoke('video:save-asset', url, filename),
        openFolder: (filePath?: string) => ipcRenderer.invoke('video:open-folder', filePath),
        render: (config: unknown) => ipcRenderer.invoke('video:render', config),
        getDefaultPath: (filename?: string) => ipcRenderer.invoke('video:get-default-path', filename),
        compilePreview: (project: unknown) => ipcRenderer.invoke('video:compile-preview', project),
        readArtifact: (filePath: string) => ipcRenderer.invoke('video:read-artifact', filePath),
        probeMedia: (filePath: string) => ipcRenderer.invoke('video:probe-media', filePath),
    },

    // Video Studio recorder (ISSUE-1837/1841)
    recorder: {
        listSources: () => ipcRenderer.invoke('recorder:list-sources'),
        selectSource: (input: { id: string; captureAudio: boolean }) => ipcRenderer.invoke('recorder:select-source', input),
        startCursor: () => ipcRenderer.invoke('recorder:cursor-start'),
        stopCursor: () => ipcRenderer.invoke('recorder:cursor-stop'),
    },

    // Media processing (ISSUE-1843)
    media: {
        enhanceAudio: (input: { wav: ArrayBuffer; mode: 'minimal' | 'extended'; noiseReduction: number }) => ipcRenderer.invoke('media:enhance-audio', input),
        finalizeRecording: (input: { data: ArrayBuffer }) => ipcRenderer.invoke('media:finalize-recording', input),
    },



    // Distribution
    distribution: {
        stageRelease: (releaseId: string, files: { type: string, data: string, name: string }[]) => ipcRenderer.invoke('distribution:stage-release', releaseId, files),
        runForensics: (filePath: string) => ipcRenderer.invoke('distribution:run-forensics', filePath),
        packageITMSP: (releaseId: string) => ipcRenderer.invoke('distribution:package-itmsp', releaseId),
        calculateTax: (data: unknown) => ipcRenderer.invoke('distribution:calculate-tax', data),
        certifyTax: (userId: string, data: unknown) => ipcRenderer.invoke('distribution:certify-tax', userId, data),
        executeWaterfall: (data: unknown) => ipcRenderer.invoke('distribution:execute-waterfall', data),
        validateMetadata: (metadata: unknown) => ipcRenderer.invoke('distribution:validate-metadata', metadata),
        generateISRC: (options?: unknown) => ipcRenderer.invoke('distribution:generate-isrc', options),
        generateUPC: (options?: unknown) => ipcRenderer.invoke('distribution:generate-upc', options),
        registerRelease: (metadata: unknown, releaseId?: string) => ipcRenderer.invoke('distribution:register-release', metadata, releaseId),
        generateDDEX: (metadata: unknown) => ipcRenderer.invoke('distribution:generate-ddex', metadata),
        generateContentIdCSV: (data: unknown) => ipcRenderer.invoke('distribution:generate-content-id-csv', data),
        generateBWARM: (data: unknown) => ipcRenderer.invoke('distribution:generate-bwarm', data),
        checkMerlinStatus: (data: unknown) => ipcRenderer.invoke('distribution:check-merlin-status', data),
        transmit: (config: unknown) => ipcRenderer.invoke('distribution:transmit', config),
        submitRelease: (releaseData: unknown) => ipcRenderer.invoke('distribution:submit-release', releaseData),
        onSubmitProgress: (callback: (data: unknown) => void) => {
            const handler = (_event: unknown, data: unknown) => callback(data);
            ipcRenderer.on('distribution:submit-progress', handler);
            return () => ipcRenderer.removeListener('distribution:submit-progress', handler);
        },
        onTransmitProgress: (callback: (data: unknown) => void) => {
            const handler = (_event: unknown, data: unknown) => callback(data);
            ipcRenderer.on('distribution:transmit-progress', handler);
            return () => ipcRenderer.removeListener('distribution:transmit-progress', handler);
        },
        packageSpotify: (releaseId: string, stagingPath: string, outputPath?: string) => ipcRenderer.invoke('distribution:package-spotify', releaseId, stagingPath, outputPath),
        deliverApple: (command: string, bundlePath: string) => ipcRenderer.invoke('distribution:deliver-apple', command, bundlePath),
        validateXSD: (xmlContent: string) => ipcRenderer.invoke('distribution:validate-xsd', xmlContent),
    },

    // Sonic Bridge — watches a DAW bounce folder and pushes new audio to the app.
    // ISSUE-1283: the main-process handlers existed but were never exposed here, so
    // the whole feature was unreachable from the renderer. Wired up 2026-07-30.
    sonicBridge: {
        /** Opens a native folder picker, then watches the chosen folder for new bounces. */
        watchFolder: () => ipcRenderer.invoke('sonic-bridge:watch-folder'),
        stopWatching: () => ipcRenderer.invoke('sonic-bridge:stop-watching'),
        /** Subscribe to new-bounce events. Returns an unsubscribe function. */
        onNewBounce: (callback: (data: unknown) => void) => {
            const handler = (_event: unknown, data: unknown) => callback(data);
            ipcRenderer.on('sonic-bridge:new-bounce', handler);
            return () => ipcRenderer.removeListener('sonic-bridge:new-bounce', handler);
        },
    },

    // Web3 / Ethereum Integration
    web3: {
        executeTransaction: (data: unknown) => ipcRenderer.invoke('web3:execute-transaction', data),
        getProviderMetadata: () => ipcRenderer.invoke('web3:get-provider-metadata'),
        setRpcUrl: (rpcUrl: string | null) => ipcRenderer.invoke('web3:set-rpc-url', rpcUrl),
        getBalance: (address: string) => ipcRenderer.invoke('web3:get-balance', address)
    },

    // Pinata / IPFS Integration
    pinata: {
        uploadFile: (file: number[], filename: string) => ipcRenderer.invoke('web3:pinata-upload', { file, filename })
    },

    // Auto-Updater
    updater: {
        check: () => ipcRenderer.invoke('updater:check'),
        install: () => ipcRenderer.invoke('updater:install'),
        download: (version?: string) => ipcRenderer.invoke('updater:download', version),
        setChannel: (channel: 'stable' | 'beta') => ipcRenderer.invoke('updater:set-channel', channel),
        setSource: (source: 'github' | 'firebase') => ipcRenderer.invoke('updater:set-source', source),
        getConfig: () => ipcRenderer.invoke('updater:get-config'),
        onChecking: (callback: () => void) => {
            ipcRenderer.on('updater:checking', callback);
            return () => ipcRenderer.removeListener('updater:checking', callback);
        },
        onAvailable: (callback: (info: unknown) => void) => {
            const handle = (_e: unknown, info: unknown) => callback(info);
            ipcRenderer.on('updater:available', handle);
            return () => ipcRenderer.removeListener('updater:available', handle);
        },
        onNotAvailable: (callback: () => void) => {
            ipcRenderer.on('updater:not-available', callback);
            return () => ipcRenderer.removeListener('updater:not-available', callback);
        },
        onProgress: (callback: (data: unknown) => void) => {
            const handle = (_e: unknown, data: unknown) => callback(data);
            ipcRenderer.on('updater:progress', handle);
            return () => ipcRenderer.removeListener('updater:progress', handle);
        },
        onDownloaded: (callback: (info: unknown) => void) => {
            const handle = (_e: unknown, info: unknown) => callback(info);
            ipcRenderer.on('updater:downloaded', handle);
            return () => ipcRenderer.removeListener('updater:downloaded', handle);
        },
        onError: (callback: (err: unknown) => void) => {
            const handle = (_e: unknown, err: unknown) => callback(err);
            ipcRenderer.on('updater:error', handle);
            return () => ipcRenderer.removeListener('updater:error', handle);
        }
    },

    // Built-in Task Scheduler
    scheduler: {
        register: (request: unknown) => ipcRenderer.invoke('scheduler:register', request),
        cancel: (taskId: string) => ipcRenderer.invoke('scheduler:cancel', taskId),
        setEnabled: (taskId: string, enabled: boolean) => ipcRenderer.invoke('scheduler:set-enabled', taskId, enabled),
        status: () => ipcRenderer.invoke('scheduler:status'),
        get: (taskId: string) => ipcRenderer.invoke('scheduler:get', taskId),
        /** Subscribe to scheduler tick events (all tasks). Returns an unsubscribe fn. */
        onTick: (callback: (event: unknown) => void) => {
            const handler = (_e: unknown, event: unknown) => callback(event);
            ipcRenderer.on('scheduler:tick', handler);
            return () => ipcRenderer.removeListener('scheduler:tick', handler);
        },
        /** Subscribe to Neural Sync pulses specifically. Returns an unsubscribe fn. */
        onNeuralSync: (callback: (payload: unknown) => void) => {
            const handler = (_e: unknown, payload: unknown) => callback(payload);
            ipcRenderer.on('scheduler:neural-sync', handler);
            return () => ipcRenderer.removeListener('scheduler:neural-sync', handler);
        },
        onRoyaltySync: (callback: (payload: unknown) => void) => {
            const handler = (_e: unknown, payload: unknown) => callback(payload);
            ipcRenderer.on('scheduler:royalty-sync', handler);
            return () => ipcRenderer.removeListener('scheduler:royalty-sync', handler);
        },
        onDistributionHealth: (callback: (payload: unknown) => void) => {
            const handler = (_e: unknown, payload: unknown) => callback(payload);
            ipcRenderer.on('scheduler:distribution-health', handler);
            return () => ipcRenderer.removeListener('scheduler:distribution-health', handler);
        },
        onFinanceSnapshot: (callback: (payload: unknown) => void) => {
            const handler = (_e: unknown, payload: unknown) => callback(payload);
            ipcRenderer.on('scheduler:finance-snapshot', handler);
            return () => ipcRenderer.removeListener('scheduler:finance-snapshot', handler);
        },
        onWorkflowFlush: (callback: (payload: unknown) => void) => {
            const handler = (_e: unknown, payload: unknown) => callback(payload);
            ipcRenderer.on('scheduler:workflow-flush', handler);
            return () => ipcRenderer.removeListener('scheduler:workflow-flush', handler);
        },
    },

    // DAW Integration
    daw: {
        start: () => ipcRenderer.invoke('daw:start'),
        getConnectionInfo: () => ipcRenderer.invoke('daw:get-connection-info'),
        stop: () => ipcRenderer.invoke('daw:stop'),
        getState: () => ipcRenderer.invoke('daw:get-state'),
        onStateChanged: (callback: (state: unknown) => void) => {
            const handler = (_event: unknown, state: unknown) => callback(state);
            ipcRenderer.on('daw:state-changed', handler);
            return () => ipcRenderer.removeListener('daw:state-changed', handler);
        }
    },

    // Power Monitor
    power: {
        getState: () => ipcRenderer.invoke('power:get-state'),
        onBattery: (callback: () => void) => {
            ipcRenderer.on('power:on-battery', callback);
            return () => ipcRenderer.removeListener('power:on-battery', callback);
        },
        onAC: (callback: () => void) => {
            ipcRenderer.on('power:on-ac', callback);
            return () => ipcRenderer.removeListener('power:on-ac', callback);
        }
    },

    // Window control (Sleep/Wake) — hide to tray on sleep, show on wake.
    window: {
        show: () => ipcRenderer.invoke('window:show'),
        hide: () => ipcRenderer.invoke('window:hide'),
    },

    // Menu events
    menu: {
        onSaveTriggered: (callback: () => void) => {
            const handler = () => callback();
            ipcRenderer.on('menu:save-triggered', handler);
            return () => ipcRenderer.removeListener('menu:save-triggered', handler);
        }
    },

    // Safe Local Trash
    trash: {
        move: (req: { approvedFolderId: string; dirPath: string; relativePath: string; trashId: string }) =>
            ipcRenderer.invoke('trash:move', req),
        restore: (req: { dirPath: string; trashId: string; relativePath: string; targetRelativePath?: string }) =>
            ipcRenderer.invoke('trash:restore', req),
        purge: (req: { dirPath: string; trashId: string }) =>
            ipcRenderer.invoke('trash:purge', req),
    },

    // indii RAW Photo Converter
    raw: {
        inspect: (filePath: string) => ipcRenderer.invoke('raw:inspect', filePath),
        convert: (options: unknown) => ipcRenderer.invoke('raw:convert', options),
        batchConvert: (options: unknown) => ipcRenderer.invoke('raw:batch-convert', options),
        cancel: (jobId: string) => ipcRenderer.invoke('raw:cancel', jobId),
        verify: (dngPath: string, sourcePath?: string) => ipcRenderer.invoke('raw:verify', dngPath, sourcePath),
        onProgress: (callback: (progress: unknown) => void) => {
            const handler = (_event: unknown, progress: unknown) => callback(progress);
            ipcRenderer.on('raw:convert-progress', handler);
            return () => ipcRenderer.removeListener('raw:convert-progress', handler);
        },
    },

    // indii Local Upscale Engine (ISSUE-323)
    upscale: {
        ensureEngine: () => ipcRenderer.invoke('upscale:ensure-engine'),
        probe: () => ipcRenderer.invoke('upscale:probe'),
        run: (req: { requestId: string; dataUrl: string; scale: 2 | 4; model?: string; tilePx?: number }) =>
            ipcRenderer.invoke('upscale:run', req),
        cancel: (requestId: string) => ipcRenderer.invoke('upscale:cancel', { requestId }),
        onProgress: (callback: (progress: { requestId: string; fraction: number }) => void) => {
            const handler = (_event: unknown, progress: { requestId: string; fraction: number }) => callback(progress);
            ipcRenderer.on('upscale:progress', handler);
            return () => ipcRenderer.removeListener('upscale:progress', handler);
        },
    },

    // indii Format Intelligence & Capability Foundry
    foundry: {
        grantSession: (req: { sessionId: string; ownerUserId?: string; ttlMs?: number }) => ipcRenderer.invoke('foundry:grant-session', req),
        revokeGrant: (req: { sessionId: string }) => ipcRenderer.invoke('foundry:revoke-grant', req),
        readFile: (filePath: string) => ipcRenderer.invoke('foundry:read-file', filePath),
        getMetadata: (filePath: string) => ipcRenderer.invoke('foundry:get-metadata', filePath),
        saveHypothesis: (req: { sessionId: string; formatId: string; ledgerJson: string }) => ipcRenderer.invoke('foundry:save-hypothesis', req),
        loadHypothesis: (req: { formatId: string }) => ipcRenderer.invoke('foundry:load-hypothesis', req),
        listHypotheses: () => ipcRenderer.invoke('foundry:list-hypotheses'),
        bookStatement: (req: { sessionId: string; statementId: string; normalizedReportJson: string }) => ipcRenderer.invoke('foundry:book-statement', req),
    },

    // indii Blender 3D Bridge (MCP & Headless 3D Music Videos)
    blender: {
        getStatus: () => ipcRenderer.invoke('blender:get-status'),
        listTemplates: () => ipcRenderer.invoke('blender:list-templates'),
        renderMusicVideo: (options: unknown) => ipcRenderer.invoke('blender:render-music-video', options),
        pairSession: (token: string) => ipcRenderer.invoke('blender:pair-session', token),
        sendLiveCommand: (action: string, params?: Record<string, unknown>) =>
            ipcRenderer.invoke('blender:live-command', { action, params }),
        cancelRender: (requestId: string) => ipcRenderer.invoke('blender:cancel-render', requestId),
        onProgress: (callback: (progress: { requestId: string; percentage: number; message?: string }) => void) => {
            const handler = (_event: unknown, progress: { requestId: string; percentage: number; message?: string }) => callback(progress);
            ipcRenderer.on('blender:render-progress', handler);
            return () => ipcRenderer.removeListener('blender:render-progress', handler);
        },
    },

    // indii Rights Registration Screen Control & Browser Copilot (ISSUE-1511)
    rightsCopilot: {
        launchSession: (req: {
            portalTarget: string;
            manifestId: string;
        manifest?: unknown;
            targetUrl?: string;
            workTitle?: string;
            artistLegalName?: string;
            isrc?: string;
            depositFilename?: string;
            depositChecksum?: string;
        }) =>
            ipcRenderer.invoke('rightsCopilot:launch-session', req),
        executeStep: (req: {
        sessionId?: string;
            action: {
                id: string;
                type: string;
                description: string;
                targetSelector?: string;
                targetFieldKey?: string;
                value?: string | number | boolean;
                requiresUserAction: boolean;
            };
        }) =>
            ipcRenderer.invoke('rightsCopilot:execute-step', req),
        closeSession: (req?: { sessionId?: string }) =>
            ipcRenderer.invoke('rightsCopilot:close-session', req),
        getSessionStatus: () =>
            ipcRenderer.invoke('rightsCopilot:get-session-status'),
        onSessionStatusChanged: (callback: (status: unknown) => void) => {
            const handler = (_event: unknown, status: unknown) => callback(status);
            ipcRenderer.on('rightsCopilot:session-status-changed', handler);
            return () => ipcRenderer.removeListener('rightsCopilot:session-status-changed', handler);
        },
    },

    // Boardroom Native Browser (WebContentsView Workspace Engine)
    boardroomBrowser: {
        attach: (options?: { initialUrl?: string }) => ipcRenderer.invoke('boardroom-browser:attach', options),
        setBounds: (bounds: { x: number; y: number; width: number; height: number; visible?: boolean }) =>
            ipcRenderer.invoke('boardroom-browser:set-bounds', bounds),
        navigate: (url: string) => ipcRenderer.invoke('boardroom-browser:navigate', { url }),
        goBack: () => ipcRenderer.invoke('boardroom-browser:go-back'),
        goForward: () => ipcRenderer.invoke('boardroom-browser:go-forward'),
        reload: () => ipcRenderer.invoke('boardroom-browser:reload'),
        captureContext: () => ipcRenderer.invoke('boardroom-browser:capture-context'),
        detach: () => ipcRenderer.invoke('boardroom-browser:detach'),
        openExternal: (url?: string) => ipcRenderer.invoke('boardroom-browser:open-external', url),
        onStateChange: (callback: (state: { url: string; title: string; isLoading: boolean; canGoBack: boolean; canGoForward: boolean; error: string | null }) => void) => {
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const handler = (_event: unknown, state: any) => callback(state);
            ipcRenderer.on('boardroom-browser:state-changed', handler);
            return () => ipcRenderer.removeListener('boardroom-browser:state-changed', handler);
        },
    },
});

