import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { installPresentModeShortcut, usePresentMode } from '@/core/presentMode';
import { canCaptureSnapshot, captureAndShareSnapshot } from '@/services/share/snapshotService';
import { MotionConfig } from 'motion/react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/core/store';
import Sidebar from '@/core/components/Sidebar';
import RightPanel from '@/core/components/RightPanel';
import { WorkspaceBackground } from '@/components/ui/WorkspaceBackground';
import { ToastProvider } from '@/core/context/ToastContext';
import { VoiceProvider } from '@/core/context/VoiceContext';
import { ThemeProvider } from '@/core/context/ThemeContext';

import { ErrorBoundary } from '@/core/components/ErrorBoundary';
import { ModuleErrorBoundary } from '@/core/components/ModuleErrorBoundary';
import { ModuleAmbientBackground } from '@/core/components/ModuleAmbientBackground';
import { MobileTabBar } from '@/core/components/MobileTabBar';
import { MobileHeader } from '@/core/components/MobileHeader';

import { ApprovalModal } from '@/core/components/ApprovalModal';
import CostWarningModal from '@/core/components/CostWarningModal';
import { AlertDialog } from '@/components/ui/AlertDialog';
import { PromptDialog } from '@/components/ui/PromptDialog';
import { CampaignConfigDialog } from '@/components/ui/CampaignConfigDialog';
import { WalletConnectDialog } from '@/components/ui/WalletConnectDialog';
import { AddTaxCollaboratorDialog } from '@/components/ui/AddTaxCollaboratorDialog';
import ConnectDistributorModal from '@/modules/distribution/components/ConnectDistributorModal';
import { CreateCampaignDialog } from '@/components/ui/CreateCampaignDialog';
import NewProjectModal from '@/modules/dashboard/components/NewProjectModal';
import { BiometricGate } from '@/core/components/auth/BiometricGate';
import { ResponsiveLayoutProvider } from '@/providers/ResponsiveLayoutProvider';
import { ShareTargetHandler } from '@/core/components/ShareTargetHandler';
import { readModuleDeepLinkFromLocation } from '@/utils/moduleDeepLink';
import { ApprovalManager } from '@/components/instruments/InstrumentApprovalModal';
import { PWAInstallPrompt } from '@/components/PWAInstallPrompt';
import { MODULE_DISPLAY_NAMES, STANDALONE_MODULES, type ModuleId } from '@/core/constants';
import { getGatedModuleIds } from '@/config/featureFlags';
import { GatedModuleFallback } from '@/core/components/GatedModuleFallback';
import { env } from '@/config/env';
import { useLocation } from 'react-router-dom';
import { GlobalKeyboardShortcuts } from '@/components/shared/GlobalKeyboardShortcuts';
import { useGlobalShortcut } from '@/hooks/useGlobalShortcut';
import { UnifiedCommandMenu } from '@/components/shared/UnifiedCommandMenu';
import { GlobalDropZone } from '@/components/shared/GlobalDropZone';
import { UploadQueueMonitor } from '@/components/shared/UploadQueueMonitor';
import { BackgroundJobMonitor } from '@/components/shared/BackgroundJobMonitor';
import AudioPIPPlayer from '@/components/shared/AudioPIPPlayer';
import { LoadingFallback } from '@/core/components/LoadingFallbacks';

import type { Subscription } from '@/services/subscription/types';
import { SubscriptionTier } from '@/services/subscription/SubscriptionTier';
import { useSubscription } from '@/modules/finance/hooks/useSubscription';
import { UpdaterMonitor } from '@/core/components/UpdaterMonitor';
import { CookieConsentBanner } from '@/components/shared/CookieConsentBanner';
import { FirstRunTour } from '@/components/shared/FirstRunTour';
import { BusinessActivityTracker } from '@/services/business-harness/BusinessActivityTracker';
import { AgentFeedbackWidget } from '@/components/ui/AgentFeedbackWidget';
import { TaskPlanWidget } from '@/core/components/TaskPlanWidget';
import { AgentCanvasPanel } from '@/core/components/AgentCanvasPanel';
import ChatOverlay from '@/core/components/ChatOverlay';
import { importWithRetry } from '@/utils/dynamicImport';
import { setSentryUser, clearSentryUser } from '@/services/observability/SentryService';
import { OrganizationAccessProvider, useOrganizationAccess } from '@/core/context/OrganizationAccessContext';
import { SettingsModal } from '@/modules/settings/components/SettingsModal';
import { QuickNotesDrawer } from '@/modules/notes/components/QuickNotesDrawer';
import { SmartNextActionBanner } from '@/components/layout/SmartNextActionBanner';

