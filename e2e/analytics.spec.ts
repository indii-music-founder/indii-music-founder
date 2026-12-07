import { test, expect } from './fixtures/auth';
import { openMarketingTab, trackPageErrors } from './fixtures/navigation';

/**
 * Analytics Module E2E Tests
 * Covers: reaching Growth Insights, its platform connections and its empty state.
 *
 * Analytics is the "Analytics" tab of the Marketing Department (ISSUE-1442),
 * not a sidebar destination; /analytics still works as a direct link.
 * A missing tab or dashboard fails the test.
 *
 * Run: npx playwright test e2e/analytics.spec.ts
 */

test.describe('Analytics Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens as the Analytics tab of the Marketing Department', async ({ authedPage: page }) => {
        const pane = await openMarketingTab(page, 'analytics');

        await expect(page).toHaveURL(/\/marketing\?tab=analytics$/);
        await expect(pane.getByRole('heading', { name: 'Growth Insights', exact: true })).toBeVisible();
    });

    test('a direct /analytics link renders Growth Insights without uncaught errors', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        await page.goto('/analytics');

        await expect(page.getByRole('heading', { name: 'Growth Insights', exact: true })).toBeVisible();
        await expect(page.getByText('Engagement heuristics · Pattern detection · Provider-data limitations')).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('asks an artist with no linked accounts to connect platforms before showing metrics', async ({ authedPage: page }) => {
        const pane = await openMarketingTab(page, 'analytics');

        // The mock artist has linked nothing, so there are no metrics to chart yet.
        await expect(pane.getByText('Link your streaming and social accounts', { exact: false })).toBeVisible();
        await expect(pane.getByRole('button', { name: 'Setup Guide' })).toBeVisible();
    });

    test('lists each platform with its connection state', async ({ authedPage: page }) => {
        const pane = await openMarketingTab(page, 'analytics');

        for (const platform of ['Spotify', 'YouTube', 'TikTok', 'Instagram']) {
            await expect(pane.getByRole('button', { name: `Connect ${platform}`, exact: true })).toBeVisible();
        }
        await expect(pane.getByText('Top 50 tracks by popularity')).toBeVisible();
        await expect(pane.getByText('Daily view counts (30 days)')).toBeVisible();
    });
});
