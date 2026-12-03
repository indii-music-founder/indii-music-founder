import { describe, it, expect, vi, beforeEach } from 'vitest';
import { Timestamp } from 'firebase/firestore';

const mocks = vi.hoisted(() => ({
    isFirebaseE2EMockEnabled: vi.fn(() => false),
    currentUser: null as { uid: string } | null,
    addDoc: vi.fn(),
    runTransaction: vi.fn(),
    updateDoc: vi.fn(),
    onSnapshot: vi.fn(),
}));

vi.mock('@/utils/e2eMode', () => ({
    isFirebaseE2EMockEnabled: mocks.isFirebaseE2EMockEnabled,
}));

vi.mock('@/services/firebase', () => ({
    db: {},
    get auth() {
        return { get currentUser() { return mocks.currentUser; } };
    },
}));

vi.mock('firebase/firestore', async (importOriginal) => {
    const actual = await importOriginal<typeof import('firebase/firestore')>();
    return {
        ...actual,
        collection: vi.fn(() => ({ __collection: true })),
        doc: vi.fn(() => ({ __doc: true })),
        addDoc: mocks.addDoc,
        runTransaction: mocks.runTransaction,
        updateDoc: mocks.updateDoc,
        onSnapshot: mocks.onSnapshot,
        query: vi.fn(() => ({ __query: true })),
        serverTimestamp: vi.fn(() => 'server-timestamp'),
    };
});

import {
    isFreshDesktopState,
    isFreshStudioState,
    isPrivateIP,
    relayTimestampToMillis,
    serializeRemoteResponse,
    resolveRemoteCommandExecutionTarget,
    remoteRelayService,
    studioStateFreshnessRemainingMs,
    DESKTOP_HEARTBEAT_STALE_MS as _DESKTOP_HEARTBEAT_STALE_MS,
    type DesktopState
} from '@/services/agent/RemoteRelayService';

describe('serializeRemoteResponse (ISSUE-981)', () => {
    it('uses the same terminal contract without undefined optional fields', () => {
        expect(serializeRemoteResponse({ commandId: 'c1', text: 'done' })).toEqual({
            commandId: 'c1', text: 'done', isStreaming: false, isFinal: true,
        });
    });

    it('preserves optional response metadata and marks streaming responses non-final', () => {
        expect(serializeRemoteResponse({ commandId: 'c2', text: 'working', isStreaming: true, agentId: 'brand', imageUrls: ['https://x/image.png'], videoUrls: ['https://x/video.mp4'], boardroomMessageId: 'm1' })).toEqual({
            commandId: 'c2', text: 'working', isStreaming: true, isFinal: false,
            agentId: 'brand', imageUrls: ['https://x/image.png'], videoUrls: ['https://x/video.mp4'], boardroomMessageId: 'm1',
        });
    });
});

describe('RemoteRelayService - dispatchTask (ISSUE-982)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.isFirebaseE2EMockEnabled.mockReturnValue(false);
        mocks.currentUser = null;
    });

    it('throws instead of returning null when no user is authenticated', async () => {
        mocks.currentUser = null;

        await expect(
            remoteRelayService.dispatchTask({ type: 'live_moment', payload: { noteText: 'hello' } })
        ).rejects.toThrow('Not authenticated');

        expect(mocks.addDoc).not.toHaveBeenCalled();
    });

    it('returns a real durable task ID when authenticated', async () => {
        mocks.currentUser = { uid: 'user-1' };
        mocks.addDoc.mockResolvedValue({ id: 'doc-123' });

        const id = await remoteRelayService.dispatchTask({ type: 'live_moment', payload: { noteText: 'hello' } });

        expect(id).toBe('doc-123');
        expect(mocks.addDoc).toHaveBeenCalledTimes(1);
    });

    it('returns a synthetic non-null ID in E2E mock mode without touching Firestore', async () => {
        mocks.isFirebaseE2EMockEnabled.mockReturnValue(true);
        mocks.currentUser = null;

        const id = await remoteRelayService.dispatchTask({ type: 'live_moment', payload: { noteText: 'hello' } });

        expect(id).toBeTruthy();
        expect(mocks.addDoc).not.toHaveBeenCalled();
    });
});