// ============================================================================
// Lazy-loaded Module Components
// ============================================================================

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const lazyWithRetry = (componentImport: () => Promise<any>) => {
    return lazy(() => importWithRetry(componentImport));
};

const CreativeStudio = lazyWithRetry(() => import('@/modules/creative/CreativeStudio'));
const LegalDashboard = lazyWithRetry(() => import('@/modules/legal/LegalDashboard'));
const MarketingDashboard = lazyWithRetry(() => import('@/modules/marketing/MarketingDashboard'));
const WorkflowLab = lazyWithRetry(() => import('@/modules/workflow/WorkflowLab'));
const Dashboard = lazyWithRetry(() => import('@/modules/dashboard/Dashboard'));
const KnowledgeBase = lazyWithRetry(() => import('@/modules/knowledge/KnowledgeBase'));
const RoadManager = lazyWithRetry(() => import('@/modules/touring/RoadManager'));
const SocialDashboard = lazyWithRetry(() => import('@/modules/social/SocialDashboard'));
const BrandManager = lazyWithRetry(() => import('@/modules/marketing/components/BrandManager'));
const CampaignDashboard = lazyWithRetry(() => import('@/modules/marketing/components/CampaignDashboard'));
const PublicistDashboard = lazyWithRetry(() => import('@/modules/publicist/PublicistDashboard'));
const PublishingDashboard = lazyWithRetry(() => import('@/modules/publishing/PublishingDashboard'));
const FinanceDashboard = lazyWithRetry(() => import('@/modules/finance/FinanceDashboard'));
const LicensingDashboard = lazyWithRetry(() => import('@/modules/licensing/LicensingDashboard'));
const OnboardingPage = lazyWithRetry(() => import('@/modules/onboarding/pages/OnboardingPage'));
const AgentDashboard = lazyWithRetry(() => import('@/modules/agent/components/AgentDashboard'));
const DistributionDashboard = lazyWithRetry(() => import('@/modules/distribution/DistributionDashboard'));

const FileDashboard = lazyWithRetry(() => import('@/modules/files/FileDashboard'));
const MerchStudio = lazyWithRetry(() => import('@/modules/merchandise/MerchStudio'));
const ObserverabilityDashboard = lazyWithRetry(() => import('@/modules/observability/ObservabilityDashboard'));
const HistoryDashboard = lazyWithRetry(() => import('@/modules/history/HistoryDashboard'));
const NotesModule = lazyWithRetry(() => import('@/modules/notes/NotesModule'));
const MultimodalGauntlet = lazyWithRetry(() => import('@/modules/debug/MultimodalGauntlet'));
const InvestorPortal = lazyWithRetry(() => import('@/modules/investor/InvestorPortal'));
const GhostCapture = lazyWithRetry(() => import('@/modules/capture/GhostCapture'));
const MemoryDashboard = lazyWithRetry(() => import('@/modules/memory/MemoryDashboard'));
const MarketplaceModule = lazyWithRetry(() => import('@/modules/marketplace'));
const SelectOrg = lazyWithRetry(() => import('@/modules/select-org/SelectOrg'));
const SettingsPanel = lazyWithRetry(() => import('@/modules/settings/SettingsPanel'));
const MobileRemote = lazyWithRetry(() => import('@/modules/mobile-remote/MobileRemote'));
const GrowthIntelligenceDashboard = lazyWithRetry(() => import('@/modules/analytics/GrowthIntelligenceDashboard'));
const DesktopDashboard = lazyWithRetry(() => import('@/modules/desktop/DesktopDashboard'));
const FoundersCheckout = lazyWithRetry(() => import('@/modules/founders/FoundersCheckout'));
const FoundersPortal = lazyWithRetry(() => import('@/modules/founders/FoundersPortal'));
const AgreementSigningPage = lazyWithRetry(() => import('@/modules/legal/signing/AgreementSigningPage'));
const FoundersRecognition = lazyWithRetry(() => import('@/modules/founders/FoundersRecognition'));
const VideoPopout = lazyWithRetry(() => import('@/modules/creative/video/editor/VideoPopout'));
const RegistrationCenter = lazyWithRetry(() => import('@/modules/registration/RegistrationCenter'));
const SecurityDashboard = lazyWithRetry(() => import('@/modules/security/SecurityDashboard'));
const DevopsDashboard = lazyWithRetry(() => import('@/modules/devops/DevopsDashboard'));
const ScreenwriterDashboard = lazyWithRetry(() => import('@/modules/screenwriter/ScreenwriterDashboard'));
const CRMDashboard = lazyWithRetry(() => import('@/modules/crm/CRMDashboard'));
const RawConverterModule = lazyWithRetry(() => import('@/modules/raw-converter/RawConverterModule'));
const ProjectCanvas = lazyWithRetry(() => import('@/modules/project-canvas/ProjectCanvas'));
const MeetingRoomsModule = lazyWithRetry(() => import('@/modules/meeting-rooms/MeetingRoomsModule'));

