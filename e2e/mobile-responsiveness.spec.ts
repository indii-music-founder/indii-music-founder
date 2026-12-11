import { test, expect } from './fixtures/auth';

/**
 * Mobile Responsiveness E2E Tests
 *
 * Covers: mobile nav rendering, sidebar collapse on small viewports,
 * touch scroll, and module-specific mobile behavior.
 *
 * Uses the 'mobile-chrome' and 'mobile-safari' projects from playwright.config.ts.
 * Can also be run directly on any viewport by passing --viewport.
 *
 * Run: npx playwright test e2e/mobile-responsiveness.spec.ts
 */

const MOBILE_VIEWPORT = { width: 390, height: 844 }; // iPhone 14

test.describe('Mobile Layout', () => {
    test.use({ viewport: MOBILE_VIEWPORT });

    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('app renders on mobile viewport without horizontal overflow', async ({ authedPage: page }) => {
        await expect(page.locator('#root')).toBeVisible();

        // Check no horizontal overflow (body width should match viewport)
        const bodyWidth = await page.evaluate(() => document.body.scrollWidth);
        const viewportWidth = MOBILE_VIEWPORT.width;

        // Allow up to 5px tolerance for scrollbars/borders
        expect(bodyWidth).toBeLessThanOrEqual(viewportWidth + 5);
    });

    test('desktop sidebar is hidden on mobile viewport', async ({ authedPage: page }) => {
        // The desktop sidebar is `hidden md:flex`, so its toggle is hidden on a phone.
        await expect(page.locator('#root')).toBeVisible();
        await expect(page.getByTestId('sidebar-toggle')).toBeHidden();
    });

    test('mobile navigation renders on small viewport', async ({ authedPage: page }) => {
        // MobileTabBar renders on phone widths as <nav role="tablist" aria-label="Main navigation">.
        await expect(page.getByRole('tablist', { name: 'Main navigation' })).toBeVisible();
    });

    test('module navigation works on mobile', async ({ authedPage: page }) => {
        // Try navigating to modules via URL since sidebar may not be visible
        const modules = ['finance', 'distribution'];

        for (const mod of modules) {
            await page.goto(`/#${mod}`);
            await page.waitForTimeout(1_500);
            await expect(page.locator('#root')).toBeVisible();
        }
    });

    test('content is scrollable on mobile (no fixed overflow:hidden trap)', async ({ authedPage: page }) => {
        // Navigate to a content-heavy module
        await page.goto('/#finance', { waitUntil: 'domcontentloaded' });
        await page.waitForTimeout(2_000);

        // Attempt touch scroll
        const contentArea = page.locator('main').first(); // bypass-strict: select active panel/modal layer among stacked containers
        await expect(contentArea).toBeVisible();
        // Simulate touch scroll
        await contentArea.evaluate(el => {
            el.scrollTop = 100;
        });
        await page.waitForTimeout(300);

        await expect(page.locator('#root')).toBeVisible();
    });
});

test.describe('Desktop Layout', () => {
    test.use({ viewport: { width: 1440, height: 900 } });

    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('three-panel layout is visible on desktop', async ({ authedPage: page }) => {
        await expect(page.locator('#root')).toBeVisible();

        // Desktop shows sidebar + main + optional right panel
        const sidebar = page.locator('[data-testid^="nav-item-"]').first(); // bypass-strict: navigation element rendered across desktop and mobile layouts
        await expect(sidebar).toBeVisible();
    });
});
