import { describe, it, expect, vi, beforeEach } from 'vitest';
import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import StudioWorkView from '@/modules/mobile-remote/components/StudioWorkView';
import { remoteRelayService } from '@/services/agent/RemoteRelayService';

const toastMocks = vi.hoisted(() => ({
    success: vi.fn(),
    error: vi.fn(),
    info: vi.fn(),
}));

vi.mock('@/core/context/ToastContext', () => ({
    useToast: () => toastMocks,
}));

vi.mock('@/modules/mobile-remote/components/AgentChat', () => ({
    default: () => <div data-testid="agent-chat-stub">Agent Chat Embedded</div>,
}));
vi.mock('@/modules/mobile-remote/components/GenerationMonitor', async (importOriginal) => ({
    ...await importOriginal<typeof import('@/modules/mobile-remote/components/GenerationMonitor')>(),
    default: ({ isPaired }: { isPaired: boolean }) => <div data-testid="generation-monitor">{isPaired ? 'Paired generator' : 'Offline generator'}</div>,
}));
vi.mock('@/modules/mobile-remote/components/CommandPad', () => ({
    default: ({ isPaired }: { isPaired: boolean }) => <div data-testid="command-pad">{isPaired ? 'Paired actions' : 'Offline actions'}</div>,
}));

let mockResponsesCallback: ((resps: unknown[]) => void) | null = null;
let mockResponsesError: ((error: unknown) => void) | null = null;

vi.mock('@/services/agent/RemoteRelayService', () => ({
    remoteRelayService: {
        onAllCommands: vi.fn((cb) => {
            cb([]);
            return () => {};
        }),
        onAllResponses: vi.fn((cb, onError) => {
            mockResponsesCallback = cb;
            mockResponsesError = onError ?? null;
            cb([]);
            return () => {};
        }),
        sendCommand: vi.fn(() => Promise.resolve('cmd-123')),
    },
}));

