import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import MobileRemote from '@/modules/mobile-remote/MobileRemote';
import { MobileRemoteProviders } from '@/modules/mobile-remote/MobileRemoteProviders';
import { getRemoteConnectionPhase } from '@/modules/mobile-remote/RemoteConnectionState';
import { remoteRelayService } from '@/services/agent/RemoteRelayService';

vi.unmock('@/core/context/ToastContext');

const mockOnAuthStateChanged = vi.fn();
const relayMocks = vi.hoisted(() => ({
    desktopStateCallback: null as ((state: unknown) => void) | null,
    desktopStateErrorCallback: null as ((error: unknown) => void) | null,
    emitFreshStateOnSubscribe: true,
    isFreshStudioState: vi.fn(() => true),
    studioStateFreshnessRemainingMs: vi.fn(() => 60_000),
    signInWithCustomToken: vi.fn(),
}));

function filterDomProps(props: Record<string, unknown>): Record<string, unknown> {
    const invalid = ['whileTap', 'initial', 'animate', 'transition', 'layoutId', 'layout'];
    const filtered: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(props)) {
        if (!invalid.includes(key)) filtered[key] = value;
    }
    return filtered;
}

vi.mock('firebase/auth', () => ({
    onAuthStateChanged: (...args: unknown[]) => mockOnAuthStateChanged(...args),
    signInWithCustomToken: relayMocks.signInWithCustomToken,
}));

vi.mock('@/services/firebase', () => ({
    auth: {
        currentUser: null,
    },
}));

vi.mock('@/core/config/EndpointService', () => ({
    endpointService: {
        getFunctionUrl: vi.fn(() => 'https://example.test/redeemHandoffCode'),
    },
}));

vi.mock('@/services/agent/RemoteRelayService', () => ({
    DESKTOP_HEARTBEAT_STALE_MS: 1000,
    isFreshStudioState: relayMocks.isFreshStudioState,
    studioStateFreshnessRemainingMs: relayMocks.studioStateFreshnessRemainingMs,
    isPrivateIP: vi.fn(() => false),
    remoteRelayService: {
        isAuthenticated: vi.fn(() => true),
        onDesktopState: vi.fn((callback: (state: unknown) => void, onError?: (error: unknown) => void) => {
            relayMocks.desktopStateCallback = callback;
            relayMocks.desktopStateErrorCallback = onError ?? null;
            callback(relayMocks.emitFreshStateOnSubscribe ? {
                currentModule: 'dashboard',
                isAgentProcessing: false,
                activeSessionId: 'studio-session',
                online: true,
                role: 'studio',
                studioInstanceId: 'studio-1',
                listenerReady: true,
                timestamp: { toMillis: () => Date.now() },
            } : null);
            return vi.fn();
        }),
        sendCommand: vi.fn().mockResolvedValue('command-id'),
    },
}));

vi.mock('@/utils/logger', () => ({
    logger: {
        info: vi.fn(),
        warn: vi.fn(),
        error: vi.fn(),
    },
}));

vi.mock('qrcode.react', () => ({
    QRCodeSVG: () => <div data-testid="qr-code" />,
}));

vi.mock('motion/react', () => {
    const components = new Map<string, React.ElementType>();
    const motionProxy = new Proxy({}, {
        get: (_target, prop: string) => {
            const existing = components.get(prop);
            if (existing) return existing;

            const component = React.forwardRef<HTMLElement, React.PropsWithChildren<Record<string, unknown>>>(
                ({ children, ...props }, ref) => {
                    // ISSUE-1190: `keyof JSX.IntrinsicElements` used to widen to `string` under the
                    // old blanket index signature. With real element types it is a union of every
                    // tag, so props must satisfy ALL of them (three/drei elements demand `map`).
                    // These mocks render a plain DOM tag, so `ElementType` is the accurate cast.
                    const Tag = prop as unknown as React.ElementType;
                    return <Tag {...filterDomProps(props)} ref={ref}>{children}</Tag>;
                }
            );
            component.displayName = `MotionMock(${prop})`;
            components.set(prop, component);
            return component;
        },
    });

    return {
        motion: motionProxy,
        AnimatePresence: ({ children }: { children: React.ReactNode }) => <>{children}</>,
        useReducedMotion: () => false,
    };
});

