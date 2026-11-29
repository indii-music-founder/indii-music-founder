import { describe, expect, it, vi, beforeEach } from 'vitest';
import { createStore } from 'zustand/vanilla';

vi.mock('@/services/agent/SessionService', () => ({
    sessionService: {
        createSession: vi.fn(async () => 'session'),
        updateSession: vi.fn(async () => undefined),
        deleteSession: vi.fn(async () => undefined),
        appendMessage: vi.fn(async () => undefined),
        subscribeToMessages: vi.fn(() => () => {}),
    },
}));

import { createAgentSlice } from '@/core/store/slices/agent';
import { createAppSlice } from '@/core/store/slices/appSlice';
import { createMeetingRoomSlice } from '@/core/store/slices/meetingRoomSlice';
import { resolveActiveMeetingRoomId } from '@/core/store/slices/meetingRoomContext';
import { ContextResolver } from '@/services/agent/components/ContextResolver';
import { useStore } from '@/core/store';
import type { StoreState } from '@/core/store/types';

function createTestStore() {
    return createStore<StoreState>()((set, get, api) => ({
        ...createAppSlice(set as never, get as never, api as never),
        ...createAgentSlice(set as never, get as never, api as never),
        ...createMeetingRoomSlice(set, get, api),
        currentProjectId: 'proj-1',
        currentModule: 'meeting-rooms',
    }) as unknown as StoreState);
}

describe('meeting room context (ISSUE-1733)', () => {
    let store: ReturnType<typeof createTestStore>;
    let directId: string;
    let roomId: string;

    beforeEach(() => {
        store = createTestStore();
        directId = store.getState().createSession('Direct chat');
        store.getState().setActiveSession(directId);
        roomId = store.getState().createMeetingRoom({ title: 'Sync Licensing QA Room' });
    });

    const activeNamespace = () => store.getState().sessions[store.getState().activeSessionId!]?.namespace;

    it('does not resolve the room underneath Boardroom HQ', () => {
        expect(resolveActiveMeetingRoomId(store.getState())).toBe(roomId);

        store.getState().setConversationMode('boardroom');

        expect(activeNamespace()).toBe('boardroom');
        expect(store.getState().activeMeetingRoomId).toBe(roomId);
        expect(resolveActiveMeetingRoomId(store.getState())).toBeNull();
    });

    it('returns null off the Meeting Rooms page and when no room is open', () => {
        expect(resolveActiveMeetingRoomId({ currentModule: 'creative', activeMeetingRoomId: roomId })).toBeNull();
        expect(resolveActiveMeetingRoomId({ currentModule: 'meeting-rooms', activeMeetingRoomId: null })).toBeNull();
        expect(resolveActiveMeetingRoomId({})).toBeNull();
    });

    it('returns to the open room when Boardroom closes over the Meeting Rooms page', () => {
        store.getState().setConversationMode('boardroom');
        store.getState().setConversationMode('department');

        expect(store.getState().activeSessionId).toBe(roomId);
    });

    it('never restores a room session into another module after leaving Boardroom', () => {
        store.getState().setConversationMode('boardroom');
        expect(store.getState().lastDirectSessionId).toBe(directId);

        // Boardroom "Open in Full Studio" changes the module before closing.
        store.setState({ currentModule: 'creative' });
        store.getState().setConversationMode('direct');

        expect(store.getState().activeSessionId).toBe(directId);
        expect(activeNamespace()).toBeUndefined();
    });

    it('ignores a stale lastDirectSessionId that points at a room', () => {
        store.setState({ currentModule: 'creative', lastDirectSessionId: roomId });
        store.getState().setConversationMode('direct');

        expect(store.getState().activeSessionId).toBe(directId);
    });

    it('keeps the open room active when the artist switches projects', () => {
        store.getState().setProject('proj-2');

        expect(store.getState().currentProjectId).toBe('proj-2');
        expect(store.getState().activeSessionId).toBe(roomId);
    });

    it('releases the room session when the last room is archived', () => {
        store.getState().archiveMeetingRoom(roomId);

        expect(store.getState().activeMeetingRoomId).toBeNull();
        expect(store.getState().activeSessionId).toBe(directId);
    });

    it('builds agent context from Boardroom, not the room underneath', async () => {
        const sessions = store.getState().sessions;
        const read = vi.spyOn(useStore, 'getState');
        const base = { ...store.getState(), sessions, activeMeetingRoomId: roomId, agentHistory: [], activeAgents: ['marketing'], projects: [] };

        read.mockReturnValue({ ...base, conversationMode: 'boardroom' } as StoreState);
        const boardroom = await new ContextResolver().resolveContext();
        expect(boardroom.conversationMode).toBe('boardroom');
        expect(boardroom.meetingRoomSessionId).toBeUndefined();
        expect(boardroom.seatedAgents).toEqual(['marketing']);

        read.mockReturnValue({ ...base, conversationMode: 'direct' } as StoreState);
        const room = await new ContextResolver().resolveContext();
        expect(room.meetingRoomSessionId).toBe(roomId);
    });
});
