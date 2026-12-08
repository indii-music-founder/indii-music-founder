

import * as DistributionTypes from '@/types/distribution';
import * as SchedulerTypes from '@/services/scheduler/types';

export interface AuthTokenData {
    idToken: string;
    accessToken?: string | null;
    source?: string | null;
}

export interface DAWState {
    bpm: number;
    isPlaying: boolean;
    currentTime: number;
    trackNames: string[];
}

/** A new audio file detected in a watched DAW bounce folder (Sonic Bridge). */
export interface SonicBridgeBounce {
    /** Absolute path on the user's machine. */
    path: string;
    /** Filename only, e.g. "final_mix_v3.wav". */
    name: string;
    /** Detection time (epoch ms). */
    timestamp: number;
}

export interface AudioAnalysisResult {
    status: 'success' | 'error';
    hash: string;
    metadata: {
        duration: number;
        format: string;
        bitrate: number;
        tags?: Record<string, string>;
    };
    streams?: Array<{
        codec_type?: string;
        codec_name?: string;
        sample_rate?: string;
        bits_per_raw_sample?: string;
        bits_per_sample?: string;
        channels?: number;
    }>;
    features?: {
        bpm: number;
        key: string;
        scale: string;
        energy: number;
        duration: number;
        danceability: number;
        valence: number;
        loudness: number;
        genre: Record<string, number>;
        moods: {
            happy: number;
            aggressive: number;
            relaxed: number;
            sad: number;
        };
        audit?: {
            peakLevel: number;
            truePeakDb: number;
            integratedLoudness: number;
            sampleRate: number;
            isStereo: boolean;
            rejectionRisks: string[];
            measurementMethod?: 'measured';
            bitDepth?: number;
        };
    } | null;
    proxyBase64?: string | null;
    error?: string;
}

export interface Web3TransactionPayload {
    from?: string;
    to: string;
    value?: string;
    data?: string;
    gasLimit?: string | number;
    gasPrice?: string;
    maxFeePerGas?: string;
    maxPriorityFeePerGas?: string;
}

export interface Web3ProviderMetadata {
    rpcUrl: string | null;
    isSimulated: boolean;
    chainId: string;
    networkName: string;
}

export interface ElectronAPI {
    // General
    getPlatform: () => Promise<string>;
    getAppVersion: () => Promise<string>;
    setPrivacyMode: (enabled: boolean) => Promise<void>;
    selectFile: (options?: { title?: string, filters?: { name: string, extensions: string[] }[] }) => Promise<string | null>;
    selectDirectory: (options?: { title?: string }) => Promise<string | null>;
    getDirectoryContents: (dirPath: string, options?: { recursive?: boolean; extensions?: string[] }) => Promise<string[]>;
    searchApprovedAssets: (dirPath: string, options?: { query?: string; extensions?: string[]; maxResults?: number }) => Promise<Array<{
        name: string;
        relativePath: string;
        extension: string;
        sizeBytes: number;
        modifiedAt: number;
    }>>;
    getGpuInfo: () => Promise<unknown>;
    showNotification: (title: string, body: string) => void;
    captureSnapshot?: () => Promise<{ dataUrl: string } | null>;

    // Safe Local Trash
    trash?: {
        move: (req: { approvedFolderId: string; dirPath: string; relativePath: string; trashId: string }) => Promise<{
            success: boolean;
            trashId: string;
            relativePath: string;
            name: string;
            sizeBytes: number;
            isDirectory: boolean;
        }>;
        restore: (req: { dirPath: string; trashId: string; relativePath: string; targetRelativePath?: string }) => Promise<{
            success: boolean;
            restoredPath?: string;
            conflict?: boolean;
            error?: string;
        }>;
        purge: (req: { dirPath: string; trashId: string }) => Promise<{
            success: boolean;
            canceled?: boolean;
            error?: string;
        }>;
    };

    // System Info (Device Detection)
    system?: {
    };

    // Filesystem (Electron IPC)
    fs?: {
        listFiles: (path: string) => Promise<{ name: string; path: string; extension: string; sizeBytes: number }[]>;
        readTextFile: (path: string) => Promise<string>;
        readBinaryFile: (path: string) => Promise<Uint8Array>;
        mkdir: (path: string) => Promise<void>;
    };

