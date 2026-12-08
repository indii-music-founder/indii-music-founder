import { test, expect } from './fixtures/auth';
import { openCommandMenu, trackPageErrors } from './fixtures/navigation';

/**
 * Observability access E2E tests (structural: mock sign-in and mock backend).
 *
 * The ops dashboard is for the platform owner only: it sits behind the
 * `god_mode` claim (AdminLockScreen). The sidebar footer button these tests
 * used to look for was removed (ISSUE-1269); the only entry is a ⌘K item shown
 * to the owner. The mock artist has no such claim, so what can be checked here
 * is the artist's side: no entry point, and a locked page on the direct link.
 * The owner's view needs the real claim and is not covered by this suite.
 */

test.describe('Observability access for an artist', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('the direct link shows the restricted page, not the dashboard', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        await page.goto('/observability');

        await expect(page.getByRole('heading', { name: 'Access Restricted', exact: true })).toBeVisible();
        await expect(page.getByText('This dashboard requires elevated platform access.', { exact: false })).toBeVisible();
        // Neither the owner's banner nor the access check may be left on screen.
        await expect(page.getByRole('heading', { name: 'Founder telemetry surface', exact: true })).toHaveCount(0);
        await expect(page.getByText('Verifying access…', { exact: true })).toHaveCount(0);
        expect(errors.fatal()).toEqual([]);
    });

    test('neither the command menu nor the sidebar offers the ops dashboard', async ({ authedPage: page }) => {
        await expect(page.getByTestId('observability-footer-btn')).toHaveCount(0);
        await expect(page.getByTestId('nav-item-observability')).toHaveCount(0);

        const search = await openCommandMenu(page);
        await search.fill('Ops Dashboard');
        await expect(page.getByRole('option', { name: 'Ops Dashboard (Internal)', exact: true })).toHaveCount(0);

        // The same search box does find an entry artists have, so an empty
        // result above is the gate and not a menu that failed to list anything.
        await search.fill('Settings');
        await expect(page.getByRole('option', { name: 'Settings & Preferences (⌘,)', exact: true })).toBeVisible();
    });
});