describe('RemoteRelayService - claimDispatchTask (ISSUE-984)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.isFirebaseE2EMockEnabled.mockReturnValue(false);
        mocks.currentUser = { uid: 'user-1' };
    });

    it('wins the claim and flips pending → processing when the task is still pending', async () => {
        const txUpdate = vi.fn();
        mocks.runTransaction.mockImplementation(async (_db, updateFn) => {
            const tx = {
                get: vi.fn().mockResolvedValue({ exists: () => true, data: () => ({ status: 'pending' }) }),
                update: txUpdate,
            };
            return updateFn(tx);
        });

        const claimed = await remoteRelayService.claimDispatchTask('task-1');

        expect(claimed).toBe(true);
        expect(txUpdate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'processing' }));
    });

    it('loses the claim without writing when another listener already claimed it', async () => {
        const txUpdate = vi.fn();
        mocks.runTransaction.mockImplementation(async (_db, updateFn) => {
            const tx = {
                get: vi.fn().mockResolvedValue({ exists: () => true, data: () => ({ status: 'processing' }) }),
                update: txUpdate,
            };
            return updateFn(tx);
        });

        const claimed = await remoteRelayService.claimDispatchTask('task-1');

        expect(claimed).toBe(false);
        expect(txUpdate).not.toHaveBeenCalled();
    });

    it('loses the claim when the task no longer exists', async () => {
        mocks.runTransaction.mockImplementation(async (_db, updateFn) => {
            const tx = { get: vi.fn().mockResolvedValue({ exists: () => false, data: () => undefined }), update: vi.fn() };
            return updateFn(tx);
        });

        expect(await remoteRelayService.claimDispatchTask('task-1')).toBe(false);
    });

    it('returns false (not throw) when the transaction itself fails', async () => {
        mocks.runTransaction.mockRejectedValue(new Error('Firestore unavailable'));

        await expect(remoteRelayService.claimDispatchTask('task-1')).resolves.toBe(false);
    });

    it('returns false without touching Firestore when no user is authenticated', async () => {
        mocks.currentUser = null;

        expect(await remoteRelayService.claimDispatchTask('task-1')).toBe(false);
        expect(mocks.runTransaction).not.toHaveBeenCalled();
    });
});

describe('RemoteRelayService - cancelCommand (ISSUE-989)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.isFirebaseE2EMockEnabled.mockReturnValue(false);
        mocks.currentUser = { uid: 'user-1' };
    });

    it('cancels a still-pending command before the desktop claims it', async () => {
        const txUpdate = vi.fn();
        mocks.runTransaction.mockImplementation(async (_db, updateFn) => {
            const tx = {
                get: vi.fn().mockResolvedValue({ exists: () => true, data: () => ({ status: 'pending' }) }),
                update: txUpdate,
            };
            return updateFn(tx);
        });

        const cancelled = await remoteRelayService.cancelCommand('cmd-1');

        expect(cancelled).toBe(true);
        expect(txUpdate).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'cancelled' }));
    });

    it('cannot cancel a command the desktop already claimed — reports honestly instead of no-op-succeeding', async () => {
        const txUpdate = vi.fn();
        mocks.runTransaction.mockImplementation(async (_db, updateFn) => {
            const tx = {
                get: vi.fn().mockResolvedValue({ exists: () => true, data: () => ({ status: 'processing' }) }),
                update: txUpdate,
            };
            return updateFn(tx);
        });

        const cancelled = await remoteRelayService.cancelCommand('cmd-1');

        expect(cancelled).toBe(false);
        expect(txUpdate).not.toHaveBeenCalled();
    });

    it('returns false for a nonexistent command', async () => {
        mocks.runTransaction.mockImplementation(async (_db, updateFn) => {
            const tx = { get: vi.fn().mockResolvedValue({ exists: () => false, data: () => undefined }), update: vi.fn() };
            return updateFn(tx);
        });

        expect(await remoteRelayService.cancelCommand('missing-command-id')).toBe(false);
    });

    it('returns false (not throw) when the transaction itself fails', async () => {
        mocks.runTransaction.mockRejectedValue(new Error('Firestore unavailable'));

        await expect(remoteRelayService.cancelCommand('cmd-1')).resolves.toBe(false);
    });

    it('returns false without touching Firestore when no user is authenticated', async () => {
        mocks.currentUser = null;

        expect(await remoteRelayService.cancelCommand('cmd-1')).toBe(false);
        expect(mocks.runTransaction).not.toHaveBeenCalled();
    });
});

