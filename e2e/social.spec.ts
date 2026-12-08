import { test, expect } from './fixtures/auth';
import { openMarketingTab, trackPageErrors } from './fixtures/navigation';

/**
 * Social Media Module E2E Tests
 * Covers: reaching Social, the account connection card, the content calendar and the post composer.
 *
 * Social is the "Social" tab of the Marketing Department (ISSUE-1442), not a
 * sidebar destination; /social still works as a direct link.
 * A missing tab or dashboard fails the test.
 */

test.describe('Social Media Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens as the Social tab of the Marketing Department', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        const pane = await openMarketingTab(page, 'social');

        await expect(page).toHaveURL(/\/marketing\?tab=social$/);
        await expect(pane.getByRole('heading', { name: 'Social', exact: true })).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('shows the account connection, the content calendar and the composer', async ({ authedPage: page }) => {
        const pane = await openMarketingTab(page, 'social');

        await expect(pane.getByRole('button', { name: 'Add Account', exact: true })).toBeVisible();
        await expect(pane.getByRole('button', { name: 'Create Post', exact: true })).toBeVisible();
        // The mock artist has connected no Instagram account.
        await expect(pane.getByRole('heading', { name: 'Instagram Business Account', exact: true })).toBeVisible();
        await expect(pane.getByText('UNCONNECTED', { exact: true })).toBeVisible();
        await expect(pane.getByRole('heading', { name: 'Content Calendar', exact: true })).toBeVisible();
        await expect(pane.getByRole('heading', { name: "It's quiet in here", exact: true })).toBeVisible();
    });

    test('a direct /social link still lands on Social', async ({ authedPage: page }) => {
        await page.goto('/social');

        await expect(page.getByRole('heading', { name: 'Social', exact: true })).toBeVisible();
        await expect(page.getByRole('heading', { name: 'Content Calendar', exact: true })).toBeVisible();
    });
});
