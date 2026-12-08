import { test, expect } from './fixtures/auth';

/**
 * Knowledge Base Module E2E Tests (structural: mock sign-in and mock backend).
 * Covers: the sidebar link, the Documents tab, document search and upload, the empty state.
 * A missing sidebar link or module fails these tests; nothing here skips.
 */

test.describe('Knowledge Base Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens from the sidebar on the Documents tab', async ({ authedPage: page }) => {
        const nav = page.getByTestId('nav-item-knowledge');
        await nav.click();

        await expect(page).toHaveURL(/\/knowledge$/);
        await expect(nav).toHaveAttribute('aria-current', 'page');
        const module = page.locator('[data-module-scroller]');
        await expect(module.getByRole('heading', { level: 1, name: 'Knowledge Base', exact: true })).toBeVisible();
        await expect(page.getByTestId('knowledge-tab-knowledge')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByTestId('knowledge-tab-notes')).toHaveAttribute('aria-selected', 'false');
    });

    test('offers document search and upload, and says so when there are no documents', async ({ authedPage: page }) => {
        await page.getByTestId('nav-item-knowledge').click();

        const module = page.locator('[data-module-scroller]');
        await expect(module.getByRole('heading', { name: 'No documents found', exact: true })).toBeVisible();
        await expect(module.getByLabel('Upload knowledge documents')).toBeAttached();
        await expect(module.getByRole('button', { name: 'Ask your documents', exact: true })).toBeVisible();

        const search = module.getByPlaceholder('Search documents…');
        await search.fill('tour rider');
        await expect(search).toHaveValue('tour rider');
        // The mock artist has no documents, so a search still shows the empty state.
        await expect(module.getByRole('heading', { name: 'No documents found', exact: true })).toBeVisible();
    });
});
