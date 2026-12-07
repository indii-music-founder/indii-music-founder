import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/auth';
import { openCommandMenu, openFromCommandMenu, trackPageErrors } from './fixtures/navigation';

/**
 * Marketplace Module E2E Tests
 * Covers: what an artist gets today (the module is switched off), and the
 * storefront, Add Product dialog and empty state once it is switched on.
 *
 * Marketplace sits behind the `enable_marketplace` flag, which is off by
 * default: there is no sidebar or ⌘K entry, and /marketplace shows the
 * "In Development" page. The second group turns the flag on for the page under
 * test. A missing page or storefront fails the test.
 *
 * Run: npx playwright test e2e/marketplace.spec.ts
 */

/**
 * Turns the Marketplace flag on in the running Studio, as Remote Config would.
 * It reaches the flag service through the dev server's own module URL, so this
 * works only against the Vite dev server; the override lasts until a reload.
 */
async function switchMarketplaceOn(page: Page): Promise<void> {
    const enabled = await page.evaluate(async () => {
        const modulePath = '/src/config/featureFlags.ts';
        const { featureFlags } = await import(/* @vite-ignore */ modulePath);
        featureFlags.override('enable_marketplace', true);
        return featureFlags.isEnabled('enable_marketplace') as boolean;
    });
    expect(enabled).toBe(true);
}

test.describe('Marketplace Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test.describe('as shipped (flag off)', () => {
        test('a direct /marketplace link shows the in-development page, not the storefront', async ({ authedPage: page }) => {
            const errors = trackPageErrors(page);

            await page.goto('/marketplace');

            await expect(page.getByRole('heading', { name: 'Marketplace', level: 2 })).toBeVisible();
            await expect(page.getByText('In Development', { exact: true })).toBeVisible();
            await expect(page.getByRole('heading', { name: 'Storefront' })).toHaveCount(0);
            await expect(page.getByRole('button', { name: 'Add Product' })).toHaveCount(0);
            expect(errors.fatal()).toEqual([]);
        });

        test('Back to Dashboard leaves the in-development page', async ({ authedPage: page }) => {
            await page.goto('/marketplace');

            await page.getByRole('button', { name: 'Back to Dashboard' }).click();

            await expect(page).toHaveURL(/localhost:\d+\/$/);
            await expect(page.getByText('In Development', { exact: true })).toHaveCount(0);
        });

        test('the command menu does not offer Marketplace', async ({ authedPage: page }) => {
            await openCommandMenu(page);
            const menu = page.getByRole('dialog', { name: 'Global Command Menu' });

            // Files is listed, so the menu has loaded its modules; Marketplace is left out.
            await expect(menu.getByRole('option', { name: 'Files', exact: true })).toBeVisible();
            await expect(menu.getByRole('option', { name: 'Marketplace', exact: true })).toHaveCount(0);
        });
    });

    test.describe('with the flag on', () => {
        test('the command menu opens the storefront with its empty state', async ({ authedPage: page }) => {
            const errors = trackPageErrors(page);
            await switchMarketplaceOn(page);

            await openFromCommandMenu(page, 'Marketplace');

            await expect(page).toHaveURL(/\/marketplace$/);
            await expect(page.getByRole('heading', { name: 'Storefront', level: 2 })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Open cart' })).toBeVisible();
            // The mock artist has listed nothing, and owns the store.
            await expect(page.getByText('No products available yet.')).toBeVisible();
            await expect(page.getByText('Start selling by adding your first product.')).toBeVisible();
            expect(errors.fatal()).toEqual([]);
        });

        test('Add Product opens the List New Product dialog', async ({ authedPage: page }) => {
            await switchMarketplaceOn(page);
            await openFromCommandMenu(page, 'Marketplace');

            await page.getByRole('button', { name: 'Add Product' }).click();

            const dialog = page.getByRole('dialog', { name: 'List New Product' });
            await expect(dialog).toBeVisible();
            await dialog.getByRole('button', { name: 'Close modal' }).click();
            await expect(dialog).toBeHidden();
        });

        test('the cart opens empty', async ({ authedPage: page }) => {
            await switchMarketplaceOn(page);
            await openFromCommandMenu(page, 'Marketplace');

            await page.getByRole('button', { name: 'Open cart' }).click();

            await expect(page.getByRole('heading', { name: 'Cart (0)' })).toBeVisible();
            await expect(page.getByText('Your cart is empty.')).toBeVisible();
        });
    });
});
