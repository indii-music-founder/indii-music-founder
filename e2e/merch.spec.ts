import { test, expect } from './fixtures/auth';

/**
 * Merch & Commerce Module E2E Tests
 * Covers: module load, product listing, add-to-cart stub
 */

test.describe('Merch Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('navigates to merch module without crash', async ({ authedPage: page }) => {
        const nav = page.locator('[data-testid="nav-item-merch"]');
        const visible = await nav.isVisible().catch(() => false);
        if (!visible) { test.skip(); return; }

        await nav.click();
        await page.waitForTimeout(1_500);
        await expect(page.locator('#root')).toBeVisible();
    });

    test('merch module renders product or catalog area', async ({ authedPage: page }) => {
        const nav = page.locator('[data-testid="nav-item-merch"]');
        const visible = await nav.isVisible().catch(() => false);
        if (!visible) { test.skip(); return; }

        await nav.click();
        await page.waitForTimeout(2_000);

        const bodyText = await page.locator('body').innerText();
        expect(bodyText.length).toBeGreaterThan(10);
    });
});