describe('StudioWorkView Component', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockResponsesCallback = null;
        mockResponsesError = null;
    });

    it('renders subtabs and shows empty state when no outputs exist', () => {
        render(<StudioWorkView isPaired={true} />);

        expect(screen.getByText('Flyers & Outputs')).toBeDefined();
        expect(screen.getByText('Agent Chat')).toBeDefined();
        expect(screen.getByText('No Studio Outputs Yet')).toBeDefined();
    });

    it('displays image output cards when relay responses contain imageUrls', async () => {
        render(<StudioWorkView isPaired={true} />);

        // Simulate new response with image wrapped in act
        act(() => {
            mockResponsesCallback?.([
                {
                    id: 'resp_1',
                    commandId: 'cmd_1',
                    text: 'Friday Night Show Flyer',
                    imageUrls: ['https://example.com/flyer1.png'],
                    timestamp: Date.now(),
                },
            ]);
        });

        await waitFor(() => {
            expect(screen.getByText('Friday Night Show Flyer')).toBeDefined();
            const img = screen.getByRole('img');
            expect(img.getAttribute('src')).toBe('https://example.com/flyer1.png');
        });
    });

    it('switches to Agent Chat sub-tab', async () => {
        render(<StudioWorkView isPaired={true} />);

        fireEvent.click(screen.getByText('Agent Chat'));

        await waitFor(() => {
            expect(screen.getByTestId('agent-chat-stub')).toBeDefined();
        });
    });

    it('exposes generation presets and actions from the studio navigation', async () => {
        render(<StudioWorkView isPaired={false} />);

        fireEvent.click(screen.getByRole('button', { name: 'Generate' }));
        await waitFor(() => expect(screen.getByTestId('generation-monitor')).toHaveTextContent('Offline generator'));

        fireEvent.click(screen.getByRole('button', { name: 'Actions' }));
        await waitFor(() => expect(screen.getByTestId('command-pad')).toHaveTextContent('Offline actions'));
    });

    it('submits a flyer generation request to desktop studio', async () => {
        render(<StudioWorkView isPaired={true} />);

        const input = screen.getByPlaceholderText('Create a flyer for Friday night show...');
        fireEvent.change(input, {
            target: { value: 'Tour kick-off in Chicago' },
        });

        fireEvent.submit(input.closest('form')!);

        await waitFor(() => {
            expect(remoteRelayService.sendCommand).toHaveBeenCalledWith(
                '[GENERATE_IMAGE] Tour kick-off in Chicago',
                'creative',
                expect.objectContaining({
                    type: 'generate_image',
                    aspectRatio: '4:5',
                }),
                'studio'
            );
        });
    });

    it('surfaces an error toast and keeps flyer prompt when Studio does not accept the command', async () => {
        vi.mocked(remoteRelayService.sendCommand).mockResolvedValueOnce(null);
        render(<StudioWorkView isPaired={true} />);

        const input = screen.getByPlaceholderText('Create a flyer for Friday night show...') as HTMLInputElement;
        fireEvent.change(input, {
            target: { value: 'Tour kick-off in Chicago' },
        });

        fireEvent.submit(input.closest('form')!);

        await waitFor(() => {
            expect(toastMocks.error).toHaveBeenCalledWith(
                'Studio did not accept the flyer request. Check connection and retry.'
            );
        });
        expect(toastMocks.success).not.toHaveBeenCalled();
        expect(input.value).toBe('Tour kick-off in Chicago');
    });

    it('renders JevRemoteHintBar on non-chat studio subtabs with Jev department guidance', async () => {
        const onNavigateRemoteTab = vi.fn();
        render(<StudioWorkView isPaired={true} activeDesktopModule="creative" onNavigateRemoteTab={onNavigateRemoteTab} />);

        const input = screen.getByPlaceholderText('Create a flyer for Friday night show...');
        fireEvent.change(input, { target: { value: 'Make a flyer for Friday night show' } });

        const hintBar = await screen.findByTestId('jev-remote-hint-bar');
        expect(hintBar).toHaveTextContent(/Jev · creative/i);
    });

    it('reports a dead outputs feed instead of claiming there are no outputs, and retries (structural)', async () => {
        render(<StudioWorkView isPaired={true} />);
        expect(mockResponsesError).toBeTypeOf('function');

        act(() => mockResponsesError!(Object.assign(new Error('denied'), { code: 'permission-denied' })));

        expect(await screen.findByRole('alert')).toHaveTextContent('Studio history stopped syncing');
        expect(screen.queryByText('No Studio Outputs Yet')).toBeNull();

        const subscriptionsBefore = vi.mocked(remoteRelayService.onAllResponses).mock.calls.length;
        fireEvent.click(screen.getByRole('button', { name: 'Retry sync' }));
        await waitFor(() => {
            expect(vi.mocked(remoteRelayService.onAllResponses).mock.calls.length).toBe(subscriptionsBefore + 1);
        });
        expect(screen.queryByRole('alert')).toBeNull();
        expect(screen.getByText('No Studio Outputs Yet')).toBeDefined();
    });

    it('does not report a flyer as downloaded when the image request fails (structural)', async () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        const fetchMock = vi.fn().mockResolvedValue({
            ok: false,
            status: 403,
            blob: () => Promise.resolve(new Blob(['<Error>AccessDenied</Error>'], { type: 'application/xml' })),
        });
        vi.stubGlobal('fetch', fetchMock);
        try {
            render(<StudioWorkView isPaired={true} />);
            act(() => {
                mockResponsesCallback?.([{
                    id: 'resp-1', commandId: 'cmd-1', text: 'Here is your flyer', agentId: 'creative',
                    isFinal: true, imageUrls: ['https://cdn.test/flyer.png'], timestamp: Date.now(),
                }]);
            });
            fireEvent.click(await screen.findByRole('button', { name: /download flyer 1/i }));

            await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('https://cdn.test/flyer.png'));
            await waitFor(() => expect(open).toHaveBeenCalledWith('https://cdn.test/flyer.png', '_blank'));
            expect(toastMocks.success).not.toHaveBeenCalledWith('Downloaded to phone.');
        } finally {
            vi.unstubAllGlobals();
            open.mockRestore();
        }
    });

    it('names the flyer prompt and its send control (REMOTE_UI_UNNAMED_CONTROLS)', () => {
        render(<StudioWorkView isPaired={true} />);
        expect(screen.getByRole('textbox', { name: 'Flyer prompt' })).toBeDefined();
        expect(screen.getByRole('button', { name: 'Send flyer request' })).toBeDefined();
    });
});