describe('RemoteRelayService - relayTimestampToMillis', () => {
    it('handles numeric timestamps', () => {
        expect(relayTimestampToMillis(123456789)).toBe(123456789);
    });

    it('handles Firestore Timestamp objects', () => {
        const ts = Timestamp.fromMillis(987654321);
        expect(relayTimestampToMillis(ts)).toBe(987654321);
    });

    it('handles mock/undefined timestamps gracefully', () => {
        expect(relayTimestampToMillis(undefined)).toBe(0);
    });
});

describe('RemoteRelayService - isPrivateIP', () => {
    it('identifies localhost and 127.0.0.1 as private', () => {
        expect(isPrivateIP('localhost')).toBe(true);
        expect(isPrivateIP('127.0.0.1')).toBe(true);
    });

    it('identifies Class A private IP space', () => {
        expect(isPrivateIP('10.0.0.1')).toBe(true);
        expect(isPrivateIP('10.255.255.255')).toBe(true);
        expect(isPrivateIP('10.1.2.3')).toBe(true);
    });

    it('identifies Class C private IP space', () => {
        expect(isPrivateIP('192.168.1.1')).toBe(true);
        expect(isPrivateIP('192.168.100.254')).toBe(true);
    });

    it('identifies Class B private IP space within correct boundaries', () => {
        expect(isPrivateIP('172.16.0.1')).toBe(true);
        expect(isPrivateIP('172.31.255.255')).toBe(true);
        expect(isPrivateIP('172.15.255.255')).toBe(false); // Below range
        expect(isPrivateIP('172.32.0.1')).toBe(false); // Above range
    });

    it('handles public IP addresses', () => {
        expect(isPrivateIP('8.8.8.8')).toBe(false);
        expect(isPrivateIP('1.1.1.1')).toBe(false);
        expect(isPrivateIP('google.com')).toBe(false);
    });

    it('fails on IPv6 loopback / local hosts (Boundary check)', () => {
        // Since isPrivateIP only checks IPv4 prefixes, IPv6 loops will fail
        expect(isPrivateIP('::1')).toBe(false);
        expect(isPrivateIP('[::1]')).toBe(false);
        expect(isPrivateIP('fe80::1')).toBe(false);
    });
});

describe('RemoteRelayService - isFreshDesktopState', () => {
    const createMockState = (millis: number, online = true): DesktopState => ({
        currentModule: 'dashboard',
        isAgentProcessing: false,
        activeSessionId: 'session-123',
        online,
        timestamp: Timestamp.fromMillis(millis)
    });

    it('returns false for offline state regardless of timestamp recency', () => {
        const now = Date.now();
        const state = createMockState(now, false);
        expect(isFreshDesktopState(state, now)).toBe(false);
    });

    it('returns true for perfectly synchronized and recent state', () => {
        const now = Date.now();
        const state = createMockState(now - 10000, true); // 10s old
        expect(isFreshDesktopState(state, now)).toBe(true);
    });

    it('returns false for state older than heartbeat window + skew tolerance', () => {
        const now = Date.now();
        // staleMs = 120s, CLOCK_SKEW_TOLERANCE_MS = 30s. Total threshold = 150s.
        const state = createMockState(now - 151000, true); // 151s old
        expect(isFreshDesktopState(state, now)).toBe(false);
    });

    it('handles negative clock skew (phone clock is behind server clock)', () => {
        const now = Date.now();
        // Server clock is 20s ahead of phone (timestamp is now + 20s)
        const state = createMockState(now + 20000, true);
        expect(isFreshDesktopState(state, now)).toBe(true);
    });

    it('rejects state when clock skew exceeds 30s (phone clock is 40s behind server)', () => {
        const now = Date.now();
        // Server clock is 160s ahead of phone
        const state = createMockState(now + 160000, true);
        expect(isFreshDesktopState(state, now)).toBe(false);
    });

    it('rejects state when phone clock is ahead of server clock and difference is > 150s', () => {
        const now = Date.now();
        // Phone clock is 160s ahead of server (timestamp is now - 160s)
        const state = createMockState(now - 160000, true);
        expect(isFreshDesktopState(state, now)).toBe(false);
    });

    it('demonstrates vulnerability: healthy heartbeat is rejected due to clock skew', () => {
        const now = Date.now();
        // Desktop heartbeat was sent 5 seconds ago (very fresh on the server).
        // However, the phone's clock has a drift of 35 seconds relative to server.
        // So the phone calculates the timestamp difference as:
        // Phone clock is ahead of server by 146 seconds.
        // timestamp = now - 151000 (heartbeat 5s ago + 146s drift = 151s difference).
        // Math.abs(now - timestamp) = 151000.
        // Since 151000 > 150000 (120s stale threshold + 30s skew tolerance),
        // the phone considers the desktop offline, even though it was active 5s ago!
        const state = createMockState(now - 151000, true);
        expect(isFreshDesktopState(state, now)).toBe(false);
    });
});

