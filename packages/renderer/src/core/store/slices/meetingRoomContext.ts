import type { StoreState } from '@/core/store/types';

type MeetingRoomContextState = Partial<Pick<StoreState, 'currentModule' | 'conversationMode' | 'activeMeetingRoomId'>>;

/**
 * The Meeting Room that owns the foreground conversation, or null.
 *
 * Boardroom HQ is a full-screen overlay: it leaves `currentModule` on the page
 * underneath. While it is open, `currentModule === 'meeting-rooms'` alone does
 * not mean the artist is talking to the room.
 */
export function resolveActiveMeetingRoomId(state: MeetingRoomContextState): string | null {
    if (state.currentModule !== 'meeting-rooms' || state.conversationMode === 'boardroom') return null;
    return state.activeMeetingRoomId ?? null;
}
