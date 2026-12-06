import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { ModuleId } from '@/core/constants';
import { importWithRetry } from '@/utils/dynamicImport';
import { logger } from '@/utils/logger';

/**
 * The screen each module renders inside the Studio shell, loaded on first use.
 *
 * Every screen can also be preloaded: a signed-in artist reopening the app
 * starts fetching the screen they will land on while sign-in is still being
 * restored, instead of only after the shell has mounted (ISSUE-1788).
 */

export interface ModuleProps {
    initialMode?: 'image' | 'video';
    [key: string]: unknown;
}

export type ModuleScreen = LazyExoticComponent<ComponentType<ModuleProps>> & {
    /** Starts loading the screen's code. Safe to call more than once. */
    preload: () => void;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ScreenModule = { default: ComponentType<any> };

function screen(componentImport: () => Promise<ScreenModule>): ModuleScreen {
    let loading: Promise<ScreenModule> | undefined;
    // One request for both the preload and the render. A failed preload is
    // forgotten, so the render tries again (and reports the error) itself.
    const load = () => {
        loading ??= importWithRetry(componentImport).catch((error: unknown) => {
            loading = undefined;
            throw error;
        });
        return loading;
    };
    return Object.assign(lazy(load), {
        preload: () => {
            load().catch((error: unknown) => logger.warn('[ModuleScreens] Preload failed; the screen will load when shown.', error));
        },
    });
}

export const MODULE_SCREENS: Record<ModuleId, ModuleScreen> = {
    'dashboard': screen(() => import('@/modules/dashboard/Dashboard')),
    'creative': screen(() => import('@/modules/creative/CreativeStudio')),
    'legal': screen(() => import('@/modules/legal/LegalDashboard')),
    'marketing': screen(() => import('@/modules/marketing/MarketingDashboard')),
    'workflow': screen(() => import('@/modules/workflow/WorkflowLab')),
    'knowledge': screen(() => import('@/modules/knowledge/KnowledgeBase')),
    'road': screen(() => import('@/modules/touring/RoadManager')),
    'social': screen(() => import('@/modules/social/SocialDashboard')),
    'brand': screen(() => import('@/modules/marketing/components/BrandManager')),
    'campaign': screen(() => import('@/modules/marketing/components/CampaignDashboard')),
    'publicist': screen(() => import('@/modules/publicist/PublicistDashboard')),
    'publishing': screen(() => import('@/modules/publishing/PublishingDashboard')),
    'finance': screen(() => import('@/modules/finance/FinanceDashboard')),
    'licensing': screen(() => import('@/modules/licensing/LicensingDashboard')),
    'onboarding': screen(() => import('@/modules/onboarding/pages/OnboardingPage')),
    'agent': screen(() => import('@/modules/agent/components/AgentDashboard')),
    'files': screen(() => import('@/modules/files/FileDashboard')),
    'distribution': screen(() => import('@/modules/distribution/DistributionDashboard')),
    'merch': screen(() => import('@/modules/merchandise/MerchStudio')),
    'marketplace': screen(() => import('@/modules/marketplace')),
    'observability': screen(() => import('@/modules/observability/ObservabilityDashboard')),
    'select-org': screen(() => import('@/modules/select-org/SelectOrg')),
    'history': screen(() => import('@/modules/history/HistoryDashboard')),
    'notes': screen(() => import('@/modules/notes/NotesModule')),
    'debug': screen(() => import('@/modules/debug/MultimodalGauntlet')),
    'investor': screen(() => import('@/modules/investor/InvestorPortal')),
    'capture': screen(() => import('@/modules/capture/GhostCapture')),
    'memory': screen(() => import('@/modules/memory/MemoryDashboard')),
    'settings': screen(() => import('@/modules/settings/SettingsPanel')),
    'mobile-remote': screen(() => import('@/modules/mobile-remote/MobileRemote')),
    'analytics': screen(() => import('@/modules/analytics/GrowthIntelligenceDashboard')),
    'desktop': screen(() => import('@/modules/desktop/DesktopDashboard')),
    'founders-checkout': screen(() => import('@/modules/founders/FoundersCheckout')),
    'founders-portal': screen(() => import('@/modules/founders/FoundersPortal')),
    'sign': screen(() => import('@/modules/legal/signing/AgreementSigningPage')),
    'collaborations': screen(() => import('@/modules/legal/collaborations/CollaborationsPage')),
    'founders-recognition': screen(() => import('@/modules/founders/FoundersRecognition')),
    'video-popout': screen(() => import('@/modules/creative/video/editor/VideoPopout')),
    'registration': screen(() => import('@/modules/registration/RegistrationCenter')),
    'security': screen(() => import('@/modules/security/SecurityDashboard')),
    'devops': screen(() => import('@/modules/devops/DevopsDashboard')),
    'screenwriter': screen(() => import('@/modules/screenwriter/ScreenwriterDashboard')),
    'crm': screen(() => import('@/modules/crm/CRMDashboard')),
    'raw-converter': screen(() => import('@/modules/raw-converter/RawConverterModule')),
    'project-canvas': screen(() => import('@/modules/project-canvas/ProjectCanvas')),
    'meeting-rooms': screen(() => import('@/modules/meeting-rooms/MeetingRoomsModule')),
};

/** Starts loading a module's screen; unknown ids are ignored. */
export function preloadModuleScreen(moduleId: ModuleId): void {
    MODULE_SCREENS[moduleId]?.preload();
}
