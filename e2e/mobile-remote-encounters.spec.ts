import { test, expect } from './fixtures/auth';

/**
 * Mobile Remote Autonomous Encounters E2E Test
 *
 * Covers:
 * 1. The feed is reachable from the Capture tab on a phone viewport.
 * 2. The feed's card actions (share, scan) are present.
 */

test.describe('Mobile Remote Encounters & Contact Creation', () => {
    test.use({ viewport: { width: 375, height: 812 } }); // iPhone viewport

    test('the Capture tab shows the encounter feed', async ({ authedPage: page }) => {
        await page.goto('/mobile-remote', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#root', { state: 'visible', timeout: 15_000 });

        // The feed sits under the Capture tab, below the capture tools.
        const captureTab = page.getByRole('navigation', { name: 'Remote sections' }).getByRole('button', { name: 'Capture' });
        await expect(captureTab).toBeVisible({ timeout: 10_000 });
        await captureTab.click();
        await expect(captureTab).toHaveAttribute('aria-current', 'page');

        const feedHeader = page.getByRole('heading', { name: 'Your feed' });
        await expect(feedHeader).toBeVisible({ timeout: 10_000 });
        await expect(page.getByRole('button', { name: 'Share my card' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Scan a card' })).toBeVisible();
    });
});
