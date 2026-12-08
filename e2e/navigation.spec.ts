import { test, expect } from './fixtures/auth';
import { trackPageErrors } from './fixtures/navigation';

/**
 * Navigation E2E Tests
 *
 * Covers: sidebar rendering, module routing, lazy-load states,
 * sidebar toggle collapse/expand, the way back to the dashboard, and the
 * CommandBar. Who may open Observability is checked in observability.spec.ts.
 *
 * Run: npx playwright test e2e/navigation.spec.ts
 */

test.describe('Sidebar Navigation', () => {
    test.beforeEach(async ({ authedPage: page }) => {
        // authedPage already handles navigation and guest login
        await page.waitForLoadState('domcontentloaded');
    });

    test('app shell renders with sidebar and main content area', async ({ authedPage: page, isMobile }) => {
        test.skip(isMobile, 'Desktop layout only: a phone-sized project has no sidebar or command bar button.');

        // App container is present (wait for it to handle loading state)
        const appContainer = page.locator('[data-testid="app-container"]').first(); // bypass-strict: candidate element present across multiple viewport containers
        await expect(appContainer).toBeVisible({ timeout: 30_000 });

        // Either a sidebar nav or the mobile nav toggle is present
        const nav = page.locator('nav[aria-label="Main navigation"], [data-testid="sidebar-toggle"]').first(); // bypass-strict: navigation element rendered across desktop and mobile layouts
        await expect(nav).toBeVisible();

        // Check for core elements rather than text that toggles
        await expect(appContainer).toBeVisible();
    });

    test('sidebar toggle collapses and expands the sidebar', async ({ authedPage: page }) => {
        const toggle = page.getByTestId('sidebar-toggle');
        const finance = page.getByTestId('nav-item-finance');

        // Open: the toggle offers to collapse, and links carry their written label.
        await expect(toggle).toHaveAttribute('aria-label', 'Collapse Sidebar');
        await expect(finance).toContainText('Finance Department');
        await expect(page.getByTestId('return-hq-btn')).toBeVisible();

        // Collapsed: an icon rail. The link stays, named for screen readers, and the header link is gone.
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-label', 'Expand Sidebar');
        await expect(finance).toBeVisible();
        await expect(finance).toHaveAttribute('aria-label', 'Finance Department');
        await expect(finance).not.toContainText('Finance Department');
        await expect(page.getByTestId('return-hq-btn')).toHaveCount(0);

        // Expanded again: back to the first state.
        await toggle.click();
        await expect(toggle).toHaveAttribute('aria-label', 'Collapse Sidebar');
        await expect(finance).toContainText('Finance Department');
        await expect(page.getByTestId('return-hq-btn')).toBeVisible();
    });

    test('Return to HQ brings the artist back to the dashboard', async ({ authedPage: page }) => {
        // The sidebar has no dashboard item; "Return to HQ" in its header is the way home.
        await page.getByTestId('nav-item-finance').click();
        await expect(page).toHaveURL(/\/finance$/);
        await expect(page.getByRole('heading', { name: 'My Dashboard', exact: true })).toHaveCount(0);

        await page.getByTestId('return-hq-btn').click();

        await expect(page).toHaveURL(/localhost:\d+\/$|^https?:\/\/[^/]+\/$/);
        await expect(page.getByRole('heading', { name: 'My Dashboard', exact: true })).toBeVisible();
        await expect(page.getByTestId('nav-item-finance')).not.toHaveAttribute('aria-current', 'page');
    });

    test('navigating between modules draws each module, never a blank screen', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);
        // `heading` is the module's own page title inside the content area, not the shell's hidden one.
        const modules = [
            { id: 'finance', heading: 'Finance' },
            { id: 'distribution', heading: 'Distribution' },
            { id: 'creative', heading: 'Studio' },
            { id: 'publishing', heading: 'Publishing' },
        ];

        for (const { id, heading } of modules) {
            const navItem = page.getByTestId(`nav-item-${id}`);
            await navItem.click();

            await expect(page).toHaveURL(new RegExp(`/${id}$`));
            await expect(navItem).toHaveAttribute('aria-current', 'page');
            await expect(
                page.locator('[data-module-scroller]').getByRole('heading', { level: 1, name: heading, exact: true }),
            ).toBeVisible({ timeout: 15_000 });
        }

        expect(errors.fatal()).toEqual([]);
    });

    test('a direct module link lazy-loads that module', async ({ authedPage: page }) => {
        await page.goto('/finance', { waitUntil: 'domcontentloaded' });

        await expect(page).toHaveURL(/\/finance$/);
        await expect(page.getByTestId('nav-item-finance')).toHaveAttribute('aria-current', 'page');
        await expect(
            page.locator('[data-module-scroller]').getByRole('heading', { level: 1, name: 'Finance', exact: true }),
        ).toBeVisible({ timeout: 15_000 });
    });
});

test.describe('CommandBar', () => {
    test.beforeEach(async ({ authedPage: page }) => {
        // authedPage fixture handles Guest Login and navigation to '/'
        await page.waitForLoadState('domcontentloaded');
    });

    test('prompt input is visible and accepts text', async ({ authedPage: page, isMobile }) => {
        test.skip(isMobile, 'Desktop layout only: a phone-sized project has no sidebar or command bar button.');

        // Open the UnifiedCommandMenu via the sidebar button (aria-label="Open Command Menu")
        // Note: Ctrl+K / Meta+K opens the keyboard SHORTCUTS modal, not the command bar.
        const commandBarTrigger = page.locator('button[aria-label="Open Command Menu"]').first(); // bypass-strict: action button may appear in multiple responsive viewports or action bars
        await commandBarTrigger.waitFor({ state: 'visible', timeout: 10_000 });
        await commandBarTrigger.click();

        // Wait for the command search input to appear (placeholder: "Search commands...")
        const input = page.locator('input[placeholder*="Search"], [data-testid="command-bar-input"]').first(); // bypass-strict: form input may coexist with background modal or duplicate field
        await input.waitFor({ state: 'visible', timeout: 10_000 });

        await input.fill('test');
        await expect(input).toHaveValue('test');
    });
});
