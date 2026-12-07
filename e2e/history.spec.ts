import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/auth';
import { openFromCommandMenu, trackPageErrors } from './fixtures/navigation';

/**
 * History Module E2E Tests
 * Covers: reaching the module, the unified activity feed, its filters and its search box.
 *
 * History has no sidebar entry. An artist opens it from the ⌘K menu
 * ("History & Vault") or a direct /history link, so the tests do the same.
 * A missing module fails the test.
 *
 * The shell gives every module a screen-reader-only <h1> with its name
 * ("History"), so the dashboard's own "HISTORY" heading is matched exactly.
 *
 * Run: npx playwright test e2e/history.spec.ts
 */

const SESSION_TITLE = 'Tour budget notes';

/** Gives the feed one conversation to list; a fresh mock account has no activity. */
async function startConversation(page: Page, title: string): Promise<void> {
    await page.waitForFunction(() => window.useStore !== undefined);
    await page.evaluate((sessionTitle) => {
        window.useStore.getState().createSession(sessionTitle);
    }, title);
}

test.describe('History Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens from the command menu', async ({ authedPage: page }) => {
        await openFromCommandMenu(page, 'History & Vault');

        await expect(page).toHaveURL(/\/history$/);
        await expect(page.getByRole('heading', { name: 'HISTORY', exact: true })).toBeVisible();
    });

    test('a direct /history link renders the feed without uncaught errors', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        await page.goto('/history');

        await expect(page.getByRole('heading', { name: 'HISTORY', exact: true })).toBeVisible();
        await expect(page.getByPlaceholder('Search history, agent sessions, or files...')).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('shows the unified activity feed and its filters', async ({ authedPage: page }) => {
        await openFromCommandMenu(page, 'History & Vault');

        await expect(page.getByText('Unified Activity Feed', { exact: true })).toBeVisible();
        await expect(page.getByRole('button', { name: 'All Activity' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Agent Sessions' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Asset Creation' })).toBeVisible();
        // A fresh account has nothing to list yet.
        await expect(page.getByText('No activity found')).toBeVisible();
    });

    test('the filters choose which activity is listed', async ({ authedPage: page }) => {
        await startConversation(page, SESSION_TITLE);
        await openFromCommandMenu(page, 'History & Vault');

        const entry = page.getByRole('heading', { name: SESSION_TITLE, level: 3 });
        await expect(entry).toBeVisible();

        // A conversation is not an asset, so the asset filter hides it.
        await page.getByRole('button', { name: 'Asset Creation' }).click();
        await expect(entry).toBeHidden();
        await expect(page.getByText('No activity found')).toBeVisible();

        await page.getByRole('button', { name: 'Agent Sessions' }).click();
        await expect(entry).toBeVisible();

        await page.getByRole('button', { name: 'All Activity' }).click();
        await expect(entry).toBeVisible();
    });

    test('the search box filters the feed by title', async ({ authedPage: page }) => {
        await startConversation(page, SESSION_TITLE);
        await openFromCommandMenu(page, 'History & Vault');

        const search = page.getByPlaceholder('Search history, agent sessions, or files...');
        const entry = page.getByRole('heading', { name: SESSION_TITLE, level: 3 });
        await expect(entry).toBeVisible();

        await search.fill('no such activity');
        await expect(search).toHaveValue('no such activity');
        await expect(entry).toBeHidden();
        await expect(page.getByText('No activity found')).toBeVisible();

        await search.fill('tour budget');
        await expect(entry).toBeVisible();
    });
});