    // Auth (Secure Main Process Flow)
    auth: {
        login: () => Promise<void>;
        logout: () => Promise<void>;
        onUserUpdate: (callback: (user: AuthTokenData | null) => void) => () => void;
        onError: (callback: (data: { message: string }) => void) => () => void;
    };

    // Audio (Native Processing)
    audio: {
        analyze: (filePath: string) => Promise<AudioAnalysisResult>;
        getMetadata: (hash: string) => Promise<unknown>;
        transcode: (options: unknown) => Promise<{ success: boolean; error?: string }>;
        master: (options: unknown) => Promise<{ success: boolean; path?: string; error?: string }>;
    };

    // Network (Main Process Fetching)
    network: {
        fetchUrl: (url: string) => Promise<string>;
        fetchUrlBase64: (url: string) => Promise<{ base64: string; contentType: string }>;
    };

    // SFTP (Distribution)
    sftp: {
        connect: (config: unknown) => Promise<{ success: boolean; error?: string }>;
        connectDistributor: (distributorId: string) => Promise<{ success: boolean; error?: string }>;
        uploadDirectory: (localPath: string, remotePath: string) => Promise<{ success: boolean; files?: string[]; error?: string }>;
        disconnect: () => Promise<{ success: boolean }>;
        isConnected: () => Promise<boolean>;
        listDirectory: (remotePath: string) => Promise<{ success: boolean; files?: { name: string; isDirectory: boolean; size: number; modifyTime: number }[]; error?: string }>;
        readFile: (remotePath: string) => Promise<{ success: boolean; content?: string; error?: string }>;
    };

    // Agent Capabilities
    agent: {
        extractWebPage: (url: string) => Promise<{
            success: boolean;
            data?: { finalUrl: string; title: string; text: string; fetchedAt: string };
            error?: string;
        }>;
        saveHistory: (id: string, data: unknown) => Promise<{ success: boolean; error?: string }>;
        getHistory: (id: string) => Promise<{ success: boolean; data?: unknown; error?: string }>;
        deleteHistory: (id: string) => Promise<{ success: boolean; error?: string }>;
        listArtifacts: () => Promise<{ success: boolean; data?: { filename: string }[]; error?: string }>;
        readArtifact: (filename: string) => Promise<{ success: boolean; data?: string; error?: string }>;
        createArtifact: (filename: string, content: string, options?: { artifactType?: string, requestFeedback?: boolean }) => Promise<{ success: boolean; error?: string }>;
        multiReplaceFileContent: (args: unknown) => Promise<{ success: boolean; error?: string }>;
        scanDirectory: () => Promise<{ success: boolean; data?: unknown; error?: string }>;
        readKnowledge: (agentId: string, idToken: string, appCheckToken?: string) => Promise<string[]>;
        updateKnowledge: (filePath: string, action: string, knowledge: unknown, idToken: string, appCheckToken?: string) => Promise<{ success: boolean; error?: string }>;
    };

    // Computer Capability (CE-1: read path, ISSUE-1110. CE-2: input control + kill switch, ISSUE-1111)
    computer?: {
        checkPermissions: () => Promise<{ success: boolean; data?: { platform: string; supported: boolean; screenRecording: string; accessibility: string; guidance: string[] }; error?: string }>;
        authorizeApproval: (args: { idToken: string; approvalId: string; rendererSessionId: string; appCheckToken?: string }) => Promise<{ success: boolean; data?: { token: string; expiresAt: number }; error?: string }>;
        beginDrive: (goal: string, maxSteps: number, authorization: { token: string; rendererSessionId: string; agentId: string }) => Promise<{ success: boolean; data?: { sessionToken: string; expiresAt: number }; error?: string }>;
        endDrive: (sessionToken: string) => Promise<{ success: boolean; error?: string }>;
        screenshot: (options: { displayId?: number; authorization?: { token: string; rendererSessionId: string; agentId: string }; driveSessionToken?: string }) => Promise<{ success: boolean; data?: { base64: string; width: number; height: number; displayId: number }; error?: string }>;
        listApps: () => Promise<{ success: boolean; data?: { apps: string[] }; error?: string }>;
        openApp: (app: string, authorization?: { token: string; rendererSessionId: string; agentId: string }) => Promise<{ success: boolean; data?: { app: string }; error?: string }>;
        click: (x: number, y: number, button?: 'left' | 'right' | 'double', authorization?: { token: string; rendererSessionId: string; agentId: string }, driveSessionToken?: string) => Promise<{ success: boolean; data?: { x: number; y: number; button: string }; error?: string }>;
        type: (text: string) => Promise<{ success: boolean; data?: { length: number }; error?: string }>;
        key: (combo: string, authorization?: { token: string; rendererSessionId: string; agentId: string }, driveSessionToken?: string) => Promise<{ success: boolean; data?: { combo: string }; error?: string }>;
        scroll: (dx: number, dy: number, authorization?: { token: string; rendererSessionId: string; agentId: string }, driveSessionToken?: string) => Promise<{ success: boolean; data?: { dx: number; dy: number }; error?: string }>;
        abort: () => Promise<{ success: boolean; data?: { aborted: boolean }; error?: string }>;
        resetAbort: () => Promise<{ success: boolean; data?: { aborted: boolean }; error?: string }>;
        getAbortState: () => Promise<{ success: boolean; data?: { aborted: boolean }; error?: string }>;
        allowlistGet: () => Promise<{ success: boolean; data?: { apps: string[] }; error?: string }>;
    };


