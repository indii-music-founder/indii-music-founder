import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    saveRemoteSleepSettings,
    subscribeRemoteSleepSettings,
} from '@/services/remote/RemoteSettingsService';

const mocks = vi.hoisted(() => ({
    currentUid: 'user-remote-1' as string | undefined,
    doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
    onSnapshot: vi.fn(),
    setDoc: vi.fn(),
    serverTimestamp: vi.fn(() => 'MOCK_SERVER_TS'),
}));

vi.mock('@/services/firebase', () => ({
    db: {},
    get auth() {
        return { currentUser: mocks.currentUid ? { uid: mocks.currentUid } : null };
    },
}));

vi.mock('firebase/firestore', () => ({
    doc: mocks.doc,
    onSnapshot: mocks.onSnapshot,
    setDoc: mocks.setDoc,
    serverTimestamp: mocks.serverTimestamp,
}));

describe('RemoteSettingsService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.currentUid = 'user-remote-1';
    });

    it('subscribes to remoteSettings when signed in and returns a no-op unsubscribe when signed out', () => {
        const unsub = vi.fn();
        mocks.onSnapshot.mockReturnValue(unsub);
        const onData = vi.fn();
        const onError = vi.fn();

        const stop = subscribeRemoteSleepSettings(onData, onError);
        expect(stop).toBe(unsub);
        expect(mocks.doc).toHaveBeenCalledWith({}, 'users', 'user-remote-1', 'settings', 'remoteSettings');

        const [, cb, errCb] = mocks.onSnapshot.mock.calls[0]!;
        cb({ data: () => ({ sleepEnabled: true, autoSleepMinutes: 15 }) });
        expect(onData).toHaveBeenCalledWith({ sleepEnabled: true, autoSleepMinutes: 15 });

        errCb(new Error('network error'));
        expect(onError).toHaveBeenCalledWith(expect.any(Error));

        mocks.currentUid = undefined;
        const noopStop = subscribeRemoteSleepSettings(onData, onError);
        expect(typeof noopStop).toBe('function');
        expect(mocks.onSnapshot).toHaveBeenCalledTimes(1);
    });

    it('persists remote sleep settings with merge and serverTimestamp when signed in', async () => {
        mocks.setDoc.mockResolvedValue(undefined);
        await saveRemoteSleepSettings({ sleepEnabled: false, autoSleepMinutes: 30 });

        expect(mocks.setDoc).toHaveBeenCalledWith(
            { path: 'users/user-remote-1/settings/remoteSettings' },
            { sleepEnabled: false, autoSleepMinutes: 30, updatedAt: 'MOCK_SERVER_TS' },
            { merge: true },
        );

        mocks.currentUid = undefined;
        await saveRemoteSleepSettings({ sleepEnabled: true, autoSleepMinutes: 10 });
        expect(mocks.setDoc).toHaveBeenCalledTimes(1);
    });
});
