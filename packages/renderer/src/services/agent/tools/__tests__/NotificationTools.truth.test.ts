import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const addDoc = vi.fn();
const firebase = { db: {}, auth: { currentUser: { uid: 'artist-1' } as { uid: string } | null } };
vi.mock('@/services/firebase', () => firebase);
vi.mock('firebase/firestore', () => ({
    collection: (..._args: unknown[]) => 'notifications-ref',
    addDoc: (...args: unknown[]) => addDoc(...args),
    serverTimestamp: () => 'now',
}));

import { NotificationTools } from '@/services/agent/tools/NotificationTools';

type ToolResult = { success: boolean; message?: string; data?: Record<string, unknown>; metadata?: Record<string, unknown> };
const send = () =>
    (NotificationTools.send_notification as unknown as (a: Record<string, unknown>) => Promise<ToolResult>)({
        title: 'Release is live',
        body: 'Your single is on Spotify.',
    });

function setPermission(permission: NotificationPermission) {
    const ctor = vi.fn() as unknown as typeof Notification;
    Object.defineProperty(ctor, 'permission', { value: permission, configurable: true });
    vi.stubGlobal('Notification', ctor);
    return ctor;
}

/**
 * ISSUE-1738: no screen reads `users/{uid}/notifications`, so the tool must not
 * tell the agent that the user will see a stored notification somewhere.
 */
describe('send_notification says only what happened (ISSUE-1738)', () => {
    beforeEach(() => {
        addDoc.mockReset();
        addDoc.mockResolvedValue({ id: 'n1' });
        firebase.auth.currentUser = { uid: 'artist-1' };
    });
    afterEach(() => vi.unstubAllGlobals());

    it('reports a shown desktop notification as shown', async () => {
        setPermission('granted');
        const result = await send();
        expect(result.success).toBe(true);
        expect(result.data).toMatchObject({ desktopDelivered: true, persisted: true });
        expect(result.message).toMatch(/shown to user/i);
    });

    it('does not promise a notification center when the desktop notification is blocked', async () => {
        setPermission('denied');
        const result = await send();
        expect(result.success).toBe(true);
        expect(result.data).toMatchObject({ desktopDelivered: false, persisted: true });
        expect(result.message).not.toMatch(/notification cent(er|re)/i);
        expect(result.message).toMatch(/tell the user directly/i);
    });

    it('reports persisted: false and fails when nothing was shown or saved', async () => {
        setPermission('denied');
        addDoc.mockRejectedValue(new Error('offline'));
        const result = await send();
        expect(result.success).toBe(false);
        expect(result.metadata?.errorCode).toBe('NOTIF_NOT_DELIVERED');
    });

    it('does not claim it saved anything when no one is signed in', async () => {
        setPermission('granted');
        firebase.auth.currentUser = null;
        const result = await send();
        expect(result.success).toBe(true);
        expect(result.data).toMatchObject({ desktopDelivered: true, persisted: false });
        expect(addDoc).not.toHaveBeenCalled();
    });
});
