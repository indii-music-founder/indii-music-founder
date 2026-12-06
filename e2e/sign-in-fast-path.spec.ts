import { expect, test } from '@playwright/test';

/**
 * A signed-out visitor sees the sign-in form before any of the Studio's code is
 * downloaded (core/startup/bootSignIn). Firebase is not mocked here: this is the
 * path a real signed-out visitor takes. Structural only: the harness has no Auth
 * backend, so it checks the form and its own validation, not a real sign-in.
 */
test.describe('Sign-in form drawn alone', () => {
    test.beforeEach(async ({ page }) => {
        await page.addInitScript(() => {
            const w = window as Window & { FIREBASE_E2E_MOCK?: boolean; __requestedAtForm?: string[] };
            w.FIREBASE_E2E_MOCK = false;
            // Record what had been requested at the moment the form first appeared: the
            // Studio preload that starts right after must not count.
            const observer = new MutationObserver(() => {
                if (!document.querySelector('input[type=email]')) return;
                observer.disconnect();
                w.__requestedAtForm = performance.getEntriesByType('resource').map((entry) => new URL(entry.name).pathname);
            });
            observer.observe(document, { childList: true, subtree: true });
        });
    });

    test('appears before the store, Firebase or the animation library is requested', async ({ page }) => {
        await page.goto('/login', { waitUntil: 'domcontentloaded' });
        await expect(page.locator('input[type=email]')).toBeVisible({ timeout: 30_000 });
        const beforeForm = await page.evaluate(() => (window as Window & { __requestedAtForm?: string[] }).__requestedAtForm ?? []);

        expect(beforeForm.some((path) => path.endsWith('/core/startup/bootSignIn.tsx'))).toBe(true);
        for (const heavy of ['/src/core/store/index.ts', '/src/services/firebase.ts', '/src/core/App.tsx', 'motion']) {
            expect(beforeForm.filter((path) => path.includes(heavy)), heavy).toEqual([]);
        }
    });

    test('validates the sign-up form and switches views without the Studio', async ({ page }) => {
        await page.goto('/signup', { waitUntil: 'domcontentloaded' });
        await expect(page.getByLabel('confirm password')).toBeVisible({ timeout: 30_000 });

        await page.locator('input[type=email]').fill('new.artist@example.com');
        await page.getByLabel('password', { exact: true }).fill('secret-pass');
        await page.getByLabel('confirm password').fill('different-pass');
        await page.getByLabel('date of birth').fill('01/02/1990');
        await page.locator('input[type=checkbox]').check();
        await page.locator('form button[type=submit]').click();
        await expect(page.getByTestId('auth-error')).toHaveText('Passwords do not match.');

        // Forgot Password is offered from the sign-in view. In the sign-up view the only
        // "Sign In" button is the view switch (the submit button says Create Account).
        await page.getByRole('button', { name: 'Sign In', exact: true }).click();
        await expect(page.getByLabel('confirm password')).toBeHidden();
        await page.getByRole('button', { name: 'Forgot Password?' }).click();
        await expect(page.getByRole('heading', { name: 'Reset Your Password' })).toBeVisible();
    });
});
