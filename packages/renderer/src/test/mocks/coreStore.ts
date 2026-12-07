import { vi } from 'vitest';
import { createMeetingRoomStoreMock } from '@/test/meetingRoomStoreMock';

/**
 * The `@/core/store` module every renderer test gets from `test/setup.ts`: a
 * signed-in user profile with an ID, and the store slices components read.
 * `vi.mock('@/core/store', () => createCoreStoreMock())` in the setup file calls
 * this once per test file, so each file starts from a fresh state.
 */
/* eslint-disable @typescript-eslint/no-explicit-any -- loose mock state, as it was in setup.ts */
export function createCoreStoreMock() {
    const mockState: Record<string, any> = {
        userProfile: {
            id: 'test-uid',
            email: 'test@test.com',
            displayName: 'Solis Music',
            bio: 'Independent neo-soul producer and songwriter.',
            brandKit: {
                releaseDetails: {
                    genre: 'Neo-Soul',
                },
                socials: {
                    spotify: 'https://spotify.com/artist/solis',
                },
            },
        },
        currentOrganizationId: 'org-123',
        organizations: [{ id: 'org-123', plan: 'enterprise' }],
        inventory: { assets: [] },
        currentModule: 'dashboard',
        setModule: vi.fn(async (m: string) => {
            mockState.currentModule = m;
        }),
        app: { currentModule: 'dashboard' },
        auth: { status: 'authenticated' },
        backgroundJobs: [],
        isJobMonitorOpen: false,
        uploadQueue: [],
        isUploadQueueOpen: false,
        addJob: vi.fn(),
        updateJobProgress: vi.fn(),
        updateJobStatus: vi.fn(),
        removeJob: vi.fn(),
        // crm slice
        crm: {
            campaigns: [],
            loading: false,
            error: null,
        },
        fetchCampaigns: vi.fn().mockResolvedValue(undefined),
        subscribeToCampaigns: vi.fn(() => vi.fn()),
        createCampaign: vi.fn().mockResolvedValue('camp-1'),
        deleteCampaign: vi.fn().mockResolvedValue(undefined),
        clearCompletedJobs: vi.fn(),
        toggleJobMonitor: vi.fn(),
        addUploadItems: vi.fn(),
        updateUploadProgress: vi.fn(),
        updateUploadStatus: vi.fn(),
        removeUploadItem: vi.fn(),
        clearCompletedUploads: vi.fn(),
        toggleUploadQueue: vi.fn(),
        loadBoardroomMessages: vi.fn().mockResolvedValue(vi.fn()),
        loadUserProfile: vi.fn().mockResolvedValue(undefined),
        agentHistory: [],
        addAgentMessage: vi.fn(),
        addMessageToSession: vi.fn(),
        clearAgentHistory: vi.fn(),
        updateAgentMessage: vi.fn(),
        removeAgentMessage: vi.fn(),
        setAgentStatus: vi.fn(),
        updateTaskProgress: vi.fn(),
        addNotification: vi.fn(),
        setLoading: vi.fn(),
        clearHistory: vi.fn(),
        startSession: vi.fn(),
        endSession: vi.fn(),
        setActiveSessionId: vi.fn(),
        registerSubscription: vi.fn(() => () => { }),
        setHasUnsavedChanges: vi.fn(),
        consumeHandoff: vi.fn(() => null),
        pinToClipboard: vi.fn(),
        sendToModule: vi.fn(),
        sessions: {},
        activeSessionId: null,
        createSession: vi.fn().mockReturnValue('new-session-id'),
        setActiveSession: vi.fn(),
        generatedHistory: [],
        // Agent UI slice — required by AgentService.sendMessage (ISSUE-045)
        isAgentProcessing: false,
        setAgentProcessing: vi.fn(),
        // Agent task slice — required by BatchingStatus & TaskTracker
        batchingTasks: [],
        clearCompletedBatchTasks: vi.fn(),
        addBatchingTask: vi.fn(),
        updateBatchingTask: vi.fn(),
        dispatchBatchQueue: vi.fn(),
        // Agent orchestration slice
        activeLoops: {},
        setActiveLoops: vi.fn(),
        updateLoopExecution: vi.fn(),
        // Audio player slice — required by AudioPIPPlayer
        currentTrack: null,
        isPlaying: false,
        volume: 1,
        isPIPVisible: false,
        pauseTrack: vi.fn(() => {
            mockState.isPlaying = false;
        }),
        resumeTrack: vi.fn(() => {
            mockState.isPlaying = true;
        }),
        stopTrack: vi.fn(() => {
            mockState.isPlaying = false;
            mockState.currentTrack = null;
            mockState.isPIPVisible = false;
        }),
        setVolume: vi.fn(),
        updatePlaybackProgress: vi.fn(),
        setFrequencyData: vi.fn(),

        // Project Canvas slice
        currentCanvas: null,
        canvasBlocks: [],
        canvasEdges: [],
        selectedBlockIds: [],
        canvasViewport: { x: 0, y: 0, zoom: 1 },
        activeCanvasTool: 'select',
        isCanvasSaving: false,
        isCanvasDirty: false,
        canvasSaveError: null,
        canvasLastSavedAt: null,
        canvasHistoryPast: [],
        canvasHistoryFuture: [],
        loadProjectCanvas: vi.fn().mockResolvedValue(undefined),
        setCanvasViewport: vi.fn((vp) => { Object.assign(mockState.canvasViewport, vp); }),
        setActiveCanvasTool: vi.fn((tool) => { mockState.activeCanvasTool = tool; }),
        selectCanvasBlock: vi.fn((id, multi) => {
            if (multi) mockState.selectedBlockIds.push(id);
            else mockState.selectedBlockIds = [id];
        }),
        clearCanvasSelection: vi.fn(() => { mockState.selectedBlockIds = []; }),
        addCanvasBlock: vi.fn((block) => {
            const id = `block_${Date.now()}`;
            mockState.canvasBlocks.push({ id, ...block });
            return id;
        }),
        updateCanvasBlockPosition: vi.fn(),
        updateCanvasBlockSize: vi.fn(),
        updateCanvasBlock: vi.fn(),
        removeCanvasBlockPlacement: vi.fn((id) => {
            mockState.canvasBlocks = mockState.canvasBlocks.filter((b: any) => b.id !== id);
        }),
        addCanvasEdge: vi.fn((sourceBlockId: string, targetBlockId: string, relationship: any, label?: string) => {
            const id = `edge_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const newEdge = {
                id,
                canvasId: mockState.currentCanvas?.id || 'default_canvas',
                projectId: mockState.currentProjectId || 'default_proj',
                sourceBlockId,
                targetBlockId,
                relationship,
                label,
                createdAt: Date.now(),
            };
            mockState.canvasEdges = [...(mockState.canvasEdges || []), newEdge];
            return id;
        }),
        removeCanvasEdge: vi.fn((id: string) => {
            mockState.canvasEdges = (mockState.canvasEdges || []).filter((e: any) => e.id !== id);
        }),
        pushCanvas: vi.fn((payload: any) => {
            mockState.canvasPanels = [...(mockState.canvasPanels || []), payload];
        }),
        undoCanvas: vi.fn(),
        redoCanvas: vi.fn(),
        saveProjectCanvas: vi.fn().mockResolvedValue(undefined),
        retryCanvasSave: vi.fn().mockResolvedValue(undefined),
        resetProjectCanvas: vi.fn(),

        // Meeting Room slice
        ...createMeetingRoomStoreMock(),

        // Notes slice
        notes: [],
        selectedNoteId: null,
        notesLoading: false,
        notesSyncError: null,
        addNote: vi.fn((noteData: any) => {
            const id = `note_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
            const newNote = {
                ...noteData,
                id,
                createdAt: Date.now(),
                updatedAt: Date.now(),
            };
            mockState.notes = [newNote, ...(mockState.notes || [])];
            return id;
        }),
        updateNote: vi.fn((id: string, updates: any) => {
            mockState.notes = (mockState.notes || []).map((n: any) =>
                n.id === id ? { ...n, ...updates, updatedAt: Date.now() } : n
            );
        }),
        deleteNote: vi.fn((id: string) => {
            mockState.notes = (mockState.notes || []).filter((n: any) => n.id !== id);
        }),
        setSelectedNote: vi.fn((id: string | null) => {
            mockState.selectedNoteId = id;
        }),
        loadNotesFromCloud: vi.fn().mockResolvedValue(undefined),
        setRegistrationFocus: vi.fn((focus: any) => { mockState.registrationFocus = focus; }),
        setRegistrationIntelligenceMessage: vi.fn((msg: string) => { mockState.registrationIntelligenceMessage = msg; }),
    };

    const useStoreMock = Object.assign(
        vi.fn((selector) => selector ? selector(mockState) : mockState),
        {
            getState: vi.fn(() => mockState),
            setState: vi.fn((patch) => Object.assign(mockState, typeof patch === 'function' ? patch(mockState) : patch)),
            subscribe: vi.fn(() => () => { })
        }
    );

    const mockAgentUIState: Record<string, any> = {
        conversationMode: 'orchestrated',
        isLiveConversationActive: false,
        liveConversationPhase: 'idle',
        activeSpeakingAgentId: null,
        agentVoiceOverrides: {},
        setConversationMode: vi.fn((mode: any) => { mockAgentUIState.conversationMode = mode; }),
        setLiveConversationActive: vi.fn((active: boolean) => { mockAgentUIState.isLiveConversationActive = active; }),
        setLiveConversationPhase: vi.fn((phase: any) => { mockAgentUIState.liveConversationPhase = phase; }),
        setActiveSpeakingAgentId: vi.fn((agentId: any) => { mockAgentUIState.activeSpeakingAgentId = agentId; }),
        setAgentVoiceOverride: vi.fn((agentId: string, voice: string) => {
            mockAgentUIState.agentVoiceOverrides[agentId] = voice;
        }),
        resetLiveConversationState: vi.fn(() => {
            mockAgentUIState.isLiveConversationActive = false;
            mockAgentUIState.liveConversationPhase = 'idle';
            mockAgentUIState.activeSpeakingAgentId = null;
        }),
    };

    const useAgentUIStoreMock = Object.assign(
        vi.fn((selector) => selector ? selector(mockAgentUIState) : mockAgentUIState),
        {
            getState: vi.fn(() => mockAgentUIState),
            setState: vi.fn((patch) => Object.assign(mockAgentUIState, typeof patch === 'function' ? patch(mockAgentUIState) : patch)),
            subscribe: vi.fn(() => () => { })
        }
    );

    return {
        useStore: useStoreMock,
        useAgentUIStore: useAgentUIStoreMock,
        isConversationMode: (val: unknown) => typeof val === 'string' && ['orchestrated', 'boardroom', 'department', 'direct'].includes(val),
    };
}
