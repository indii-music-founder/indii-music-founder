import { expect, type Locator, type Page } from '@playwright/test';

/** Uncaught errors the mock harness causes on every load; they say nothing about the module under test. */
const HARNESS_ERRORS = ['auth/invalid-api-key', 'permission-denied', 'offline'];

/**
 * Opens a module from the ⌘K menu, the way a signed-in artist reaches one that
 * has no sidebar entry (Files, History & Vault). `label` is the name the menu shows.
 */
export async function openFromCommandMenu(page: Page, label: string): Promise<void> {
    const search = await openCommandMenu(page);
    // The search box narrows the list to one entry, so a "Recent" copy of the
    // same module cannot make the locator ambiguous.
    await search.fill(label);
    await page.getByRole('option', { name: label, exact: true }).click();
    await expect(search).toBeHidden();
}

/** Opens the ⌘K menu and returns its search box. The dialog wrapper has no size of its own, so the box is the sign that it is open. */
export async function openCommandMenu(page: Page): Promise<Locator> {
    await page.keyboard.press('ControlOrMeta+k');
    const search = page.getByPlaceholder('Search commands, navigate modules, open settings...');
    await expect(search).toBeVisible();
    return search;
}

/** Records uncaught page errors; `fatal()` returns the ones the mock harness does not explain. */
export function trackPageErrors(page: Page): { fatal: () => string[] } {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    return {
        fatal: () => errors.filter((message) => !HARNESS_ERRORS.some((known) => message.includes(known))),
    };
}

/**
 * Opens a specialist tab of the Marketing Department and returns its pane.
 * Brand, Publicist, Social, CRM and Analytics are tabs there, not sidebar
 * destinations (ISSUE-1442); `departments` is the campaign workspace.
 */
export async function openMarketingTab(
    page: Page,
    tab: 'departments' | 'brand' | 'publicist' | 'social' | 'crm' | 'analytics',
): Promise<Locator> {
    await page.getByTestId('nav-item-marketing').click();
    const tabButton = page.getByTestId(`marketing-tab-${tab}`);
    await tabButton.click();
    await expect(tabButton).toHaveAttribute('aria-selected', 'true');
    const pane = page.getByTestId(`marketing-pane-${tab}`);
    await expect(pane).toBeVisible();
    return pane;
}