    // Autonomous Sidecar (Docker container management — restart handled by health checks)
    sidecar?: {
        onStatusUpdate?: (callback: (status: string) => void) => () => void;
    };

    // Power Monitor
    power?: {
        getState: () => Promise<string>;
        onBattery: (callback: () => void) => () => void;
        onAC: (callback: () => void) => () => void;
    };

    // Window control (Sleep/Wake) — hide to tray / show window
    window?: {
        show: () => Promise<void>;
        hide: () => Promise<void>;
    };

    // Menu events
    menu?: {
        onSaveTriggered: (callback: () => void) => () => void;
    };

    // Video (Local Asset Management)
    video: {
        saveAsset: (url: string, filename: string) => Promise<string>;
        openFolder: (filePath?: string) => Promise<void>;
        render: (config: { compositionId: string; outputLocation: string; inputProps?: Record<string, unknown> }) => Promise<string>;
        getDefaultPath: (filename?: string) => Promise<string>;
        compilePreview?: (project: unknown) => Promise<string>;
        readArtifact?: (filePath: string) => Promise<string>;
    };

    recorder?: {
        listSources: () => Promise<Array<{ id: string; name: string; kind: 'screen' | 'window'; displayId?: string; thumbnail: string | null }>>;
        selectSource: (input: { id: string; captureAudio: boolean }) => Promise<{ ok: true }>;
        startCursor: () => Promise<{ tracking: boolean }>;
        stopCursor: () => Promise<{ samples: Array<{ tMs: number; x: number; y: number }> }>;
    };

    media?: {
        enhanceAudio: (input: { wav: ArrayBuffer; mode: 'minimal' | 'extended'; noiseReduction: number }) => Promise<{ data: ArrayBuffer; contentType: string }>;
        finalizeRecording: (input: { data: ArrayBuffer }) => Promise<{ data: ArrayBuffer; contentType: string }>;
    };

    // Credentials
    credentials: {
        save: (id: string, creds: unknown) => Promise<void>;
        get: (id: string) => Promise<unknown | null>;
        delete: (id: string) => Promise<boolean>;
        list: () => Promise<string[]>;
    };

