import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { create, type StoreApi, type UseBoundStore } from 'zustand';
import { buildAgentSessionState, AgentSessionSlice, AgentMessage } from '@/core/store/slices/agent/agentSessionSlice';

/**
 * A conversation arrives without the bytes of its stored attachments. The
 * store fetches them one message at a time, when that message is shown.
 */
describe('agentSessionSlice on-demand attachments', () => {
    type Loaded = Array<{ mimeType: string; base64: string; filename?: string; loadFailed?: boolean } | null> | null;
    let store: UseBoundStore<StoreApi<AgentSessionSlice>>;
    let loadMessageAttachments: ReturnType<typeof vi.fn<(sessionId: string, messageId: string) => Promise<Loaded>>>;

    const waiting = (filename: string) => ({ mimeType: 'image/png', base64: '', filename, deferred: true });
    const message = (id: string, attachments: AgentMessage['attachments']): AgentMessage =>
        ({ id, role: 'user', text: id, timestamp: 1, attachments });

    const open = (sessionId: string, messages: AgentMessage[], active = true) => store.setState(state => ({
        sessions: {
            ...state.sessions,
            [sessionId]: {
                id: sessionId, title: sessionId, createdAt: 1, updatedAt: 1, messages,
                messageStorage: 'subcollection', participants: ['indii'],
            },
        },
        ...(active ? { activeSessionId: sessionId, agentHistory: messages } : {}),
    }));

    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => { });
        loadMessageAttachments = vi.fn<(sessionId: string, messageId: string) => Promise<Loaded>>();
        store = create<AgentSessionSlice>()((set, get) => buildAgentSessionState(set, get, async () => ({
            createSession: vi.fn(),
            appendMessage: vi.fn(),
            deleteSession: vi.fn(),
            subscribeToMessages: vi.fn(),
            loadMessageAttachments,
        })));
    });

    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('fills in the waiting attachments of the requested message only', async () => {
        open('thread', [message('m1', [waiting('a.png')]), message('m2', [waiting('b.png')])]);
        loadMessageAttachments.mockResolvedValue([{ mimeType: 'image/png', base64: 'AAAA', filename: 'a.png' }]);

        await store.getState().loadMessageAttachments('thread', 'm1');

        expect(loadMessageAttachments).toHaveBeenCalledExactlyOnceWith('thread', 'm1');
        const [first, second] = store.getState().sessions.thread!.messages;
        expect(first!.attachments).toEqual([{ mimeType: 'image/png', base64: 'AAAA', filename: 'a.png' }]);
        expect(second!.attachments).toEqual([waiting('b.png')]);
        expect(store.getState().agentHistory).toBe(store.getState().sessions.thread!.messages);
    });

    it('keeps bytes that are already here and fills only the slots still waiting', async () => {
        const local = { mimeType: 'image/png', base64: 'LOCAL', filename: 'mine.png' };
        open('thread', [message('m1', [local, waiting('b.png')])]);
        loadMessageAttachments.mockResolvedValue([
            { mimeType: 'image/png', base64: 'REMOTE-COPY', filename: 'mine.png' },
            { mimeType: 'image/png', base64: 'BBBB', filename: 'b.png' },
        ]);

        await store.getState().loadMessageAttachments('thread', 'm1');

        expect(store.getState().sessions.thread!.messages[0]!.attachments).toEqual([
            local,
            { mimeType: 'image/png', base64: 'BBBB', filename: 'b.png' },
        ]);
    });

    it('shares one download between requests made while it is in flight', async () => {
        open('thread', [message('m1', [waiting('a.png')])]);
        let finish!: (value: Loaded) => void;
        loadMessageAttachments.mockReturnValue(new Promise<Loaded>(resolve => { finish = resolve; }));

        const first = store.getState().loadMessageAttachments('thread', 'm1');
        const second = store.getState().loadMessageAttachments('thread', 'm1');
        await vi.waitFor(() => expect(loadMessageAttachments).toHaveBeenCalled());
        finish([{ mimeType: 'image/png', base64: 'AAAA', filename: 'a.png' }]);
        await Promise.all([first, second]);

        expect(loadMessageAttachments).toHaveBeenCalledTimes(1);
        expect(store.getState().sessions.thread!.messages[0]!.attachments![0]!.base64).toBe('AAAA');
    });

    it('shows a failed download as failed, and tries again when asked again', async () => {
        open('thread', [message('m1', [waiting('a.png')])]);
        loadMessageAttachments.mockResolvedValueOnce([{ mimeType: 'image/png', base64: '', filename: 'a.png', loadFailed: true }]);

        await store.getState().loadMessageAttachments('thread', 'm1');
        expect(store.getState().sessions.thread!.messages[0]!.attachments).toEqual([
            { mimeType: 'image/png', base64: '', filename: 'a.png', loadFailed: true },
        ]);

        // The next snapshot offers the attachment again.
        open('thread', [message('m1', [waiting('a.png')])]);
        loadMessageAttachments.mockResolvedValueOnce([{ mimeType: 'image/png', base64: 'AAAA', filename: 'a.png' }]);
        await store.getState().loadMessageAttachments('thread', 'm1');

        expect(loadMessageAttachments).toHaveBeenCalledTimes(2);
        expect(store.getState().sessions.thread!.messages[0]!.attachments![0]!.base64).toBe('AAAA');
    });

    it('leaves the conversation untouched when there is nothing to hand over', async () => {
        const messages = [message('m1', [waiting('a.png')])];
        open('thread', messages);
        loadMessageAttachments.mockResolvedValue(null);

        await store.getState().loadMessageAttachments('thread', 'm1');

        expect(store.getState().sessions.thread!.messages).toBe(messages);
        expect(store.getState().agentHistory).toBe(messages);
    });

    it('does not replace the conversation on screen when the message belongs to another one', async () => {
        const onScreen = [message('visible', [])];
        open('front', onScreen);
        open('behind', [message('m1', [waiting('a.png')])], false);
        loadMessageAttachments.mockResolvedValue([{ mimeType: 'image/png', base64: 'AAAA', filename: 'a.png' }]);

        await store.getState().loadMessageAttachments('behind', 'm1');

        expect(store.getState().sessions.behind!.messages[0]!.attachments![0]!.base64).toBe('AAAA');
        expect(store.getState().agentHistory).toBe(onScreen);
    });

    it('survives a download that throws and allows another attempt', async () => {
        open('thread', [message('m1', [waiting('a.png')])]);
        loadMessageAttachments.mockRejectedValueOnce(new Error('offline'));

        await expect(store.getState().loadMessageAttachments('thread', 'm1')).resolves.toBeUndefined();
        expect(store.getState().sessions.thread!.messages[0]!.attachments).toEqual([waiting('a.png')]);

        loadMessageAttachments.mockResolvedValueOnce([{ mimeType: 'image/png', base64: 'AAAA', filename: 'a.png' }]);
        await store.getState().loadMessageAttachments('thread', 'm1');
        expect(store.getState().sessions.thread!.messages[0]!.attachments![0]!.base64).toBe('AAAA');
    });
});