// Lazy-load AudioVisualizer to defer Three.js initialization until component is rendered
const AudioVisualizer = lazyWithRetry(() => import('@/components/shared/AudioVisualizer').then(m => ({ default: m.AudioVisualizer })));

const BoardroomModule = lazyWithRetry(() => import('@/modules/boardroom/BoardroomModule').then(m => ({ default: m.BoardroomModule })));
const TransmissionMonitor = lazyWithRetry(() => import('@/modules/distribution/components/TransmissionMonitor').then(m => ({ default: m.TransmissionMonitor })));

// ============================================================================
// Module Router - Maps module IDs to components
// ============================================================================

interface ModuleProps {
    initialMode?: 'image' | 'video';
    [key: string]: unknown;
}

const MODULE_COMPONENTS: Record<ModuleId, React.LazyExoticComponent<React.ComponentType<ModuleProps>>> = {
    'dashboard': Dashboard,
    'creative': CreativeStudio,
    'legal': LegalDashboard,
    'marketing': MarketingDashboard,
    'workflow': WorkflowLab,
    'knowledge': KnowledgeBase,
    'road': RoadManager,
    'social': SocialDashboard,
    'brand': BrandManager,
    'campaign': CampaignDashboard,
    'publicist': PublicistDashboard,
    'publishing': PublishingDashboard,
    'finance': FinanceDashboard,
    'licensing': LicensingDashboard,
    'onboarding': OnboardingPage,
    'agent': AgentDashboard,
    'files': FileDashboard,
    'distribution': DistributionDashboard,
    'merch': MerchStudio,
    'marketplace': MarketplaceModule,
    'observability': ObserverabilityDashboard,
    'select-org': SelectOrg,
    'history': HistoryDashboard,
    'notes': NotesModule,
    'debug': MultimodalGauntlet,
    'investor': InvestorPortal,
    'capture': GhostCapture,
    'memory': MemoryDashboard,
    'settings': SettingsPanel,
    'mobile-remote': MobileRemote,
    'analytics': GrowthIntelligenceDashboard,
    'desktop': DesktopDashboard,
    'founders-checkout': FoundersCheckout,
    'founders-portal': FoundersPortal,
    'sign': AgreementSigningPage,
    'founders-recognition': FoundersRecognition,
    'video-popout': VideoPopout,
    'registration': RegistrationCenter,
    'security': SecurityDashboard,
    'devops': DevopsDashboard,
    'screenwriter': ScreenwriterDashboard,
    'crm': CRMDashboard,
    'raw-converter': RawConverterModule,
    'project-canvas': ProjectCanvas,
    'meeting-rooms': MeetingRoomsModule,
};

