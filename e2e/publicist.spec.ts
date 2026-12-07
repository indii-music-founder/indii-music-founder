import { test, expect } from './fixtures/auth';
import { openMarketingTab, trackPageErrors } from './fixtures/navigation';

/**
 * Publicist Module E2E Tests
 * Covers: reaching the Publicist, its campaign list, status filters and the way to start a campaign.
 *
 * Publicist is the "Publicist" tab of the Marketing Department (ISSUE-1442),
 * not a sidebar destination; /publicist still works as a direct link.
 * A missing tab or list fails the test.
 */

test.describe('Publicist Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens as the Publicist tab of the Marketing Department', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        const pane = await openMarketingTab(page, 'publicist');

        await expect(page).toHaveURL(/\/marketing\?tab=publicist$/);
        await expect(pane.getByRole('heading', { name: 'Campaigns', exact: true })).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('shows the press campaign list with its filters and empty state', async ({ authedPage: page }) => {
        const pane = await openMarketingTab(page, 'publicist');

        const statusFilter = pane.getByRole('combobox');
        await expect(statusFilter).toHaveValue('all');
        await expect(statusFilter.getByRole('option')).toHaveText(['All Status', 'Live', 'Scheduled', 'Draft']);
        await statusFilter.selectOption('Draft');
        await expect(statusFilter).toHaveValue('Draft');
        await expect(pane.getByRole('heading', { name: 'No Campaigns Yet', exact: true })).toBeVisible();
        await expect(pane.getByRole('button', { name: 'New Campaign', exact: true })).toBeVisible();
        await expect(pane.getByRole('button', { name: 'Create New Campaign', exact: true })).toBeVisible();
    });

    test('a direct /publicist link still lands on the Publicist', async ({ authedPage: page }) => {
        await page.goto('/publicist');

        await expect(page.getByRole('heading', { name: 'No Campaigns Yet', exact: true })).toBeVisible();
    });
});