vi.mock('@/modules/mobile-remote/components/QuickCaptureView', async () => {
    const { useToast } = await vi.importActual<typeof import('@/core/context/ToastContext')>(
        '@/core/context/ToastContext'
    );
    return {
        default: function QuickCaptureViewMock() {
            useToast();
            return <div>Quick Capture</div>;
        },
    };
});

vi.mock('@/modules/mobile-remote/components/StreamView', () => ({
    default: ({ onSendToStudio }: { onSendToStudio?: (prompt: string) => unknown }) => (
        <div>
            <span>Stream View</span>
            {onSendToStudio && (
                <button
                    type="button"
                    onClick={() => void Promise.resolve(onSendToStudio('Help prepare release assets')).catch(() => undefined)}
                >
                    Send Vault To Studio
                </button>
            )}
        </div>
    ),
}));

vi.mock('@/modules/mobile-remote/components/SettingsView', () => ({
    default: () => <div>Settings View</div>,
}));

vi.mock('@/modules/mobile-remote/components/AgentChat', async () => {
    const { useVoice } = await vi.importActual<typeof import('@/core/context/VoiceContext')>(
        '@/core/context/VoiceContext'
    );
    return {
        default: function AgentChatMock() {
            useVoice();
            return <div>Agent Chat</div>;
        },
    };
});

vi.mock('@/modules/touring/components/RoadMode', async () => {
    const { useVoice } = await vi.importActual<typeof import('@/core/context/VoiceContext')>(
        '@/core/context/VoiceContext'
    );
    return {
        RoadMode: () => {
            useVoice();
            return <div>Road Mode Surface</div>;
        },
    };
});

vi.mock('@/modules/mobile-remote/components/StudioWorkView', () => ({
    default: () => <div>Studio Work & Chat</div>,
}));

vi.mock('@/modules/mobile-remote/components/EncounterFeedView', () => ({
    default: () => <div>Encounter Feed</div>,
}));

function renderController() {
    return render(
        <MobileRemoteProviders>
            <MobileRemote />
        </MobileRemoteProviders>
    );
}

