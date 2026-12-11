import { test, expect } from './fixtures/auth';

/**
 * Privacy Settings Panel E2E Tests (Items 277, 306, 307)
 *
 * Verifies the PrivacySettingsPanel renders correctly and the
 * account deletion confirmation flow works as expected.
 *
 * Run: npx playwright test e2e/privacy-settings.spec.ts
 */

test.describe('Privacy Settings Panel', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    test.beforeEach(async ({ authedPage: page }) => {
        // Mock Firebase Functions calls so deletion/export don't hit real CF
        await page.route('**/cloudfunctions.net/**', async route => {
            await route.fulfill({
                status: 200,
                contentType: 'application/json',
                body: JSON.stringify({ result: { success: true, deletedDocs: 0, errors: [] } }),
            });
        });

        await page.goto('/', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#root', { timeout: 15_000 });
        await page.waitForTimeout(1_500);
    });

    // The panel sits at the bottom of Settings → Security (SecuritySection.tsx). Open it by URL so
    // every test reaches it; the old selector loop could miss and let each test pass unchecked (ISSUE-1844).
    async function navigateToPrivacySettings(page: import('@playwright/test').Page) {
        await page.goto('/settings?section=security', { waitUntil: 'domcontentloaded' });
        await expect(page.getByRole('heading', { name: 'Privacy & Data' })).toBeVisible({ timeout: 15_000 });
    }

    test('Privacy & Data section heading is present', async ({ authedPage: page }) => {
        await navigateToPrivacySettings(page);
        await expect(page.locator('#privacy-heading')).toHaveText(/Privacy & Data/);
    });

    test('Export My Data button is present and labelled', async ({ authedPage: page }) => {
        await navigateToPrivacySettings(page);

        const exportBtn = page.getByRole('button', { name: 'Export my data' });
        await expect(exportBtn).toBeVisible();
        await expect(exportBtn).toContainText('Download My Data');
    });

    test('Delete My Account button opens confirmation flow', async ({ authedPage: page }) => {
        await navigateToPrivacySettings(page);

        await page.getByRole('button', { name: 'Request account deletion' }).click();

        const confirmInput = page.locator('#confirm-delete');
        await expect(confirmInput).toBeVisible();

        // "Permanently Delete" stays disabled until the exact phrase is typed
        const submitBtn = page.getByRole('button', { name: 'Permanently delete account' });
        await expect(submitBtn).toBeDisabled();
        await confirmInput.fill('wrong text');
        await expect(submitBtn).toBeDisabled();
        await confirmInput.fill('DELETE MY ACCOUNT');
        await expect(submitBtn).toBeEnabled();

        // Cancel without deleting
        await page.getByRole('button', { name: 'Cancel' }).click();
        await expect(confirmInput).toBeHidden();
    });

    test('account deletion section has no a11y violations on confirm input', async ({ authedPage: page }) => {
        await navigateToPrivacySettings(page);

        await page.getByRole('button', { name: 'Request account deletion' }).click();
        const confirmInput = page.locator('#confirm-delete');
        await expect(confirmInput).toBeVisible();

        // The input is named by its <label for> and by aria-label
        await expect(page.locator('label[for="confirm-delete"]')).toBeVisible();
        await expect(confirmInput).toHaveAttribute('aria-label', /DELETE MY ACCOUNT/);

        await page.getByRole('button', { name: 'Cancel' }).click();
        await expect(confirmInput).toBeHidden();
    });
});
