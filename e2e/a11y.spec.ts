import { expect, type Page } from '@playwright/test';
import { test } from './fixtures/auth';
import AxeBuilder from '@axe-core/playwright';

/**
 * STRUCTURAL ONLY: these checks use the mock-auth fixture and are not customer
 * journey or production evidence.
 *
 * Accessibility (a11y) Smoke Tests — WCAG 2.1 AA
 *
 * Uses axe-core under the hood to scan for:
 *   - Color contrast violations (WCAG SC 1.4.3 / 1.4.6)
 *   - Missing ARIA labels and roles
 *   - Form input labels
 *   - Heading hierarchy
 *   - Focus management
 *
 * Run: npx playwright test e2e/a11y.spec.ts
 */

/**
 * ISSUE-1842: Dashboard widget cards fade in from opacity 0 (`CustomDashboard.tsx`).
 * A card that mounts late can still be part-transparent when axe runs, and axe
 * then measures its text against the blend (2.58:1 instead of about 8:1). Wait
 * until no finite animation is running and no element's opacity is still
 * changing, then scan. Endless animations (pulse, spinners) are ignored.
 */
async function waitForEntranceAnimations(page: Page): Promise<void> {
    await page.waitForFunction(
        () => {
            const running = document.getAnimations().filter(animation => {
                if (animation.playState !== 'running') return false;
                const end = animation.effect?.getComputedTiming().endTime;
                return typeof end === 'number' && Number.isFinite(end);
            });
            if (running.length > 0) return false;

            // motion/react can drive opacity from script, which getAnimations() does not list.
            // Only elements holding text count: that is what axe measures. Decorative layers
            // without text, such as the Dashboard's background blobs whose opacity loops
            // forever, would otherwise never settle.
            const w = window as unknown as { __a11yOpacity?: string };
            const snapshot = Array.from(document.querySelectorAll<HTMLElement>('[style*="opacity"]'))
                .filter(element => (element.textContent ?? '').trim().length > 0)
                .map(element => getComputedStyle(element).opacity)
                .join(',');
            const settled = w.__a11yOpacity === snapshot;
            w.__a11yOpacity = snapshot;
            return settled;
        },
        undefined,
        { polling: 150, timeout: 10_000 },
    );
}

test.describe('Accessibility Compliance', () => {
    test.beforeEach(async ({ authedPage }) => {
        // Wait for the main app container to be present
        await authedPage.waitForSelector('[data-testid="app-root"], #root', {
            timeout: 15_000,
        });
        // Allow lazy-loaded modules time to settle
        await authedPage.waitForTimeout(2_000);
        await waitForEntranceAnimations(authedPage);
    });

    test('Dashboard should have no critical a11y violations', async ({ authedPage }) => {
        const results = await new AxeBuilder({ page: authedPage })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21aa'])
            .exclude('.recharts-wrapper') // Chart SVGs generate false positives
            .analyze();

        // Log violations for debugging
        if (results.violations.length > 0) {
            console.log(
                'A11y violations:',
                JSON.stringify(
                    results.violations.map(v => ({
                        id: v.id,
                        impact: v.impact,
                        description: v.description,
                        nodes: v.nodes.length,
                    })),
                    null,
                    2
                )
            );
        }

        // Critical and serious violations must be zero
        const criticalViolations = results.violations.filter(
            v => v.impact === 'critical' || v.impact === 'serious'
        );

        expect(criticalViolations).toHaveLength(0);
    });

    test('Color contrast should meet WCAG AA standards', async ({ authedPage }) => {
        const results = await new AxeBuilder({ page: authedPage })
            .withRules(['color-contrast'])
            .analyze();

        // Allow minor contrast issues (typically in decorative elements)
        // but flag anything beyond a tolerance threshold
        const contrastViolations = results.violations.filter(
            v => v.id === 'color-contrast'
        );

        if (contrastViolations.length > 0) {
            console.log(
                `⚠️  ${contrastViolations[0]?.nodes?.length || 0} elements have contrast issues`
            );
        }

        // Strict: zero contrast violations for critical/serious
        const seriousContrast = contrastViolations.filter(
            v => v.impact === 'critical' || v.impact === 'serious'
        );
        expect(seriousContrast).toHaveLength(0);
    });

    test('All interactive elements should be keyboard accessible', async ({ authedPage }) => {
        const results = await new AxeBuilder({ page: authedPage })
            .withRules([
                'button-name',
                'link-name',
                'input-button-name',
                'label',
                'tabindex',
            ])
            .analyze();

        const violations = results.violations.filter(
            v => v.impact === 'critical' || v.impact === 'serious'
        );

        expect(violations).toHaveLength(0);
    });

    test('Sidebar navigation should have no a11y violations', async ({ authedPage }) => {
        // The desktop sidebar is <nav aria-label="Main navigation"> (Sidebar.tsx). The old selector
        // ([data-testid="sidebar"], nav[role="navigation"]) matched nothing, so this scan never ran (ISSUE-1844).
        const sidebar = authedPage.getByRole('navigation', { name: 'Main navigation' });
        await expect(sidebar).toBeVisible();

        const results = await new AxeBuilder({ page: authedPage })
            .include('nav[aria-label="Main navigation"]')
            .withTags(['wcag2a', 'wcag2aa'])
            .analyze();

        const criticalViolations = results.violations.filter(
            v => v.impact === 'critical' || v.impact === 'serious'
        );

        expect(criticalViolations).toHaveLength(0);
    });

    test('Studio shell should have a single visible h1 (ISSUE-1189)', async ({ authedPage }) => {
        const h1s = authedPage.locator('h1');
        // Wait for the app to settle and ensure at least one h1 is mounted
        await h1s.first().waitFor({ state: 'attached', timeout: 5000 }).catch(() => {}); // bypass-strict: heading text rendered across responsive layout breakpoints
        
        // Assert there is exactly 1 h1 and it is visible
        await expect(h1s).toHaveCount(1);
        await expect(h1s).toBeVisible();
    });
});
