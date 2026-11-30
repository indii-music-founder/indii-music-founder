import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import CreativeNavbar from '@/modules/creative/components/CreativeNavbar';
import { useStore } from '@/core/store';
import { useToast, ToastProvider } from '@/core/context/ToastContext';
import { ScreenControl } from '@/services/screen/ScreenControlService';

// Mock dependencies
vi.mock('@/core/store', () => {
    const mockUseStore = vi.fn();
    (mockUseStore as any).setState = vi.fn();
    (mockUseStore as any).getState = vi.fn(() => ({
        setGenerationMode: vi.fn(),
    }));
    return { useStore: mockUseStore };
});

vi.mock('@/services/screen/ScreenControlService');

vi.mock('@/core/context/ToastContext', () => ({
    useToast: vi.fn(() => ({
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    })),
    ToastProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock('@/services/firebase', () => ({
    auth: {
        currentUser: { uid: 'test-user-id' }
    },
    remoteConfig: { defaultConfig: {} },
    db: {},
    functions: {},
    storage: {},
    functionsWest1: { region: vi.fn(() => ({ httpsCallable: vi.fn() })) },
    getFirebaseAI: vi.fn(() => ({})),
    app: { options: {} },
    appCheck: { getToken: vi.fn(() => Promise.resolve({ token: 'mock-token' })) },
    messaging: { getToken: vi.fn() }
}));

// Mock motion to simplify DOM transitions in JSDOM tests
vi.mock('motion/react', () => ({
    motion: {
        div: ({ children, ...props }: any) => {
            const cleanProps = { ...props };
            delete cleanProps.initial;
            delete cleanProps.animate;
            delete cleanProps.exit;
            delete cleanProps.transition;
            return <div {...cleanProps}>{children}</div>;
        }
    },
    AnimatePresence: ({ children }: any) => <>{children}</>,
}));

// Mock child components to simplify testing
vi.mock('@/modules/creative/components/IntelligencePromptBuilder', () => ({
    default: ({ onAddTag, currentPrompt, onSetPrompt }: { onAddTag: (tag: string) => void; currentPrompt: string; onSetPrompt: (prompt: string) => void }) => (
        <div data-testid="prompt-builder">
            <span>Current Prompt: {currentPrompt}</span>
            <button onClick={() => onAddTag('test tag')}>Add Tag</button>
            <button onClick={() => onSetPrompt('new prompt')}>Set Prompt</button>
        </div>
    )
}));

vi.mock('@/modules/creative/components/BrandAssetsDrawer', () => ({
    default: ({ onClose }: { onClose: () => void }) => (
        <div data-testid="brand-assets-drawer">
            <button onClick={onClose}>Close Drawer</button>
        </div>
    )
}));

vi.mock('@/modules/creative/components/HistoryDrawer', () => ({
    default: ({ onClose }: { onClose: () => void }) => (
        <div data-testid="history-drawer">
            <button onClick={onClose}>Close History</button>
        </div>
    )
}));

vi.mock('@/modules/creative/components/AgentCapabilityRegistry', () => ({
    default: ({ onClose }: { onClose: () => void }) => (
        <div data-testid="agent-capability-registry">
            <button onClick={onClose}>Close Roster Registry</button>
        </div>
    )
}));



describe('CreativeNavbar', () => {
    const mockSetGenerationMode = vi.fn();
    const mockSetStudioControls = vi.fn();
    const mockSetVideoInput = vi.fn();
    const mockAddToHistory = vi.fn();
    const mockSetPrompt = vi.fn();
    const mockSetCreativePrompt = vi.fn();
    const mockToggleAgentWindow = vi.fn();
    const mockTogglePromptBuilder = vi.fn();
    const mockEnablePLPMode = vi.fn();
    const mockDisablePLPMode = vi.fn();
    const mockSetViewMode = vi.fn();
    const mockViewModeBack = vi.fn();
    const mockViewModeForward = vi.fn();
    const mockGoBackModule = vi.fn();
    
    const mockToast = {
        success: vi.fn(),
        error: vi.fn(),
        info: vi.fn(),
    };

    const defaultState = {
        currentProjectId: 'test-project',
        addToHistory: mockAddToHistory,
        studioControls: {
            resolution: '1K',
            aspectRatio: '16:9',
            negativePrompt: '',
            seed: '',
            isPLPMode: false
        },
        generationMode: 'image',
        setGenerationMode: mockSetGenerationMode,
        viewMode: 'direct',
        setViewMode: mockSetViewMode,
        _viewModeHistory: ['direct', 'canvas'],
        _viewModeIndex: 1,
        viewModeBack: mockViewModeBack,
        viewModeForward: mockViewModeForward,
        goBackModule: mockGoBackModule,
        currentModule: 'creative',
        _navigationHistory: ['dashboard', 'creative'],
        isOffline: false,
        videoInputs: {
            firstFrame: null,
            lastFrame: null,
            timeOffset: 0,
            isDaisyChain: false
        },
        setVideoInput: mockSetVideoInput,
        addUploadedImage: vi.fn(),
        generatedHistory: [],
        setSelectedItem: vi.fn(),
        setActiveReferenceImage: vi.fn(),
        prompt: '',
        setPrompt: mockSetPrompt,
        creativePrompt: 'initial prompt text',
        setCreativePrompt: mockSetCreativePrompt,
        isPromptBuilderOpen: false,
        togglePromptBuilder: mockTogglePromptBuilder,
        toggleAgentWindow: mockToggleAgentWindow,
        enablePLPMode: mockEnablePLPMode,
        disablePLPMode: mockDisablePLPMode,
        userProfile: {
            brandKit: {
                colors: ['#000000'],
                brandAssets: [],
                referenceImages: []
            }
        },
        setStudioControls: mockSetStudioControls
    };

    beforeEach(() => {
        vi.clearAllMocks();
        (useStore as unknown as import('vitest').Mock).mockImplementation((selector: any) => {
            if (selector) return selector(defaultState);
            return defaultState;
        });
        (useStore as any).getState = () => defaultState;
        (useToast as unknown as import('vitest').Mock).mockReturnValue(mockToast);
    });

    it('renders correctly and matches active status text', () => {
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );
        expect(screen.getByText('Studio')).toBeInTheDocument();
        expect(screen.getByText('ONLINE')).toBeInTheDocument();
        expect(screen.getByTitle('Autonomous Systems Status: Online')).toBeInTheDocument();
        expect(screen.getByTestId('canvas-mode-picker')).toBeInTheDocument();
        expect(screen.getByTestId('canvas-mode-picker')).not.toHaveClass('absolute');
    });

    it('sizes by its own width and wraps, so no group can cover another (ISSUE-1744)', () => {
        render(<ToastProvider><CreativeNavbar data-testid="creative-navbar" /></ToastProvider>);
        const row = screen.getByTestId('canvas-mode-picker').parentElement!;
        expect(screen.getByTestId('creative-navbar')).toHaveClass('@container');
        expect(row).toHaveClass('flex-wrap');
        expect(row).not.toHaveClass('h-12');
        expect(row.firstElementChild).not.toHaveClass('flex-1');
        for (const name of ['Builder', 'Brand', 'History', 'Roster', 'Open Projector']) {
            expect(screen.getByRole('button', { name })).toBeInTheDocument();
        }
        // The side panel already owns `title="History"`; two of them send people
        // (and the print e2e) to the wrong one.
        expect(screen.queryByTitle('History')).not.toBeInTheDocument();
    });

    it('shows OFFLINE indicator when store reports isOffline=true', () => {
        const offlineState = {
            ...defaultState,
            isOffline: true,
        };
        (useStore as unknown as import('vitest').Mock).mockImplementation((selector: any) => {
            if (selector) return selector(offlineState);
            return offlineState;
        });

        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        expect(screen.getByText('OFFLINE')).toBeInTheDocument();
        expect(screen.queryByText('ONLINE')).not.toBeInTheDocument();
        expect(screen.getByTitle('Network Offline — Cloud sync paused')).toBeInTheDocument();
    });

    it('keeps creative journeys inside the single header row instead of a stacked second bar', () => {
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );
        const journey = screen.getByTestId('creative-journey');
        const headerRow = screen.getByTestId('creative-nav-back-module').closest('.min-h-12');
        expect(headerRow).not.toBeNull();
        expect(headerRow).toContainElement(journey);
        expect(headerRow).toContainElement(screen.getByTestId('creative-journeys-toggle'));
        expect(screen.queryByTestId('creative-journey-fold-toggle')).not.toBeInTheDocument();
    });

    it('renders Back/Forward navigation controls and calls the store actions (ISSUE-1375)', () => {
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );
        const backModule = screen.getByTestId('creative-nav-back-module');
        const backView = screen.getByTestId('creative-nav-back-view');
        const forwardView = screen.getByTestId('creative-nav-forward-view');

        expect(backModule).not.toBeDisabled();
        expect(backView).not.toBeDisabled();
        expect(forwardView).toBeDisabled(); // at the end of ['direct','canvas'] (index 1 of 2)

        fireEvent.click(backModule);
        expect(mockGoBackModule).toHaveBeenCalled();

        fireEvent.click(backView);
        expect(mockViewModeBack).toHaveBeenCalled();
    });

    it('disables view Back at the start of history and forward at the end (ISSUE-1375)', () => {
        defaultState._viewModeIndex = 0;
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );
        expect(screen.getByTestId('creative-nav-back-view')).toBeDisabled();
        expect(screen.getByTestId('creative-nav-forward-view')).not.toBeDisabled();
        fireEvent.click(screen.getByTestId('creative-nav-forward-view'));
        expect(mockViewModeForward).toHaveBeenCalled();
        defaultState._viewModeIndex = 1; // restore for later tests
    });

    it('disables module Back when there is no prior page (ISSUE-1375)', () => {
        defaultState._navigationHistory = ['creative'];
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );
        expect(screen.getByTestId('creative-nav-back-module')).toBeDisabled();
        defaultState._navigationHistory = ['dashboard', 'creative']; // restore
    });

    it('opens and closes brand assets drawer', () => {
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        const toggleButton = screen.getByText('Brand');
        fireEvent.click(toggleButton);

        expect(screen.getByTestId('brand-assets-drawer')).toBeInTheDocument();

        const closeButton = screen.getByText('Close Drawer');
        fireEvent.click(closeButton);

        expect(screen.queryByTestId('brand-assets-drawer')).not.toBeInTheDocument();
    });

    it('opens and closes the unified history drawer (Versions + Prompts)', () => {
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        // Single History entry point now (ISSUE-496 consolidation)
        fireEvent.click(screen.getByTestId('history-btn'));
        expect(screen.getByTestId('history-drawer')).toBeInTheDocument();

        fireEvent.click(screen.getByText('Close History'));
        expect(screen.queryByTestId('history-drawer')).not.toBeInTheDocument();
    });

    it('opens and closes roster drawer drawer', () => {
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        const toggleButton = screen.getByText('Roster');
        fireEvent.click(toggleButton);

        expect(screen.getByTestId('agent-capability-registry')).toBeInTheDocument();

        const closeButton = screen.getByText('Close Roster Registry');
        fireEvent.click(closeButton);

        expect(screen.queryByTestId('agent-capability-registry')).not.toBeInTheDocument();
    });

    it('toggles prompt builder using mock toggle in store and renders it when open', () => {
        const openState = {
            ...defaultState,
            isPromptBuilderOpen: true
        };
        (useStore as unknown as import('vitest').Mock).mockImplementation((selector: any) => {
            if (selector) return selector(openState);
            return openState;
        });

        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        // Verify PromptBuilder renders when isPromptBuilderOpen is true
        expect(screen.getByTestId('prompt-builder')).toBeInTheDocument();
        expect(screen.getByText('Current Prompt: initial prompt text')).toBeInTheDocument();

        // Clicking builder toggle button calls togglePromptBuilder
        const builderButton = screen.getByTestId('builder-btn');
        fireEvent.click(builderButton);
        expect(mockTogglePromptBuilder).toHaveBeenCalled();

        // Clicking add tag calls setCreativePrompt with tag
        const addTagButton = screen.getByText('Add Tag');
        fireEvent.click(addTagButton);
        expect(mockSetCreativePrompt).toHaveBeenCalledWith('initial prompt text, test tag');

        // Clicking set prompt updates prompt directly
        const setPromptButton = screen.getByText('Set Prompt');
        fireEvent.click(setPromptButton);
        expect(mockSetCreativePrompt).toHaveBeenCalledWith('new prompt');
    });

    it('activates and deactivates PLP Mode and displays corresponding toast', () => {
        const { rerender } = render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        const plpButton = screen.getByTitle('Enable PLP — Promote · Launch · Push (15 release-ready ad variants)');
        fireEvent.click(plpButton);
        expect(mockEnablePLPMode).toHaveBeenCalled();
        expect(mockToast.success).toHaveBeenCalledWith('PLP Mode activated: Ready to generate 15 ad variants');

        // Simulate active PLP mode state
        const activePLPState = {
            ...defaultState,
            studioControls: {
                ...defaultState.studioControls,
                isPLPMode: true
            }
        };
        (useStore as unknown as import('vitest').Mock).mockImplementation((selector: any) => {
            if (selector) return selector(activePLPState);
            return activePLPState;
        });

        rerender(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        const disableButton = screen.getByTitle('Disable PLP — Promote · Launch · Push');
        fireEvent.click(disableButton);
        expect(mockDisablePLPMode).toHaveBeenCalled();
        expect(mockToast.success).toHaveBeenCalledWith('PLP Mode deactivated');
    });

    it('opens projector window when permission is granted', async () => {
        (ScreenControl.requestPermission as import('vitest').Mock).mockResolvedValue(true);
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        const projectorButton = screen.getByTitle('Open Projector');
        fireEvent.click(projectorButton);

        await waitFor(() => {
            expect(ScreenControl.openProjectorWindow).toHaveBeenCalled();
        });
    });

    it('fails to open projector window when permission is denied', async () => {
        (ScreenControl.requestPermission as import('vitest').Mock).mockResolvedValue(false);
        render(
            <ToastProvider>
                <CreativeNavbar />
            </ToastProvider>
        );

        const projectorButton = screen.getByTitle('Open Projector');
        fireEvent.click(projectorButton);

        await waitFor(() => {
            expect(ScreenControl.openProjectorWindow).not.toHaveBeenCalled();
            expect(mockToast.error).toHaveBeenCalledWith('Screen Control API not supported or permission denied.');
        });
    });




});