// Modules that require a verified (non-anonymous) account
const COMMERCIAL_MODULES = new Set<ModuleId>([
    'distribution', 'licensing', 'merch', 'publishing',
]);

function useOnboardingRedirect() {
    const { user, authLoading, currentModule, setModule, userProfile } = useStore(
        useShallow(s => ({
            user: s.user,
            authLoading: s.authLoading,
            currentModule: s.currentModule,
            setModule: s.setModule,
            userProfile: s.userProfile,
        }))
    );

    useEffect(() => {
        if (user) {
            setSentryUser(user.uid, user.email ?? undefined);
        } else if (!authLoading) {
            clearSentryUser();
        }
    }, [user, authLoading]);

    useEffect(() => {
        if (authLoading || !user) return;

        if (currentModule === 'onboarding') return;

        if (STANDALONE_MODULES.includes(currentModule as ModuleId)) return;

        if (env.skipOnboarding) return;

        if (user.isAnonymous && COMMERCIAL_MODULES.has(currentModule as ModuleId)) {
            return;
        }

        if (user.isAnonymous) return;

        const profileStillPending = userProfile?.id === 'pending';
        const hasExplicitlySkipped = typeof window !== 'undefined' && localStorage.getItem('onboarding_dismissed') === 'true';
        const hasFounderPreviewPending = typeof window !== 'undefined' && localStorage.getItem('indii_founder_preview_pending') === 'true';

        if ((profileStillPending || hasFounderPreviewPending) && !hasExplicitlySkipped) {
            if (hasFounderPreviewPending) {
                try {
                    localStorage.setItem('indii_founder_funnel_active', 'true');
                    localStorage.removeItem('indii_founder_preview_pending');
                } catch {
                    // ignore
                }
            }
            setModule('onboarding');
        }
    }, [user, authLoading, currentModule, setModule, userProfile]);
}

/**
 * Honors a ?module=<id> deep link (e.g. the founder site's "Secure Founder
 * Access" button → founders-checkout paywall). Applies once the user is
 * authenticated; anonymous visitors keep the normal gate → login flow and the
 * link still lands them after sign-in. The founder-preview onboarding path
 * keeps priority — a pending walkthrough is never skipped by the deep link.
 */
function useModuleDeepLink() {
    const { user, authLoading, currentModule, setModule, userProfile } = useStore(
        useShallow(s => ({
            user: s.user,
            authLoading: s.authLoading,
            currentModule: s.currentModule,
            setModule: s.setModule,
            userProfile: s.userProfile,
        }))
    );

    const deepLinkRef = useRef<ReturnType<typeof readModuleDeepLinkFromLocation> | undefined>(undefined);
    if (deepLinkRef.current === undefined) {
        deepLinkRef.current = readModuleDeepLinkFromLocation();
    }

    useEffect(() => {
        const target = deepLinkRef.current;
        if (!target || authLoading || !user || user.isAnonymous) return;
        const onboardingPending =
            userProfile?.id === 'pending' ||
            (typeof window !== 'undefined' && localStorage.getItem('indii_founder_preview_pending') === 'true');
        if (onboardingPending) return; // walkthrough first; link stays armed for next visit
        if (currentModule !== target) {
            setModule(target);
        }
        deepLinkRef.current = null;
    }, [user, authLoading, userProfile, currentModule, setModule]);
}

function GuestGate({ onUpgrade }: { onUpgrade: () => void }) {
    return (
        <div className="flex flex-col items-center justify-center h-full gap-6 text-gray-400 px-6 text-center">
            <div className="text-2xl">🔒</div>
            <div className="text-xl font-semibold text-gray-200">Account required</div>
            <p className="text-sm text-gray-500 max-w-xs">
                This feature requires a free account. Sign up in seconds to unlock distribution, finance, licensing, and more.
            </p>
            <button
                onClick={onUpgrade}
                className="px-6 py-2.5 bg-dept-creative hover:bg-dept-creative-glow text-white rounded-lg text-sm font-semibold transition-colors"
            >
                Create Free Account
            </button>
        </div>
    );
}