    // Distribution (Proprietary Ingestion IP)
    distribution: {
        stageRelease: (releaseId: string, files: { type: 'content' | 'path' | 'metadata'; data: string; name: string }[]) => Promise<DistributionTypes.PackageResponse>;
        runForensics: (filePath: string) => Promise<DistributionTypes.IPCResponse<DistributionTypes.ForensicsReport>>;
        packageITMSP: (releaseId: string) => Promise<DistributionTypes.PackageResponse>;
        calculateTax: (data: DistributionTypes.TaxCalculationData) => Promise<DistributionTypes.IPCResponse<DistributionTypes.TaxReport>>;
        certifyTax: (userId: string, data: DistributionTypes.TaxCertificationData) => Promise<DistributionTypes.IPCResponse<DistributionTypes.TaxReport>>;
        executeWaterfall: (data: DistributionTypes.WaterfallData) => Promise<DistributionTypes.IPCResponse<DistributionTypes.WaterfallReport>>;
        validateMetadata: (metadata: DistributionTypes.IngestionMetadata) => Promise<DistributionTypes.IPCResponse<DistributionTypes.ValidationReport>>;
        generateISRC: (options?: DistributionTypes.ISRCGenerationOptions) => Promise<DistributionTypes.ISRCResponse>;
        generateUPC: (options?: DistributionTypes.UPCGenerationOptions) => Promise<DistributionTypes.UPCResponse>;
        registerRelease: (metadata: unknown, releaseId?: string) => Promise<DistributionTypes.IPCResponse<unknown>>;
        generateDDEX: (metadata: DistributionTypes.IngestionMetadata) => Promise<DistributionTypes.IngestionResponse>;
        generateContentIdCSV: (data: DistributionTypes.ContentIdData) => Promise<DistributionTypes.CSVResponse<DistributionTypes.ContentIdReport>>;
        generateBWARM: (data: DistributionTypes.BWarmData) => Promise<DistributionTypes.CSVResponse<unknown>>;
        checkMerlinStatus: (data: DistributionTypes.MerlinCheckData) => Promise<DistributionTypes.IPCResponse<DistributionTypes.MerlinReport>>;
        transmit: (config: DistributionTypes.SFTPConfig) => Promise<DistributionTypes.IPCResponse<DistributionTypes.SFTPReport>>;
        packageSpotify: (releaseId: string, stagingPath: string, outputPath?: string) => Promise<DistributionTypes.IPCResponse<{ status: string; batchId?: string; packagePath?: string; trackCount?: number }>>;
        deliverApple: (command: string, bundlePath: string) => Promise<DistributionTypes.IPCResponse<{ status: string; action?: string; output?: string }>>;
        validateXSD: (xmlContent: string) => Promise<DistributionTypes.IPCResponse<{ valid: boolean; mode: string; errors: string[]; warnings: string[]; summary: string }>>;
        listRemoteFiles: (config: Omit<DistributionTypes.SFTPConfig, 'localPath'>) => Promise<string[]>;
        downloadRemoteFile: (config: Omit<DistributionTypes.SFTPConfig, 'localPath'>) => Promise<string>;
        // Item 350: Typed submitRelease + onSubmitProgress (replaces `as any` casts)
        submitRelease: (releaseData: unknown) => Promise<{ success: boolean; error?: string; report?: { sftp_skipped?: boolean } }>;
        onSubmitProgress: (callback: (event: { step?: string; status?: string; progress?: number; detail?: string; log?: string }) => void) => () => void;
        onTransmitProgress: (callback: (event: { step?: string; status?: string; progress?: number; detail?: string; log?: string; percentage?: number }) => void) => () => void;
    };
    updater?: {
        check: () => Promise<{ available: boolean; version?: string; error?: string }>;
        install: () => Promise<void>;
        download?: (version?: string) => Promise<{ mode: 'browser' | 'in-place' | 'unavailable'; error?: string }>;
        setChannel: (channel: 'stable' | 'beta') => Promise<void>;
        setSource: (source: 'github' | 'firebase') => Promise<void>;
        getConfig: () => Promise<{
            channel: 'stable' | 'beta';
            source: 'github' | 'firebase';
            isAvailable: boolean;
            installMode?: 'browser' | 'in-place';
            releaseName?: string;
            releaseNumber?: number;
            technicalVersion?: string;
        }>;
        onChecking: (callback: () => void) => () => void;
        onAvailable: (callback: (info: { version: string }) => void) => () => void;
        onNotAvailable: (callback: () => void) => () => void;
        onProgress: (callback: (data: { percent: number; bytesPerSecond: number; transferred: number; total: number }) => void) => () => void;
        onDownloaded: (callback: (info: { version: string }) => void) => () => void;
        onError: (callback: (err: { message: string }) => void) => () => void;
    };

    // Security IPC bridge (Electron-only)
    security?: {
        rotateCredentials: (options: { serviceName: string }) => Promise<{ success: boolean; error?: string }>;
        scanVulnerabilities: (options: { scope: string }) => Promise<{ success: boolean; scan?: { scope: string; vulnerabilities: unknown[]; score: number }; error?: string }>;
        applyWatermark?: (options: { fileId: string; text: string; invisible?: boolean }) => Promise<{ success: boolean; watermarkedFileId?: string; error?: string }>;
    };

    // Brand analysis IPC bridge (Electron-only)
    brand?: {
        analyzeConsistency: (assetPath: string, brandKit: Record<string, unknown>) => Promise<{ success: boolean; report?: unknown; issues?: unknown[]; error?: string }>;
    };

