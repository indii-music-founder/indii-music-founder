import { test, expect } from './fixtures/auth';
import { openMarketingTab, trackPageErrors } from './fixtures/navigation';

/**
 * Campaign Module E2E Tests
 * Covers: reaching the campaign dashboard, its empty state and the ways to start a campaign.
 *
 * "Campaign Manager" showed the same dashboard as Marketing and lost its own
 * entry (ISSUE-1436). An artist reaches it as the Marketing Department's opening
 * tab; /campaign still works as a direct link. A missing dashboard fails the test.
 *
 * Run: npx playwright test e2e/campaign.spec.ts
 */

test.describe('Campaign Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens as the Marketing Department campaign workspace', async ({ authedPage: page }) => {
        const pane = await openMarketingTab(page, 'departments');

        await expect(pane.getByRole('heading', { name: 'Campaign Dashboard', exact: true })).toBeVisible();
    });

    test('a direct /campaign link renders the dashboard without uncaught errors', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        await page.goto('/campaign');

        await expect(page.getByRole('heading', { name: 'Campaign Dashboard', exact: true })).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('shows the empty campaign list and the ways to start one', async ({ authedPage: page }) => {
        const pane = await openMarketingTab(page, 'departments');

        await expect(pane.getByRole('heading', { name: 'No active campaigns', exact: true })).toBeVisible();
        await expect(pane.getByText('Create your first campaign to start reaching fans and tracking performance.')).toBeVisible();
        await expect(pane.getByRole('button', { name: 'Create Campaign', exact: true })).toBeVisible();
        await expect(pane.getByRole('button', { name: /^Build a campaign\s+Create a complete campaign from a brief$/ })).toBeVisible();
    });
});
