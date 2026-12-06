import { importWithRetry } from '@/utils/dynamicImport';

/**
 * Loads the judgment catalogue (`@/config/typesafeJudgments`) on first use.
 *
 * The catalogue is one module holding every question and threshold, about
 * 250 KB of minified script. Code that runs at startup (the store's services,
 * the application shell) must reach it through this loader, so the browser
 * downloads it when a judgment is first asked for and not before the first
 * screen (ISSUE-1780). Code that is itself loaded on demand may keep importing
 * the catalogue directly. For types, use `import type` from the catalogue.
 */
export function loadTypesafeJudgments(): Promise<typeof import('@/config/typesafeJudgments')> {
    return importWithRetry(() => import('@/config/typesafeJudgments'));
}