    // Publicist IPC bridge (Electron-only)
    publicist?: {
        generatePdf: (data: unknown) => Promise<{ success: boolean; filePath?: string; path?: string; message?: string; error?: string }>;
    };

    // Marketing analysis IPC bridge (Electron-only)
    marketing?: {
        analyzeTrends: (data: unknown) => Promise<{ success: boolean; trends?: unknown; error?: string }>;
    };

    // Built-in Task Scheduler (Neural Sync + background jobs)
    scheduler?: {
        register: (request: SchedulerTypes.CreateTaskRequest) => Promise<{ success: boolean; task?: SchedulerTypes.ScheduledTask; error?: string }>;
        cancel: (taskId: string) => Promise<{ success: boolean; error?: string }>;
        setEnabled: (taskId: string, enabled: boolean) => Promise<{ success: boolean; error?: string }>;
        status: () => Promise<{ success: boolean; status?: SchedulerTypes.SchedulerStatus; error?: string }>;
        get: (taskId: string) => Promise<{ success: boolean; task?: SchedulerTypes.ScheduledTask; error?: string }>;
        onTick: (callback: (event: SchedulerTypes.SchedulerTickEvent) => void) => () => void;
        onNeuralSync: (callback: (payload: unknown) => void) => () => void;
        onRoyaltySync: (callback: (payload: unknown) => void) => () => void;
        onDistributionHealth: (callback: (payload: unknown) => void) => () => void;
        onFinanceSnapshot: (callback: (payload: unknown) => void) => () => void;
        onWorkflowFlush: (callback: (payload: unknown) => void) => () => void;
    };

    // Format Intelligence & Capability Foundry
    foundry?: {
        grantSession: (req: { sessionId: string; ownerUserId?: string; ttlMs?: number }) => Promise<{ success: boolean; error?: string; expiresAt?: number }>;
        revokeGrant: (req: { sessionId: string }) => Promise<{ success: boolean; error?: string }>;
        readFile: (filePath: string) => Promise<{ success: boolean; content?: string; sha256?: string; sizeBytes?: number; error?: string }>;
        getMetadata: (filePath: string) => Promise<{ success: boolean; size?: number; modifiedAt?: string; error?: string }>;
        saveHypothesis: (req: { sessionId: string; formatId: string; ledgerJson: string }) => Promise<{ success: boolean; path?: string; error?: string; savedAt?: string }>;
        loadHypothesis: (req: { formatId: string }) => Promise<{ success: boolean; ledgerJson?: string; error?: string }>;
        listHypotheses: () => Promise<{ success: boolean; formatIds?: string[]; error?: string }>;
        bookStatement: (req: { sessionId: string; statementId: string; normalizedReportJson: string }) => Promise<{ success: boolean; bookedAt?: string; receiptHash?: string; error?: string }>;
    };
    // Web3 / Ethereum Integration
    web3?: {
        executeTransaction: (data: Web3TransactionPayload) => Promise<{ success: boolean; txHash?: string; status?: string; isSimulated?: boolean; blockNumber?: number; gasUsed?: number; rpcUrl?: string; error?: string }>;
        getProviderMetadata: () => Promise<Web3ProviderMetadata | { success: false; error: string }>;
        setRpcUrl: (rpcUrl: string | null) => Promise<{ success: boolean; error?: string }>;
        getBalance: (address: string) => Promise<{ success: boolean; balance?: string; unit?: string; isSimulated?: boolean; error?: string }>;
    };
    // Pinata / IPFS Integration
    pinata?: {
        uploadFile: (file: number[], filename: string) => Promise<{ success: boolean; IpfsHash?: string; PinSize?: number; Timestamp?: string; error?: string }>;
    };

