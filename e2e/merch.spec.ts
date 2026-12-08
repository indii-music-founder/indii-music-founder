import { test, expect } from './fixtures/auth';

/**
 * Merch & Commerce Module E2E Tests (structural: mock sign-in and mock backend).
 * Covers: the sidebar link, the Merchandise dashboard and its sections, the empty states.
 * A missing sidebar link or module fails these tests; nothing here skips.
 */

test.describe('Merch Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens from the sidebar on the Merchandise dashboard', async ({ authedPage: page }) => {
        const nav = page.getByTestId('nav-item-merch');
        await nav.click();

        await expect(page).toHaveURL(/\/merch$/);
        await expect(nav).toHaveAttribute('aria-current', 'page');
        await expect(page.getByTestId('merch-dashboard-content')).toBeVisible();
        await expect(page.getByTestId('new-design-btn')).toBeVisible();
    });

    test('the dashboard lists its sections and reports an empty catalog honestly', async ({ authedPage: page }) => {
        await page.getByTestId('nav-item-merch').click();

        const module = page.locator('[data-module-scroller]');
        for (const section of ['Dashboard', 'Catalog', 'Pricing', 'POD Partners']) {
            await expect(module.getByRole('button', { name: section, exact: true })).toBeVisible();
        }
        await expect(page.getByTestId('trend-score-title')).toHaveText('Trend Score');
        await expect(page.getByTestId('production-performance-title')).toHaveText('Production Velocity');
        // The mock artist has sold nothing: the dashboard says so and invents no figures.
        await expect(module.getByRole('heading', { name: 'Top Performing Products', exact: true })).toBeVisible();
        await expect(module.getByText('No product sales data available yet.', { exact: true })).toBeVisible();
        await expect(module.getByText('No trend data available yet.', { exact: true })).toBeVisible();
    });
});
