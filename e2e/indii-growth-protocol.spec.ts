import { test, expect } from './fixtures/auth';
import { openMarketingTab, trackPageErrors } from './fixtures/navigation';

/**
 * indii Growth Protocol E2E Tests
 * Covers: System loads without crashing after introducing the new protocol templates
 *
 * Run: npx playwright test e2e/indii-growth-protocol.spec.ts
 */

test.describe('indii Growth Protocol', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('application loads without fatal JS errors related to growth protocol', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        // The campaign workspace is the Marketing Department's opening tab; it has no sidebar entry of its own.
        const pane = await openMarketingTab(page, 'departments');

        await expect(pane.getByRole('heading', { name: 'Campaign Dashboard', exact: true })).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('Marketing module remains accessible for growth loop orchestration', async ({ authedPage: page }) => {
        await page.getByTestId('nav-item-marketing').click();

        await expect(page).toHaveURL(/\/marketing/);
        await expect(page.getByTestId('marketing-tab-departments')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('button', { name: 'New Campaign', exact: true })).toBeVisible();
    });
});
