import { renderStartupFallback } from '@/startupFallback';

/**
 * ISSUE-1796: the Studio's scripts name each other through the import map in
 * `index.html` (`scripts/import-map-chunks.mjs`) and look up the files to
 * preload with `import.meta.resolve`. A browser without either cannot load
 * anything past the entry script (Safari and iOS before 16.4, Chrome and Edge
 * before 105, Firefox before 108), so it gets a notice instead of a blank page.
 * The entry script and the two chunks it imports name files directly, so this
 * check always gets to run.
 */
export interface ModuleFeatures {
    importMap: boolean;
    importMetaResolve: boolean;
}

export function readModuleFeatures(): ModuleFeatures {
    const script = typeof HTMLScriptElement === 'undefined' ? undefined : HTMLScriptElement;
    return {
        importMap: typeof script?.supports === 'function' && script.supports('importmap'),
        importMetaResolve: typeof import.meta.resolve === 'function',
    };
}

export function isBrowserSupported(features: ModuleFeatures = readModuleFeatures()): boolean {
    return features.importMap && features.importMetaResolve;
}

export function renderUnsupportedBrowserNotice(): void {
    renderStartupFallback(
        'Update Chrome, Edge, Safari or Firefox to the latest version (on iPhone and iPad, update iOS), then open indii.music again.',
        { message: 'This browser is too old to run indii.music.', reload: false },
    );
}