describe('MobileRemote', () => {
    beforeEach(() => {
        vi.useRealTimers();
        vi.clearAllMocks();
        relayMocks.desktopStateCallback = null;
        relayMocks.desktopStateErrorCallback = null;
        relayMocks.emitFreshStateOnSubscribe = true;
        relayMocks.isFreshStudioState.mockReturnValue(true);
        relayMocks.studioStateFreshnessRemainingMs.mockReturnValue(60_000);
        vi.mocked(remoteRelayService.isAuthenticated).mockReturnValue(true);
        mockOnAuthStateChanged.mockImplementation((_auth: unknown, callback: (user: unknown | null) => void) => {
            callback({ uid: 'user-1' });
            return vi.fn();
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
        window.history.replaceState({}, '', '/');
    });

    it('surfaces Road Mode in the mobile shell', async () => {
        renderController();

        const roadTab = await screen.findByRole('button', { name: /road/i });
        await waitFor(() => expect(roadTab).toBeEnabled());

        fireEvent.click(roadTab);

        expect(await screen.findByText('Road Mode Surface')).toBeInTheDocument();
    });

    it('keeps a valid pairing interactive when the Studio heartbeat enters Standby', async () => {
        const view = renderController();
        const roadTab = await screen.findByRole('button', { name: /road/i });
        await waitFor(() => expect(roadTab).toBeEnabled());

        vi.useFakeTimers();
        relayMocks.isFreshStudioState.mockReturnValue(false);

        act(() => {
            relayMocks.desktopStateCallback?.({
                online: true,
                role: 'studio',
                studioInstanceId: 'studio-1',
                listenerReady: true,
                timestamp: { toMillis: () => 0 },
            });
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(40_000);
        });

        expect(roadTab).toBeEnabled();
        expect(screen.queryByText('Studio Disconnected')).not.toBeInTheDocument();
        expect(screen.getByText('Standby')).toBeInTheDocument();

        view.unmount();
    });

    it('recreates the Firestore state subscription when the user retries', async () => {
        relayMocks.emitFreshStateOnSubscribe = false;
        relayMocks.isFreshStudioState.mockReturnValue(false);

        renderController();
        const retry = await screen.findByRole('button', { name: 'Reconnect' });
        fireEvent.click(retry);

        await waitFor(() => {
            expect(remoteRelayService.onDesktopState).toHaveBeenCalledTimes(2);
        });
        expect(getRemoteConnectionPhase({
            authenticated: true,
            paired: true,
            reconnecting: true,
            status: 'pairing',
        })).toBe('recovering');
    });

    it('reports a typed error phase when the Firestore listener fails', async () => {
        renderController();

        act(() => relayMocks.desktopStateErrorCallback?.(new Error('permission-denied')));

        await waitFor(() => {
            expect(document.querySelector('[data-connection-phase="error"]')).toBeInTheDocument();
        });
    });

    it('shows an actionable error instead of a disabled shell for an invalid pairing link', async () => {
        vi.mocked(remoteRelayService.isAuthenticated).mockReturnValue(false);
        mockOnAuthStateChanged.mockImplementation((_auth: unknown, callback: (user: unknown | null) => void) => {
            callback(null);
            return vi.fn();
        });
        window.history.replaceState({}, '', '/mobile-remote?code=not-a-valid-code');

        renderController();

        expect(await screen.findByText('Pairing failed')).toBeInTheDocument();
        expect(screen.getByText(/Generate a new link from Desktop Studio/i)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Link' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Pairing Instructions' })).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: 'Reconnect' })).not.toBeInTheDocument();
        expect(screen.queryByText(/Remote Protocol v1/i)).not.toBeInTheDocument();
        expect(screen.getByTestId('controller-build')).toHaveTextContent(/Remote build/i);
    });

    it('redeems a valid one-click handoff before the phone is already authenticated', async () => {
        vi.mocked(remoteRelayService.isAuthenticated).mockReturnValue(false);
        mockOnAuthStateChanged.mockImplementation((_auth: unknown, callback: (user: unknown | null) => void) => {
            callback(null);
            return vi.fn();
        });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
            ok: true,
            json: async () => ({ customToken: 'phone-custom-token' }),
        }));
        window.history.replaceState({}, '', `/mobile-remote?code=${'a'.repeat(64)}`);

        renderController();

        await waitFor(() => {
            expect(relayMocks.signInWithCustomToken).toHaveBeenCalledWith(
                expect.anything(),
                'phone-custom-token'
            );
        });
        expect(window.location.pathname).toBe('/mobile-remote');
        expect(window.location.search).toBe('');
    });

    describe('single-use handoff code (REMOTE_HANDOFF_CODE_LEFT_IN_URL)', () => {
        const signedOut = () => {
            vi.mocked(remoteRelayService.isAuthenticated).mockReturnValue(false);
            mockOnAuthStateChanged.mockImplementation((_auth: unknown, callback: (user: unknown | null) => void) => {
                callback(null);
                return vi.fn();
            });
        };

        it('removes a failed code from the address bar and keeps other parameters', async () => {
            signedOut();
            vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 410, text: async () => 'expired' }));
            window.history.replaceState({}, '', `/mobile-remote?room=studio&code=${'b'.repeat(64)}#top`);

            renderController();

            expect(await screen.findByText('Pairing failed')).toBeInTheDocument();
            expect(window.location.search).toBe('?room=studio');
            expect(window.location.hash).toBe('#top');
        });

        it('removes a malformed code too', async () => {
            signedOut();
            window.history.replaceState({}, '', '/mobile-remote?code=not-a-valid-code');

            renderController();

            expect(await screen.findByText('Pairing failed')).toBeInTheDocument();
            expect(window.location.search).toBe('');
        });

        it('redeems the code once even when effects run twice (React StrictMode in development)', async () => {
            signedOut();
            const fetchMock = vi.fn().mockResolvedValue({ ok: true, json: async () => ({ customToken: 'phone-custom-token' }) });
            vi.stubGlobal('fetch', fetchMock);
            window.history.replaceState({}, '', `/mobile-remote?code=${'c'.repeat(64)}`);

            render(
                <React.StrictMode>
                    <MobileRemoteProviders>
                        <MobileRemote />
                    </MobileRemoteProviders>
                </React.StrictMode>
            );

            await waitFor(() => expect(relayMocks.signInWithCustomToken).toHaveBeenCalledTimes(1));
            expect(fetchMock).toHaveBeenCalledTimes(1);
            expect(screen.queryByText('Pairing failed')).not.toBeInTheDocument();
        });
    });

    it('keeps every supported room renderable in a connected Controller session', async () => {
        renderController();

        // Four tabs at the bottom; the feed sits under Capture and Settings is the header gear.
        const nav = await screen.findByRole('navigation', { name: 'Remote sections' });
        expect(within(nav).getAllByRole('button').map((b) => b.textContent)).toEqual(['Capture', 'Studio', 'Vault', 'Road']);

        const rooms = [
            { name: 'Capture', content: ['Quick Capture', 'Encounter Feed'] },
            { name: 'Studio', content: ['Studio Work & Chat'] },
            { name: 'Vault', content: ['Stream View'] },
            { name: 'Road', content: ['Road Mode Surface'] },
            { name: 'Settings', content: ['Settings View'] },
        ];

        for (const room of rooms) {
            const roomButton = await screen.findByRole('button', { name: room.name });
            expect(roomButton).toBeEnabled();

            fireEvent.click(roomButton);

            for (const content of room.content) {
                expect(await screen.findByText(content)).toBeInTheDocument();
            }
            expect(roomButton).toHaveAttribute('aria-current', 'page');
        }
    });

    it('shows desktop playback and sends pause through the paired relay', async () => {
        renderController();
        act(() => {
            relayMocks.desktopStateCallback?.({
                currentModule: 'creative', isAgentProcessing: false, activeSessionId: 'session',
                online: true, role: 'studio', studioInstanceId: 'studio-1', listenerReady: true,
                timestamp: { toMillis: () => Date.now() },
                activeTrackId: 'track-1', activeTrackTitle: 'New Master', isPlaying: true,
                nowPlayingPositionSec: 31, nowPlayingDurationSec: 180,
            });
        });
        const pause = await screen.findByRole('button', { name: 'Pause desktop playback' });
        expect(screen.getByText('New Master')).toBeInTheDocument();
        fireEvent.click(pause);
        expect(remoteRelayService.sendCommand).toHaveBeenCalledWith(
            '[DAW_CONTROL] pause', undefined, undefined, 'studio'
        );
    });

    it('keeps Vault active and refuses to switch to Studio when Vault sendCommand returns null', async () => {
        vi.mocked(remoteRelayService.sendCommand).mockResolvedValueOnce(null);
        renderController();

        const vaultButton = await screen.findByRole('button', { name: 'Vault' });
        await waitFor(() => expect(vaultButton).toBeEnabled());
        fireEvent.click(vaultButton);

        const trigger = await screen.findByRole('button', { name: 'Send Vault To Studio' });
        fireEvent.click(trigger);

        await waitFor(() => {
            expect(remoteRelayService.sendCommand).toHaveBeenCalledWith(
                'Help prepare release assets',
                'creative',
                { source: 'mobile-remote', conversationMode: 'department' },
                'studio'
            );
        });
        expect(screen.getByText('Stream View')).toBeInTheDocument();
        expect(screen.queryByText('Studio Work & Chat')).not.toBeInTheDocument();
    });

});