    // Sonic Bridge — watches a DAW bounce folder for new audio (Electron-only)
    sonicBridge?: {
        /** Opens a native folder picker, then watches that folder. Resolves with the chosen path. */
        watchFolder: () => Promise<{ success: boolean; path?: string; error?: string }>;
        stopWatching: () => Promise<{ success: boolean }>;
        /** Subscribe to new-bounce events. Returns an unsubscribe function. */
        onNewBounce: (callback: (bounce: SonicBridgeBounce) => void) => (() => void);
    };
    // DAW Integration (Ableton/Logic/FL Studio Link)
    daw?: {
        getConnectionInfo: () => Promise<{ url: string; token: string } | null>;
        start: () => Promise<boolean>;
        stop: () => Promise<boolean>;
        getState: () => Promise<DAWState | null>;
        onStateChanged: (callback: (state: DAWState) => void) => () => void;
    };
    // Local Upscale Engine (ISSUE-323) — real-esrgan-ncnn-vulkan in main process
    upscale?: {
        ensureEngine: () => Promise<{ enginePath: string; version: string; fromCache: boolean }>;
        probe: () => Promise<{ enginePresent: boolean; gpuReady: boolean; detail: string }>;
        run: (req: { requestId: string; dataUrl: string; scale: 2 | 4; model?: string; tilePx?: number }) =>
            Promise<{ outputDataUrl: string; durationMs: number }>;
        onProgress: (callback: (progress: { requestId: string; fraction: number }) => void) => () => void;
    };
    // Blender 3D Engine integration
    blender?: {
        cancelRender: (requestId: string) => Promise<boolean>;
        getStatus: () => Promise<import('@/services/blender/types').BlenderStatus>;
        listTemplates: () => Promise<import('@/services/blender/types').BlenderTemplateInfo[]>;
        renderMusicVideo: (req: import('@/services/blender/types').BlenderRenderRequest) => Promise<{ success: boolean; outputPath: string; error?: string }>;
        pairSession: (token: string) => Promise<boolean>;
        sendLiveCommand: (action: string, params?: Record<string, unknown>) => Promise<unknown>;
        onProgress: (callback: (progress: import('@/services/blender/types').BlenderRenderProgress) => void) => () => void;
    };
    // Rights Registration Screen Control & Browser Copilot (ISSUE-1511)
    rightsCopilot?: {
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
        }) => Promise<{ success: boolean; sessionId?: string; portalUrl?: string; error?: string }>;
        executeStep?: (req: {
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
        }) => Promise<{
            success: boolean;
            status?: string;
            requiresUserAction?: boolean;
            extractedValue?: string;
            error?: string;
        }>;
        closeSession: (req?: { sessionId?: string }) => Promise<{ success: boolean; error?: string }>;
        getSessionStatus: () => Promise<{ success: boolean; data?: { isActive: boolean; sessionId?: string; portalTarget?: string; manifestId?: string; status?: string }; error?: string }>;
        onSessionStatusChanged: (callback: (status: unknown) => void) => () => void;
    };

    // Boardroom Native Browser (WebContentsView Workspace Engine)
    boardroomBrowser?: {
        attach: (options?: { initialUrl?: string }) => Promise<{ success: boolean; state?: { url: string; title: string; isLoading: boolean; canGoBack: boolean; canGoForward: boolean; error: string | null }; error?: string }>;
        setBounds: (bounds: { x: number; y: number; width: number; height: number; visible?: boolean }) => Promise<{ success: boolean; error?: string }>;
        navigate: (url: string) => Promise<{ success: boolean; url?: string; error?: string }>;
        goBack: () => Promise<{ success: boolean; error?: string }>;
        goForward: () => Promise<{ success: boolean; error?: string }>;
        reload: () => Promise<{ success: boolean; error?: string }>;
        captureContext: () => Promise<{ success: boolean; data?: { url: string; title: string; text: string }; error?: string }>;
        detach: () => Promise<{ success: boolean; error?: string }>;
        openExternal: (url?: string) => Promise<{ success: boolean; error?: string }>;
        onStateChange: (callback: (state: { url: string; title: string; isLoading: boolean; canGoBack: boolean; canGoForward: boolean; error: string | null }) => void) => () => void;
    };
}

declare global {
    interface Window {
        electronAPI?: ElectronAPI;
        MSStream?: unknown; // Legacy iOS detection

        // Vendor-prefixed Web APIs
        webkitAudioContext?: typeof AudioContext;

        // Google Maps auth failure callback
        gm_authFailure?: () => void;

        // Google Analytics
        gtag?: (...args: unknown[]) => void;

        // Legacy browser detection
        opera?: unknown;

        // Dev-only debug exposure (see store/index.ts, AudioIntelligenceService.ts)
        audioIntelligence?: unknown;
        useStore?: unknown;
    }

    interface Navigator {
        standalone?: boolean; // iOS PWA detection
        wakeLock?: {
            request: (type: 'screen') => Promise<unknown>;
        };
    }
}

export { };