describe('RemoteRelayService - heartbeat-advance freshness (cache-hit forgery fix)', () => {
    const now = Date.now();
    const createStudioState = (heartbeatMillis: number): DesktopState => ({
        currentModule: 'dashboard',
        isAgentProcessing: false,
        activeSessionId: 'session-123',
        online: true,
        role: 'studio',
        studioInstanceId: 'studio-window-1',
        listenerReady: true,
        timestamp: Timestamp.fromMillis(heartbeatMillis),
    });

    it('rejects a stale online doc re-delivered from the Firestore cache on (re)subscribe', () => {
        // The exact Controller symptom: Studio died hours ago leaving
        // online:true; every subscription's first snapshot re-serves that doc.
        // A fresh receipt stamp used to certify it "connected" for a full
        // stale window — now only a witnessed heartbeat advance may do that.
        const staleHeartbeat = createStudioState(now - 10 * 60_000);
        expect(isFreshDesktopState(staleHeartbeat, now)).toBe(false);
        expect(isFreshStudioState(staleHeartbeat, now)).toBe(false);
        expect(studioStateFreshnessRemainingMs(staleHeartbeat, now)).toBe(0);
    });

    it('accepts a genuinely recent first snapshot without an advance witness', () => {
        expect(isFreshDesktopState(createStudioState(now - 10_000), now)).toBe(true);
    });

    it('lets a witnessed heartbeat advance rescue heavy phone-clock skew', () => {
        // Heartbeat looks 151s old by wall clock (e.g. phone clock ahead), but
        // this subscription watched the timestamp VALUE change 5s ago — local
        // monotonic evidence beats skew-distorted wall clocks.
        const rescued = {
            ...createStudioState(now - 151_000),
            _heartbeatAdvancedAtMs: now - 5_000,
        };
        expect(isFreshDesktopState(rescued, now)).toBe(true);
        expect(isFreshStudioState(rescued, now)).toBe(true);
    });

    it('expires the freshness lease from the advance receipt, not wall-clock age', () => {
        // The scheduled stale edge must mirror the predicate: 120s of LOCAL
        // time since the last witnessed advance, independent of skew.
        const rescued = {
            ...createStudioState(now - 151_000),
            _heartbeatAdvancedAtMs: now - _DESKTOP_HEARTBEAT_STALE_MS + 1000,
        };
        expect(isFreshDesktopState(rescued, now)).toBe(true);
        expect(studioStateFreshnessRemainingMs(rescued, now)).toBe(1000);

        const expired = {
            ...createStudioState(now - 151_000),
            _heartbeatAdvancedAtMs: now - _DESKTOP_HEARTBEAT_STALE_MS - 1000,
        };
        expect(isFreshDesktopState(expired, now)).toBe(false);
        expect(studioStateFreshnessRemainingMs(expired, now)).toBe(0);
    });
});

describe('RemoteRelayService - Studio executor lease (ISSUE-1025)', () => {
    const now = Date.now();
    const baseState: DesktopState = {
        currentModule: 'dashboard',
        isAgentProcessing: false,
        activeSessionId: 'session-123',
        online: true,
        timestamp: Timestamp.fromMillis(now),
    };

    it('does not treat a generic authenticated-client heartbeat as a Studio', () => {
        expect(isFreshDesktopState(baseState, now)).toBe(true);
        expect(isFreshStudioState(baseState, now)).toBe(false);
    });

    it('requires a fresh ready Studio lease before declaring the Studio connected', () => {
        expect(isFreshStudioState({
            ...baseState,
            role: 'studio',
            studioInstanceId: 'studio-window-1',
            listenerReady: true,
        }, now)).toBe(true);

        expect(isFreshStudioState({
            ...baseState,
            role: 'studio',
            studioInstanceId: 'studio-window-1',
            listenerReady: false,
        }, now)).toBe(false);
    });

    it('uses the complete heartbeat + skew window when scheduling the stale edge', () => {
        const studioState: DesktopState = {
            ...baseState,
            role: 'studio',
            studioInstanceId: 'studio-window-1',
            listenerReady: true,
        };

        expect(studioStateFreshnessRemainingMs(studioState, now)).toBe(150_000);
        expect(studioStateFreshnessRemainingMs(studioState, now + 149_999)).toBe(1);
        expect(studioStateFreshnessRemainingMs(studioState, now + 150_001)).toBe(0);
    });
});

