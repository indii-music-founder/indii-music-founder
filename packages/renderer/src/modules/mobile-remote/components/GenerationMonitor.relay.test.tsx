/**
 * Structural: the relay service and store are test doubles. These pin how the
 * phone reacts when a relay listener dies; they are not live sync evidence.
 */
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import GenerationMonitor from '@/modules/mobile-remote/components/GenerationMonitor';

const relay = vi.hoisted(() => ({
    responseFeedErrors: [] as Array<(error: unknown) => void>,
    responseFeedSubscriptions: 0,
    sendCommand: vi.fn(),
    onResponse: vi.fn(),
    cancelCommand: vi.fn(),
}));

vi.mock('@/core/store', () => ({
    useStore: (selector: (state: Record<string, unknown>) => unknown) => selector({
        isGenerating: false,
        prompt: '',
        currentModule: 'dashboard',
        isAgentProcessing: false,
    }),
}));

vi.mock('@/services/agent/RemoteRelayService', () => ({
    remoteRelayService: {
        onAllCommands: (callback: (commands: unknown[]) => void) => {
            callback([]);
            return vi.fn();
        },
        onAllResponses: (callback: (responses: unknown[]) => void, onError?: (error: unknown) => void) => {
            relay.responseFeedSubscriptions++;
            if (onError) relay.responseFeedErrors.push(onError);
            callback([]);
            return vi.fn();
        },
        sendCommand: relay.sendCommand,
        onResponse: relay.onResponse,
        cancelCommand: relay.cancelCommand,
    },
}));

const permissionDenied = () => Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });

describe('GenerationMonitor relay listener failures', () => {
    beforeEach(() => {
        relay.responseFeedErrors = [];
        relay.responseFeedSubscriptions = 0;
        relay.sendCommand.mockReset().mockResolvedValue('gen-1');
        relay.onResponse.mockReset().mockReturnValue(vi.fn());
        relay.cancelCommand.mockReset().mockResolvedValue(true);
    });

    it('reports a dead gallery feed instead of the empty state, and resubscribes on Retry', async () => {
        render(<GenerationMonitor isPaired />);
        expect(screen.getByText('Remote Creative')).toBeInTheDocument();

        act(() => relay.responseFeedErrors[0]!(permissionDenied()));

        expect(await screen.findByRole('alert')).toHaveTextContent('Studio history stopped syncing');
        expect(screen.queryByText('Remote Creative')).toBeNull();

        fireEvent.click(screen.getByRole('button', { name: 'Retry sync' }));
        await waitFor(() => expect(relay.responseFeedSubscriptions).toBe(2));
        expect(screen.queryByRole('alert')).toBeNull();
    });

    async function startGeneration() {
        render(<GenerationMonitor isPaired />);
        const input = screen.getByPlaceholderText('Describe visual concept…');
        fireEvent.change(input, { target: { value: 'neon skyline' } });
        fireEvent.keyDown(input, { key: 'Enter' });
        await screen.findByText('Studio Generating…');
        const call = relay.onResponse.mock.calls.find(args => args[0] === 'gen-1');
        expect(call).toBeDefined();
        const onError = call![2] as ((error: unknown) => void) | undefined;
        expect(onError).toBeTypeOf('function');
        return onError!;
    }

    it('stops waiting and cancels an unclaimed generation when its result listener dies', async () => {
        const onError = await startGeneration();

        act(() => onError(permissionDenied()));

        await waitFor(() => expect(screen.queryByText('Studio Generating…')).toBeNull());
        expect(relay.cancelCommand).toHaveBeenCalledWith('gen-1');
        expect(await screen.findByText(/was cancelled before it started — no cost incurred/i)).toBeInTheDocument();
    });

    it('tells the user to check Studio when the desktop had already claimed the generation', async () => {
        relay.cancelCommand.mockResolvedValue(false);
        const onError = await startGeneration();

        act(() => onError(permissionDenied()));

        expect(await screen.findByText(/desktop already started this generation/i)).toBeInTheDocument();
        // The status card leaves through an exit animation.
        await waitFor(() => expect(screen.queryByText('Studio Generating…')).toBeNull());
    });
});
