import { test, expect } from './fixtures/auth';

/**
 * Workflow Builder Module E2E Tests (structural: mock sign-in and mock backend).
 * Covers: the sidebar link, the builder's toolbar, the React Flow canvas and its controls.
 * A missing sidebar link, module or canvas fails these tests; nothing here skips.
 */

test.describe('Workflow Builder Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens from the sidebar with the builder toolbar', async ({ authedPage: page }) => {
        const nav = page.getByTestId('nav-item-workflow');
        await nav.click();

        await expect(page).toHaveURL(/\/workflow$/);
        await expect(nav).toHaveAttribute('aria-current', 'page');
        const module = page.locator('[data-module-scroller]');
        await expect(module.getByRole('heading', { name: 'Flow-Be Engine', exact: true })).toBeVisible();
        await expect(module.getByRole('button', { name: 'Run Workflow', exact: true })).toBeVisible();
        await expect(module.getByRole('button', { name: 'Save', exact: true })).toBeVisible();
        await expect(module.getByPlaceholder('Workflow Name')).toBeEditable();
    });

    test('shows the canvas with its controls and the starter templates', async ({ authedPage: page }) => {
        await page.getByTestId('nav-item-workflow').click();

        // React Flow's own wrapper, zoom controls and minimap: the canvas really mounted.
        await expect(page.getByTestId('rf__wrapper')).toBeVisible({ timeout: 15_000 });
        await expect(page.getByTestId('rf__controls')).toBeVisible();
        await expect(page.getByTestId('rf__minimap')).toBeVisible();
        await expect(page.getByRole('button', { name: 'fit view', exact: true })).toBeVisible();

        const module = page.locator('[data-module-scroller]');
        for (const template of ['Campaign Launch', 'Merch Drop', 'Tour Planning']) {
            await expect(module.getByRole('button', { name: template, exact: true })).toBeVisible();
        }
    });
});
