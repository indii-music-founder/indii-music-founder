import { useEffect, useRef } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/core/store';
import { STANDALONE_MODULES, type ModuleId } from '@/core/constants';
import { env } from '@/config/env';
import { readModuleDeepLinkFromLocation } from '@/utils/moduleDeepLink';

const ONBOARDING_DISMISSED_KEY = 'onboarding_dismissed';
const FOUNDER_PREVIEW_PENDING_KEY = 'indii_founder_preview_pending';
const FOUNDER_FUNNEL_ACTIVE_KEY = 'indii_founder_funnel_active';

function readFlag(key: string): boolean {
    return typeof window !== 'undefined' && localStorage.getItem(key) === 'true';
}

/**
 * Sends a brand-new account to onboarding once, after its profile is created.
 *
 * `userProfile.id === 'pending'` is the store placeholder while Firestore is
 * still answering. It does not mean "new account": treating it that way sent
 * every returning artist who opened a link or reloaded a page (/files,
 * /marketing, ...) to onboarding before their profile arrived. The decision
 * therefore waits for the load to finish and uses `isNewProfile`, which
 * `loadUserProfile` sets only when it had to create the profile.
 *
 * The founder-preview walkthrough is an explicit request from the founder
 * site and keeps its immediate redirect.
 */
export function useOnboardingRedirect(): void {
    const { user, authLoading, currentModule, setModule, userProfile, isNewProfile } = useStore(
        useShallow(s => ({
            user: s.user,
            authLoading: s.authLoading,
            currentModule: s.currentModule,
            setModule: s.setModule,
            userProfile: s.userProfile,
            isNewProfile: s.isNewProfile,
        }))
    );
    const decidedForUid = useRef<string | null>(null);

    useEffect(() => {
        if (authLoading || !user || user.isAnonymous) return;
        if (env.skipOnboarding) return;

        const hasExplicitlySkipped = readFlag(ONBOARDING_DISMISSED_KEY);
        const canRedirectFromHere =
            currentModule !== 'onboarding' && !STANDALONE_MODULES.includes(currentModule as ModuleId);

        if (readFlag(FOUNDER_PREVIEW_PENDING_KEY)) {
            if (!canRedirectFromHere || hasExplicitlySkipped) return;
            try {
                localStorage.setItem(FOUNDER_FUNNEL_ACTIVE_KEY, 'true');
                localStorage.removeItem(FOUNDER_PREVIEW_PENDING_KEY);
            } catch {
                // Storage unavailable (private mode); the redirect still applies.
            }
            setModule('onboarding');
            return;
        }

        // Wait for the stored profile; then decide once per signed-in account so
        // finishing or leaving onboarding never bounces the artist back.
        if (userProfile?.id === 'pending') return;
        if (decidedForUid.current === user.uid) return;
        decidedForUid.current = user.uid;

        if (isNewProfile && !hasExplicitlySkipped && canRedirectFromHere) {
            setModule('onboarding');
        }
    }, [user, authLoading, currentModule, setModule, userProfile, isNewProfile]);
}

/**
 * Honors a ?module=<id> deep link (e.g. the founder site's "Secure Founder
 * Access" button → founders-checkout paywall). Applies once the user is
 * authenticated and the profile has loaded, so it also wins over a new
 * account's onboarding redirect; anonymous visitors keep the normal gate →
 * login flow and the link still lands them after sign-in. A pending founder
 * preview keeps priority: the link stays armed for the next visit.
 */
export function useModuleDeepLink(): void {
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
            userProfile?.id === 'pending' || readFlag(FOUNDER_PREVIEW_PENDING_KEY);
        if (onboardingPending) return;
        if (currentModule !== target) {
            setModule(target);
        }
        deepLinkRef.current = null;
    }, [user, authLoading, userProfile, currentModule, setModule]);
}

/**
 * Opens an account born on a signing link on its split sheets
 * (`homeModule: 'collaborations'`, BOS plan §6.1) instead of the studio.
 * Decides once per signed-in account, after the profile loads, and only from
 * the default landing page, so a link to any other page still wins.
 */
export function useHomeModuleRedirect(): void {
    const { user, authLoading, currentModule, setModule, userProfile } = useStore(
        useShallow(s => ({
            user: s.user,
            authLoading: s.authLoading,
            currentModule: s.currentModule,
            setModule: s.setModule,
            userProfile: s.userProfile,
        }))
    );
    const decidedForUid = useRef<string | null>(null);

    useEffect(() => {
        if (authLoading || !user || user.isAnonymous) return;
        if (!userProfile || userProfile.id === 'pending' || userProfile.uid !== user.uid) return;
        if (decidedForUid.current === user.uid) return;
        decidedForUid.current = user.uid;
        if (userProfile.homeModule === 'collaborations' && currentModule === 'dashboard' && !readModuleDeepLinkFromLocation()) {
            setModule('collaborations');
        }
    }, [user, authLoading, currentModule, setModule, userProfile]);
}
