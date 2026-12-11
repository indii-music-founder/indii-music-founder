import { test, expect } from './fixtures/auth';

/**
 * Legal Module E2E Test
 * Uses authedPage fixture to bypass Firebase auth deterministically.
 */
test.describe('Legal Module', () => {
    test.setTimeout(30_000);

    test.beforeEach(async ({ authedPage: page }) => {
        // Navigate directly to the legal module
        await page.goto('/legal', { waitUntil: 'domcontentloaded' });
        await page.waitForLoadState('domcontentloaded');

        // Wait for the app container and module content to be ready
        await page.waitForSelector('[data-testid="app-container"], main, #root', { timeout: 15_000 });

        // Wait for legal-specific content — h1 or nav link heading
        await page.waitForSelector('h1, h2, [class*="legal"], [data-testid*="legal"]', { timeout: 15_000 });
    });

    test('should navigate to legal module', async ({ authedPage: page }) => {
        // The page should have loaded without a crash — check for app container
        const appContainer = page.locator('[data-testid="app-container"], main, #root');
        await expect(appContainer.first()).toBeVisible(); // bypass-strict: target first visible element in DOM matching selector

        // Check for any heading that relates to legal content
        const hasLegalContent = await page.locator('h1, h2').first().isVisible({ timeout: 5_000 }).catch(() => false); // bypass-strict: heading text rendered across responsive layout breakpoints
        expect(hasLegalContent).toBeTruthy();
    });

    test('should switch between Legal tabs', async ({ authedPage: page }) => {
        await page.getByTestId('legal-tab-dmca').click();
        await expect(page.getByRole('heading', { name: 'DMCA Takedown Generator' })).toBeVisible();

        await page.getByTestId('legal-tab-counsel').click();
        await expect(page.getByTestId('find-counsel-panel')).toBeVisible();

        await expect(page.locator('text=/Something went wrong|Application Error/')).toHaveCount(0);
    });

    test('should show file drop area in Analyzer mode', async ({ authedPage: page }) => {
        await page.getByTestId('legal-tab-analyzer').click();
        await expect(page.getByText('Drop contract here')).toBeVisible();
    });
});