describe('RemoteRelayService - command ownership (ISSUE-1025)', () => {
    it('uses the explicit target over text heuristics', () => {
        expect(resolveRemoteCommandExecutionTarget({
            text: '[GENERATE_IMAGE] cover art',
            executionTarget: 'cloud',
        })).toBe('cloud');
    });

    it('keeps established Studio controls on the Studio queue for legacy clients', () => {
        expect(resolveRemoteCommandExecutionTarget({ text: '[WAKE]' })).toBe('studio');
        expect(resolveRemoteCommandExecutionTarget({ text: '[SHOW]' })).toBe('studio');
    });

    it('assigns unmarked chat to Cloud instead of letting Cloud and Studio race', () => {
        expect(resolveRemoteCommandExecutionTarget({ text: 'Hi Boardroom' })).toBe('cloud');
    });
});

describe('RemoteRelayService - updateDispatchTaskStatus (dispatch receipt contract)', () => {
    beforeEach(() => {
        mocks.currentUser = { uid: 'user-abc123' };
        mocks.updateDoc.mockReset();
        mocks.updateDoc.mockResolvedValue(undefined);
    });

    it('marks processing with a pickedUpAt server timestamp', async () => {
        await remoteRelayService.updateDispatchTaskStatus('task-1', 'processing');

        expect(mocks.updateDoc).toHaveBeenCalledTimes(1);
        const [, payload] = mocks.updateDoc.mock.calls[0];
        expect(payload).toEqual({ status: 'processing', pickedUpAt: 'server-timestamp' });
    });

    it('stamps completedAt for terminal statuses and carries error/result receipts', async () => {
        await remoteRelayService.updateDispatchTaskStatus('task-2', 'failed', { code: 'EXECUTION_ERROR', message: 'boom' });
        expect(mocks.updateDoc.mock.calls[0][1]).toEqual({
            status: 'failed',
            completedAt: 'server-timestamp',
            error: { code: 'EXECUTION_ERROR', message: 'boom' },
        });

        await remoteRelayService.updateDispatchTaskStatus('task-3', 'completed', undefined, { noteId: 'note-9' });
        expect(mocks.updateDoc.mock.calls[1][1]).toEqual({
            status: 'completed',
            completedAt: 'server-timestamp',
            result: { noteId: 'note-9' },
        });
    });

    it('writes nothing when unauthenticated — no anonymous status mutations', async () => {
        mocks.currentUser = null;
        await remoteRelayService.updateDispatchTaskStatus('task-4', 'completed');
        expect(mocks.updateDoc).not.toHaveBeenCalled();
    });
});

describe('RemoteRelayService - feed listener errors reach the caller (RELAY_FEED_LISTENER_ERROR_SWALLOWED)', () => {
    beforeEach(() => {
        mocks.currentUser = { uid: 'user-1' };
        mocks.onSnapshot.mockReset();
        mocks.onSnapshot.mockReturnValue(vi.fn());
    });

    // Firestore terminates a listener after its error callback fires; a caller that
    // is never told keeps rendering an empty or frozen feed with no way to recover.
    const listenerErrorCallback = () => {
        const call = mocks.onSnapshot.mock.calls.at(-1) as unknown[];
        return call[2] as (error: unknown) => void;
    };

    it.each([
        ['onAllCommands', (onError: (e: unknown) => void) => remoteRelayService.onAllCommands(vi.fn(), onError)],
        ['onAllResponses', (onError: (e: unknown) => void) => remoteRelayService.onAllResponses(vi.fn(), onError)],
        ['onResponse', (onError: (e: unknown) => void) => remoteRelayService.onResponse('command-1', vi.fn(), onError)],
    ])('%s forwards a listener error to onError', (_name, subscribe) => {
        const onError = vi.fn();
        subscribe(onError);
        const error = Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });

        listenerErrorCallback()(error);

        expect(onError).toHaveBeenCalledWith(error);
    });

    it('still tolerates callers that pass no onError', () => {
        remoteRelayService.onAllCommands(vi.fn());
        expect(() => listenerErrorCallback()(new Error('offline'))).not.toThrow();
    });
});
