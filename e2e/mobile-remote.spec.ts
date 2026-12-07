import { test, expect } from './fixtures/auth';

/**
 * Mobile Remote E2E Tests
 *
 * Covers: mobile remote companion interface loading, rendering,
 * and state stability checks.
 *
 * Run: npx playwright test e2e/mobile-remote.spec.ts
 */

// With no Studio online, the remote stays in "pairing" until its own 10 s fallback
// (MobileRemote.tsx) and only then shows the "No Studio is online" banner.
// Waits for that panel must outlast the fallback, measured from page load.
const AFTER_PAIRING_FALLBACK = 25_000;

test.describe('Mobile Remote Companion Device', () => {
    test.use({ viewport: { width: 375, height: 812 } }); // iPhone SE viewport

    test('mobile remote loads and renders controller branding', async ({ authedPage: page }) => {
        console.log('[REMOTE TEST] Navigating to /mobile-remote...');
        await page.goto('/mobile-remote', { waitUntil: 'domcontentloaded' });

        // Verify root is present
        await page.waitForSelector('#root', { state: 'visible', timeout: 15_000 });

        // Verify that the controller header is visible
        const header = page.locator('h1:has-text("indii")').first(); // bypass-strict: heading text rendered across responsive layout breakpoints
        await expect(header).toBeVisible({ timeout: 10_000 });

        // The build identifier lives in Settings (header gear) once the remote is signed in.
        await page.getByRole('button', { name: 'Settings' }).click();
        const buildLabel = page.getByTestId('controller-build');
        await expect(buildLabel).toBeVisible({ timeout: AFTER_PAIRING_FALLBACK });
        await expect(buildLabel).toContainText(/Remote build/i);
    });

    test('mobile remote explains the disconnected state when no Studio is online', async ({ authedPage: page }) => {
        await page.goto('/mobile-remote', { waitUntil: 'domcontentloaded' });
        await page.waitForSelector('#root', { state: 'visible', timeout: 15_000 });

        // The remote no longer offers a "Show Pairing Code" button (the desktop issues the
        // pairing). A controller with no Studio online states that plainly instead.
        // It is a banner, not a wall: the four sections stay usable while Studio is away.
        await expect(page.getByRole('heading', { name: 'No Studio is online' })).toBeVisible({ timeout: AFTER_PAIRING_FALLBACK });
        await expect(page.getByText(/Open indii on your computer/i)).toBeVisible();
        await expect(page.getByRole('button', { name: 'Reconnect' })).toBeVisible();
        const sections = page.getByRole('navigation', { name: 'Remote sections' });
        for (const name of ['Capture', 'Studio', 'Vault', 'Road']) {
            await expect(sections.getByRole('button', { name })).toBeEnabled();
        }
    });
});
