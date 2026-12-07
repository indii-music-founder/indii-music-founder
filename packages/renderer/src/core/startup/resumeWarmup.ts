import type { ModuleId } from '@/core/constants';
import { hasRememberedAccount } from '@/services/auth/lastAccountKey';
import { logger } from '@/utils/logger';

/**
 * Reopening the app while signed in used to load its code one step after
 * another: restore the session, then load the account-boundary check, then
 * the Studio shell, then the module's screen (ISSUE-1788). When this browser
 * profile was signed in last time, start all of that at once, alongside the
 * session restore. The code is normally already in the browser cache, so
 * this costs no download; React then finds each piece loaded when it needs it.
 *
 * Signed-out visitors are not affected: nothing is remembered for them, so
 * the sign-in screen still loads only what it needs.
 */

let started = false;

const warn = (what: string) => (error: unknown) => {
    // The normal load path imports the same code again and reports a real failure itself.
    logger.warn(`[ResumeWarmup] Could not preload ${what}; it will load when needed.`, error);
};

/** Returns true when it started preloading; false when nothing is remembered or it already ran. */
export function warmSignedInSurface(moduleId: ModuleId): boolean {
    if (started || !hasRememberedAccount()) return false;
    started = true;
    import('@/services/auth/AccountBoundaryCleanup').catch(warn('the account boundary check'));
    import('@/services/security/ExecApprovalService').catch(warn('exec approvals'));
    // Lazy parts of every signed-in screen, which React otherwise finds one after another
    // as each one before them loads: the bug report dialog shares the shell's Suspense
    // boundary, and the shell renders the other two (ISSUE-1793).
    import('@/modules/debug/BugReportDialog').catch(warn('the bug report dialog'));
    import('@/components/shared/AudioVisualizer').catch(warn('the audio visualizer'));
    import('@/modules/distribution/components/TransmissionMonitor').catch(warn('the transmission monitor'));
    import('@/core/AppShell')
        .then(({ default: AppShell }) => AppShell.preloadModuleScreen(moduleId))
        .catch(warn(`the Studio shell and the ${moduleId} screen`));
    return true;
}

export function __resetResumeWarmupForTests(): void {
    started = false;
}
