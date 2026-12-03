// Structural store checks with an injected service; these do not prove live persistence.
// Acceptance requires a genuine account creating and reopening each conversation type.
import { describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand';
import { toast } from '@/core/context/ToastContext';
import { SessionPersistenceConflict } from '@/services/agent/SessionPersistenceConflict';
import { buildAgentSessionState, type AgentMessage, type AgentSessionSlice } from '@/core/store/slices/agent/agentSessionSlice';

vi.mock('@/core/context/ToastContext', () => ({ toast: { error: vi.fn() } }));

describe('new session persistence ordering', () => {
    it('waits for creation and the first message before deleting the conversation', async () => {
        let finish!: () => void;
        const service = {
            createSession: vi.fn(() => new Promise<string>(resolve => { finish = () => resolve('created'); })),
            appendMessage: vi.fn().mockResolvedValue(undefined),
            deleteSession: vi.fn().mockResolvedValue(undefined),
            subscribeToMessages: vi.fn(() => () => {}),
        };
        const store = createStore<AgentSessionSlice>()((set, get) => buildAgentSessionState(set, get, async () => service));
        const id = store.getState().createSession('New', ['indii']);
        store.getState().addAgentMessage({ id: 'first', role: 'user', text: 'Hi', timestamp: 1 });
        store.getState().deleteSession(id);
        await vi.waitFor(() => expect(service.createSession).toHaveBeenCalledTimes(1));
        expect(service.appendMessage).not.toHaveBeenCalled();
        expect(service.deleteSession).not.toHaveBeenCalled();
        finish();
        await vi.waitFor(() => expect(service.deleteSession).toHaveBeenCalledWith(id));
        expect(service.appendMessage).toHaveBeenCalledWith(id, expect.objectContaining({ id: 'first' }));
        expect(service.appendMessage.mock.invocationCallOrder[0]).toBeLessThan(service.deleteSession.mock.invocationCallOrder[0]!);
    });

    // Regression: ISSUE-1760 — a new room listened before its document existed, was denied
    // once, and showed "Chat history could not be loaded" without ever listening again.
    it('listens for messages only after a new room exists on the server', async () => {
        let finish!: () => void;
        const service = {
            createSession: vi.fn(() => new Promise<string>(resolve => { finish = () => resolve('created'); })),
            appendMessage: vi.fn().mockResolvedValue(undefined),
            deleteSession: vi.fn().mockResolvedValue(undefined),
            subscribeToMessages: vi.fn(() => () => {}),
        };
        const store = createStore<AgentSessionSlice>()((set, get) => buildAgentSessionState(set, get, async () => service));
        const id = store.getState().createSession('Room', ['creative'], 'meeting-room');
        store.getState().setActiveSession(id);

        await vi.waitFor(() => expect(service.createSession).toHaveBeenCalledTimes(1));
        await new Promise(resolve => setTimeout(resolve, 20));
        expect(service.subscribeToMessages).not.toHaveBeenCalled();

        finish();
        await vi.waitFor(() => expect(service.subscribeToMessages).toHaveBeenCalledTimes(1));
        expect(service.subscribeToMessages).toHaveBeenCalledWith(id, expect.any(Function), expect.any(Function));
    });

    it('tells the artist when the open conversation could not be created', async () => {
        const error = vi.mocked(toast.error).mockClear();
        const service = {
            createSession: vi.fn().mockRejectedValue(new Error('Missing or insufficient permissions.')),
            appendMessage: vi.fn().mockResolvedValue(undefined),
            deleteSession: vi.fn().mockResolvedValue(undefined),
            subscribeToMessages: vi.fn(() => () => {}),
        };
        const store = createStore<AgentSessionSlice>()((set, get) => buildAgentSessionState(set, get, async () => service));
        const id = store.getState().createSession('Room', ['creative'], 'meeting-room');
        store.getState().setActiveSession(id);

        await vi.waitFor(() => expect(error).toHaveBeenCalledWith(expect.stringContaining('could not be saved')));
        expect(service.subscribeToMessages).not.toHaveBeenCalled();
    });

    it('does not automatically resubmit an append invalidated by a conversation clear', async () => {
        const service = {
            createSession: vi.fn().mockResolvedValue('created'),
            appendMessage: vi.fn().mockRejectedValue(new SessionPersistenceConflict('Conversation was cleared')),
            deleteSession: vi.fn().mockResolvedValue(undefined),
            subscribeToMessages: vi.fn(() => () => {}),
        };
        const store = createStore<AgentSessionSlice>()((set, get) => buildAgentSessionState(set, get, async () => service));
        const id = store.getState().createSession('New', ['indii']);
        store.getState().addAgentMessage({ id: 'stale-append', role: 'user', text: 'Keep locally', timestamp: 1 });
        await vi.waitFor(() => expect(store.getState().sessions[id]?.messages[0]?.saveStatus).toBe('failed'));
        expect(service.appendMessage).toHaveBeenCalledTimes(1);
        expect(store.getState().sessions[id]?.messages[0]?.text).toBe('Keep locally');
    });

    it('keeps the first message visible and marks it unsaved when creation fails', async () => {
        const service = {
            createSession: vi.fn().mockRejectedValue(new Error('offline')),
            appendMessage: vi.fn().mockResolvedValue(undefined),
            deleteSession: vi.fn().mockResolvedValue(undefined),
            subscribeToMessages: vi.fn(() => () => {}),
        };
        const store = createStore<AgentSessionSlice>()((set, get) => buildAgentSessionState(set, get, async () => service));
        const id = store.getState().createSession('New', ['indii']);
        store.getState().addAgentMessage({ id: 'unsaved-first', role: 'user', text: 'Keep this', timestamp: 1 });
        await vi.waitFor(() => expect(store.getState().sessions[id]?.messages).toEqual([
            expect.objectContaining({ id: 'unsaved-first', text: 'Keep this', saveStatus: 'failed' }),
        ]), { timeout: 4500 });
        expect(service.createSession).toHaveBeenCalledTimes(1);
        expect(service.appendMessage).not.toHaveBeenCalled();
    });

    it('preserves in-memory attachment payload when snapshot update reports loadFailed', async () => {
        let onMessages!: (messages: AgentMessage[]) => void;
        const service = {
            createSession: vi.fn().mockResolvedValue('created'),
            appendMessage: vi.fn().mockResolvedValue(undefined),
            deleteSession: vi.fn().mockResolvedValue(undefined),
            subscribeToMessages: vi.fn((_sessionId: string, onUpdate: (messages: AgentMessage[]) => void) => {
                onMessages = onUpdate;
                return () => {};
            }),
        };
        const store = createStore<AgentSessionSlice>()((set, get) => buildAgentSessionState(set, get, async () => service));
        store.getState().createSession('New', ['indii']);
        await vi.waitFor(() => expect(onMessages).toBeDefined());

        store.getState().addAgentMessage({
            id: 'att-msg-1',
            role: 'user',
            text: '',
            timestamp: 100,
            attachments: [{ mimeType: 'audio/wav', base64: 'UklGRg==', filename: 'demo.wav' }],
        });

        onMessages([
            {
                id: 'att-msg-1',
                role: 'user',
                text: '',
                timestamp: 100,
                attachments: [{ mimeType: 'audio/wav', base64: '', loadFailed: true }],
            },
        ]);

        expect(store.getState().agentHistory[0]?.attachments).toEqual([
            { mimeType: 'audio/wav', base64: 'UklGRg==', filename: 'demo.wav' },
        ]);
    });
});