function UpgradeGate({ onUpgrade }: { onUpgrade: () => void }) {
    return (
        <div className="flex flex-col items-center justify-center h-full gap-6 text-gray-400 px-6 text-center">
            <div className="text-2xl">⭐</div>
            <div className="text-xl font-semibold text-gray-200">Premium feature</div>
            <p className="text-sm text-gray-500 max-w-xs">
                This feature requires a subscription. Upgrade to Pro or Studio to unlock distribution, finance, licensing, and more.
            </p>
            <button
                onClick={onUpgrade}
                className="px-6 py-2.5 bg-dept-creative hover:bg-dept-creative-glow text-white rounded-lg text-sm font-semibold transition-colors"
            >
                Upgrade Now
            </button>
        </div>
    );
}

interface ModuleRendererProps {
    moduleId: ModuleId;
}

function ModuleRenderer({ 
    moduleId, 
    subscription, 
    subLoading 
}: ModuleRendererProps & { 
    subscription: Subscription | null; 
    subLoading: boolean 
}) {
    const location = useLocation();
    const subPath = useMemo(() => {
        const segments = location.pathname.split('/').filter(Boolean);
        return segments.length > 1 ? segments[1] : undefined;
    }, [location.pathname]);
    const isVideoCreativeRoute = useMemo(() => {
        const segments = location.pathname.split('/').filter(Boolean);
        return (
            ['video', 'video-producer', 'video-studio'].includes(segments[0] ?? '')
            || (segments[0] === 'creative' && segments[1] === 'video')
        );
    }, [location.pathname]);

    const { user, setModule } = useStore(
        useShallow(s => ({ user: s.user, setModule: s.setModule }))
    );
    const organizationAccess = useOrganizationAccess();

    const ModuleComponent = MODULE_COMPONENTS[moduleId];

    if (!ModuleComponent) {
        return (
            <div className="flex flex-col items-center justify-center h-full gap-4 text-gray-400">
                <div className="text-2xl">404</div>
                <div className="text-xl font-semibold text-gray-300">Module not found</div>
                <div className="text-sm text-gray-500">The page <code className="text-dept-creative">/{moduleId}</code> doesn't exist.</div>
            </div>
        );
    }

    if (
        organizationAccess.activeOrganizationId
        && organizationAccess.isControlledModule(moduleId)
    ) {
        if (organizationAccess.status === 'loading' || organizationAccess.status === 'idle') {
            return <LoadingFallback />;
        }
        if (organizationAccess.status === 'error') {
            return (
                <div className="flex flex-col items-center justify-center h-full gap-4 px-6 text-center text-gray-400">
                    <div className="text-2xl">⚠️</div>
                    <div className="text-xl font-semibold text-gray-200">Permissions unavailable</div>
                    <p className="text-sm text-gray-500 max-w-md">
                        Organization access could not be verified, so this module is blocked until verification succeeds.
                    </p>
                    <button
                        type="button"
                        onClick={() => void organizationAccess.refresh()}
                        className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-sm text-white"
                    >
                        Retry verification
                    </button>
                </div>
            );
        }
        if (!organizationAccess.canAccessModule(moduleId)) {
            return (
                <div className="flex flex-col items-center justify-center h-full gap-4 px-6 text-center text-gray-400">
                    <div className="text-2xl">🔒</div>
                    <div className="text-xl font-semibold text-gray-200">Organization access denied</div>
                    <p className="text-sm text-gray-500 max-w-md">
                        Your organization role does not grant access to {MODULE_DISPLAY_NAMES[moduleId] || moduleId}.
                        Ask the organization owner to update your Access Control policy.
                    </p>
                    <button
                        type="button"
                        onClick={() => setModule('dashboard')}
                        className="px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-sm text-white"
                    >
                        Return to Home
                    </button>
                </div>
            );
        }
    }

    const gatedModules = getGatedModuleIds();
    if (gatedModules.has(moduleId)) {
        return <GatedModuleFallback moduleName={moduleId} />;
    }

    if (subPath && /^\d+$/.test(subPath)) {
        return (
            <div className="flex flex-col items-center justify-center h-full gap-4 text-gray-400">
                <div className="text-2xl">404</div>
                <div className="text-xl font-semibold text-gray-300">Not found</div>
                <div className="text-sm text-gray-500">
                    <code className="text-dept-creative">/{moduleId}/{subPath}</code> doesn't exist.
                </div>
            </div>
        );
    }

    if (user?.isAnonymous && COMMERCIAL_MODULES.has(moduleId) && !env.skipOnboarding) {
        return <GuestGate onUpgrade={() => setModule('onboarding')} />;
    }

    if (!user?.isAnonymous && !subLoading && COMMERCIAL_MODULES.has(moduleId) && !env.skipOnboarding) {
        if (subscription?.tier === SubscriptionTier.FREE) {
            return <UpgradeGate onUpgrade={() => setModule('finance')} />;
        }
    }

    if (moduleId === 'creative') {
        return <ModuleComponent initialMode={isVideoCreativeRoute ? 'video' : 'image'} />;
    }

    return <ModuleComponent />;
}

