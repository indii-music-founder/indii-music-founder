/**
 * Where an account opens (BOS plan §6.1). An account first created on a
 * signing link (`/sign`) or the collaborator page (`/collaborations`) belongs
 * to someone who signed a split sheet for another artist; it opens on its
 * split sheets until the person chooses to set up their own artist workspace.
 * Every other account keeps the studio.
 */

export type HomeModule = 'collaborations' | 'studio';

const COLLABORATOR_ENTRY_PATHS = ['/sign', '/collaborations'];

/** The home for a profile created while the browser is at `pathname`; undefined keeps the default. */
export function homeModuleForNewProfile(pathname: string): HomeModule | undefined {
    const path = pathname.replace(/\/+$/, '') || '/';
    return COLLABORATOR_ENTRY_PATHS.includes(path) ? 'collaborations' : undefined;
}

export function homeModuleForNewProfileFromLocation(): HomeModule | undefined {
    return typeof window === 'undefined' ? undefined : homeModuleForNewProfile(window.location.pathname);
}
