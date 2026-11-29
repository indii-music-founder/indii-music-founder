import { act, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ setShared: vi.fn() }));

vi.mock('@/modules/boardroom/components/boardroomBrowserEndpoint', () => ({
    resolveBoardroomBrowserEndpoint: () => 'wss://browser.example.com/boardroom',
}));
vi.mock('@/core/context/ToastContext', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }) }));
vi.mock('@/core/store', () => {
    const state = {
        boardroomBrowserUrl: 'https://members.ascap.com/', setBoardroomBrowserUrl: mocks.setShared,
        addReferencedAsset: vi.fn(), activeAgents: [], toggleAgent: vi.fn(), agentHistory: [],
        isAgentProcessing: false, setBoardroomHostedBrowserActive: vi.fn(), takeBoardroomControl: vi.fn(),
        grantBoardroomControl: vi.fn(), requestBoardroomBrowserGrant: vi.fn(),
    };
    return { useStore: Object.assign((selector: (value: typeof state) => unknown) => selector(state), {
        getState: () => state, subscribe: () => () => {}, setState: vi.fn(),
    }) };
});
vi.mock('@/services/agent/registry', () => ({ agentRegistry: { get: () => undefined, getAll: () => [] } }));
vi.mock('@/services/agent/boardroomMission', () => ({ stopBoardroomMission: vi.fn() }));
vi.mock('@/config/typesafeJudgments', () => ({ judgeBoardroomWebpageSemantics: vi.fn() }));
vi.mock('@/services/firebase', () => ({
    auth: {
        authStateReady: async () => undefined,
        currentUser: { isAnonymous: false, getIdToken: async () => 'token' },
    },
}));

import { BoardroomBrowserView } from '@/modules/boardroom/components/BoardroomBrowserView';

class FakeSocket {
    static OPEN = 1;
    static instances: FakeSocket[] = [];
    readyState = 1;
    binaryType = 'blob';
    onopen?: () => void;
    onmessage?: (event: { data: string }) => void;
    onclose?: () => void;
    send = vi.fn();
    close = vi.fn();
    constructor() { FakeSocket.instances.push(this); }
}

// Regression: ISSUE-1733 — a room with no saved address never remembered hosted browsing.
describe('hosted browser in a Meeting Room', () => {
    beforeEach(() => {
        FakeSocket.instances = [];
        vi.clearAllMocks();
        vi.stubGlobal('WebSocket', FakeSocket);
    });
    afterEach(() => { vi.unstubAllGlobals(); });

    const visit = (url: string) => FakeSocket.instances[0]!.onmessage!({
        data: JSON.stringify({ type: 'state', url, controller: 'artist' }),
    });

    it('remembers pages visited before the room has an address of its own', async () => {
        const onBrowserUrlChange = vi.fn();
        render(<BoardroomBrowserView onBrowserUrlChange={onBrowserUrlChange} />);
        await waitFor(() => expect(FakeSocket.instances).toHaveLength(1), { timeout: 5000 });
        await waitFor(() => expect(FakeSocket.instances[0]!.onmessage).toBeTypeOf('function'));

        // Two pages can arrive before React renders the first one.
        act(() => {
            visit('https://www.themlc.com/');
            visit('https://www.themlc.com/search');
        });

        expect(onBrowserUrlChange.mock.calls.map(call => call[0])).toEqual([
            'https://www.themlc.com/',
            'https://www.themlc.com/search',
        ]);
        expect(mocks.setShared).not.toHaveBeenCalled();
        expect(screen.queryByText('Loading live browser…')).not.toBeInTheDocument();
    });

    it('still ignores a page that arrives after the room was sent somewhere else', async () => {
        const onBrowserUrlChange = vi.fn();
        const view = render(<BoardroomBrowserView browserUrl="https://www.themlc.com/" onBrowserUrlChange={onBrowserUrlChange} />);
        await waitFor(() => expect(FakeSocket.instances[0]?.onmessage).toBeTypeOf('function'), { timeout: 5000 });

        view.rerender(<BoardroomBrowserView browserUrl="https://members.ascap.com/" onBrowserUrlChange={onBrowserUrlChange} />);
        act(() => visit('https://www.themlc.com/late'));

        expect(onBrowserUrlChange).not.toHaveBeenCalled();
    });
});