/** Brief "you're presenting" pill + quiet watermark + Electron snapshot action. */
function PresentModeHint() {
    const [visible, setVisible] = useState(true);
    const [capturing, setCapturing] = useState(false);
    const canSnapshot = canCaptureSnapshot();
    useEffect(() => {
        const timer = window.setTimeout(() => setVisible(false), 2000);
        return () => window.clearTimeout(timer);
    }, []);
    const handleSnapshot = async () => {
        if (capturing) return;
        setCapturing(true);
        try {
            await captureAndShareSnapshot();
        } finally {
            setCapturing(false);
        }
    };
    return (
        <>
            {visible && (
                <div role="status" className="pointer-events-none fixed left-1/2 top-4 z-[200] -translate-x-1/2 rounded-full border border-white/15 bg-black/80 px-4 py-1.5 text-xs font-semibold text-white/80 backdrop-blur-md">
                    Presenting · Shift+P to exit
                </div>
            )}
            <div data-present-watermark className="fixed bottom-4 right-16 z-[250] flex items-center gap-3">
                {canSnapshot && (
                    <button
                        type="button"
                        onClick={() => void handleSnapshot()}
                        disabled={capturing}
                        className="rounded-full border border-white/20 bg-black/80 px-3 py-1.5 text-[11px] font-semibold text-white/90 backdrop-blur-md transition-colors hover:border-amber-400/60 hover:text-white"
                    >
                        {capturing ? 'Capturing…' : 'Snapshot'}
                    </button>
                )}
                <span className="pointer-events-none rounded-full bg-black/70 px-2.5 py-1 font-mono text-[11px] font-semibold tracking-[0.18em] text-white/45 backdrop-blur-sm">
                    indii.music
                </span>
            </div>
        </>
    );
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function AppContent({ currentModule, showChrome, isDesktop, isAnyPhone, shortcutsModal }: any) {
    useOnboardingRedirect();
    useModuleDeepLink();

    // Present mode: clean screenshots / screen recordings (Shift+P or ?present=1).
    const presenting = usePresentMode();
    useEffect(() => installPresentModeShortcut(), []);

    const { subscription, loading: subLoading } = useSubscription();

    const {
        isAgentOpen,
        toggleAgentWindow,
        isSettingsOpen,
        setSettingsOpen,
        isQuickNotesOpen,
        setQuickNotesOpen,
        conversationMode,
    } = useStore(
        useShallow(s => ({
            isAgentOpen: s.isAgentOpen,
            toggleAgentWindow: s.toggleAgentWindow,
            isSettingsOpen: s.isSettingsOpen,
            setSettingsOpen: s.setSettingsOpen,
            isQuickNotesOpen: s.isQuickNotesOpen,
            setQuickNotesOpen: s.setQuickNotesOpen,
            conversationMode: s.conversationMode,
        }))
    );
    const userId = useStore(s => s.user?.uid);

    // Global settings shortcut (Cmd+, / Ctrl+,)
    useGlobalShortcut({
        id: 'global-settings-meta',
        key: ',',
        meta: true,
        priority: 'high',
        ignoreInput: true,
        handler: (e) => {
            e.preventDefault();
            setSettingsOpen(!isSettingsOpen);
        }
    }, [isSettingsOpen, setSettingsOpen]);

    useGlobalShortcut({
        id: 'global-settings-ctrl',
        key: ',',
        ctrl: true,
        priority: 'high',
        ignoreInput: true,
        handler: (e) => {
            e.preventDefault();
            setSettingsOpen(!isSettingsOpen);
        }
    }, [isSettingsOpen, setSettingsOpen]);

    // Global quick notes shortcut (Cmd+J / Ctrl+J)
    useGlobalShortcut({
        id: 'global-quick-notes-meta',
        key: 'j',
        meta: true,
        priority: 'high',
        ignoreInput: true,
        handler: (e) => {
            e.preventDefault();
            setQuickNotesOpen(!isQuickNotesOpen);
        }
    }, [isQuickNotesOpen, setQuickNotesOpen]);

    useGlobalShortcut({
        id: 'global-quick-notes-ctrl',
        key: 'j',
        ctrl: true,
        priority: 'high',
        ignoreInput: true,
        handler: (e) => {
            e.preventDefault();
            setQuickNotesOpen(!isQuickNotesOpen);
        }
    }, [isQuickNotesOpen, setQuickNotesOpen]);

    // Global save interceptor (Cmd+S)
    useGlobalShortcut({
        id: 'global-save',
        key: 's',
        meta: true,
        priority: 'high',
        ignoreInput: true,
        handler: (e) => {
            e.preventDefault();
            window.dispatchEvent(new CustomEvent('indii:save-request', { detail: { source: 'keyboard' } }));
        }
    });

    // Global menu save interceptor (Electron generic 'Save' menu item)
    useEffect(() => {
        if (!window.electronAPI?.menu?.onSaveTriggered) return;
        return window.electronAPI.menu.onSaveTriggered(() => {
            window.dispatchEvent(new CustomEvent('indii:save-request', { detail: { source: 'menu' } }));
        });
    }, []);

    return (
        <div
            className="flex h-screen w-screen bg-background text-foreground overflow-hidden"
            data-testid="app-container"
            data-build-sha={import.meta.env.VITE_BUILD_SHA ?? 'development'}
        >
            <BusinessActivityTracker userId={userId} currentModule={currentModule} />
            <GlobalDropZone>
                <ShareTargetHandler />
                <BiometricGate>
                    <WorkspaceBackground inactive={conversationMode === 'boardroom'} className="flex w-full h-full">
                        {showChrome && (
                            <div className="hidden md:block h-full">
                                <ErrorBoundary>
                                    <Sidebar />
                                </ErrorBoundary>
                            </div>
                        )}

                        <main id="main-content" className="flex-1 flex flex-col min-w-0 bg-background relative z-0">
                            {/*
                              ISSUE-1189: the studio shell shipped with zero `<h1>` on the page, so a
                              screen-reader user had no page-level heading to orient from and no
                              announcement of which of the ~28 destinations they were in. Rendered
                              visually hidden because the design intentionally carries the module
                              identity through the sidebar and ambient theming rather than a drawn
                              title — the heading is required for the document outline, not the layout.
                            */}
                            <h1 className="sr-only">
                                {MODULE_DISPLAY_NAMES[currentModule as ModuleId] || currentModule}
                            </h1>

                            <ModuleAmbientBackground />

                            <Suspense fallback={null}>
                                <AudioVisualizer />
                            </Suspense>

                            {showChrome && (
                                <MobileHeader />
                            )}

                            {showChrome && (
                                <SmartNextActionBanner />
                            )}

                            {/*
                              * Bottom clearance for anything fixed over the module content:
                              *   88px  — MobileTabBar, phones only
                              *   var() — CookieConsentBanner, published while it is on screen
                              * Composed here rather than per-module so centred full-height
                              * layouts (onboarding's career grid) are never rendered underneath
                              * the banner. See ISSUE-1187.
                              *
                              * `@container` makes this box the query root for every module.
                              * Modules size their internal rails against the space they were
                              * actually given, not against the viewport — the viewport can say
                              * "2xl" while the right panel has left the module 840px. See
                              * ISSUE-1267.
                              */}
                            <div
                                data-module-scroller
                                className="@container flex-1 overflow-y-auto relative z-10 custom-scrollbar"
                                style={{
                                    paddingBottom: `calc(${isAnyPhone ? '88px' : '0px'} + var(--consent-banner-space, 0px))`,
                                }}
                            >
                                <ModuleErrorBoundary key={currentModule} moduleName={currentModule}>
                                    <Suspense fallback={<LoadingFallback />}>
                                        <ModuleRenderer 
                                            moduleId={currentModule as ModuleId} 
                                            subscription={subscription} 
                                            subLoading={subLoading} 
                                        />
                                    </Suspense>
                                </ModuleErrorBoundary>
                            </div>
                        </main>

                        {showChrome && isDesktop && (
                            <ErrorBoundary>
                                <RightPanel />
                            </ErrorBoundary>
                        )}
                    </WorkspaceBackground>
                </BiometricGate>

                {showChrome && (
                    <ErrorBoundary>
                        <WorkspaceBackground inactive={conversationMode === 'boardroom'} className="contents">
                            <MobileTabBar />
                        </WorkspaceBackground>
                    </ErrorBoundary>
                )}

                <ApprovalModal />
                <CostWarningModal />
                <ApprovalManager />
                {!presenting && (
                    <>
                        <PWAInstallPrompt />
                        <Suspense fallback={null}>
                            <TransmissionMonitor />
                        </Suspense>
                        <UpdaterMonitor />
                    </>
                )}

                <UnifiedCommandMenu />

                {conversationMode === 'boardroom' && (
                    <Suspense fallback={null}>
                        <BoardroomModule />
                    </Suspense>
                )}

                {!presenting && (
                    <>
                        <UploadQueueMonitor />
                        <BackgroundJobMonitor />
                    </>
                )}
                <AudioPIPPlayer />

                <GlobalKeyboardShortcuts isOpen={shortcutsModal.isOpen} onClose={shortcutsModal.close} />

                {!presenting && (
                    <>
                        <CookieConsentBanner />
                        <FirstRunTour />
                        <AgentFeedbackWidget />
                        <TaskPlanWidget />
                    </>
                )}

                {presenting && <PresentModeHint />}

                <AgentCanvasPanel />

                {isAgentOpen && conversationMode !== 'boardroom' && (
                    <ErrorBoundary>
                        <ChatOverlay onClose={toggleAgentWindow} />
                    </ErrorBoundary>
                )}

                <AlertDialog />
                <PromptDialog />
                <CampaignConfigDialog />
                <WalletConnectDialog />
                <AddTaxCollaboratorDialog />
                <ConnectDistributorModal />
                <CreateCampaignDialog />
                <NewProjectModal />
                <SettingsModal isOpen={isSettingsOpen} onClose={() => setSettingsOpen(false)} />
                <QuickNotesDrawer isOpen={isQuickNotesOpen} onClose={() => setQuickNotesOpen(false)} />
            </GlobalDropZone>
        </div>
    );
}

interface AppShellProps {
    activeModule: string;
    activeShowChrome: boolean;
    isDesktop: boolean;
    isAnyPhone: boolean;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    shortcutsModal: any;
}

export default function AppShell({ activeModule, activeShowChrome, isDesktop, isAnyPhone, shortcutsModal }: AppShellProps) {
    return (
        <MotionConfig reducedMotion="user">
            <ResponsiveLayoutProvider>
                <VoiceProvider>
                    <ThemeProvider>
                        <ToastProvider>
                            <OrganizationAccessProvider>
                                <AppContent
                                    currentModule={activeModule}
                                    showChrome={activeShowChrome}
                                    isDesktop={isDesktop}
                                    isAnyPhone={isAnyPhone}
                                    shortcutsModal={shortcutsModal}
                                />
                            </OrganizationAccessProvider>
                        </ToastProvider>
                    </ThemeProvider>
                </VoiceProvider>
            </ResponsiveLayoutProvider>
        </MotionConfig>
    );
}
