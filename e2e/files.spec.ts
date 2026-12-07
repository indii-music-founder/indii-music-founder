import { test, expect } from './fixtures/auth';
import { openFromCommandMenu, trackPageErrors } from './fixtures/navigation';

/**
 * Files Module E2E Tests
 * Covers: reaching the module, the file browser, the filter list, Trash Vault and Guided Import.
 *
 * Files has no sidebar entry. An artist opens it from the ⌘K menu ("Files") or a
 * direct /files link, so the tests do the same. A missing module fails the test.
 *
 * Run: npx playwright test e2e/files.spec.ts
 */

test.describe('Files Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens from the command menu', async ({ authedPage: page }) => {
        await openFromCommandMenu(page, 'Files');

        await expect(page).toHaveURL(/\/files$/);
        await expect(page.getByRole('heading', { name: 'ASSETS', exact: true })).toBeVisible();
        await expect(page.getByText('Project Vault', { exact: true })).toBeVisible();
    });

    test('a direct /files link renders the file browser without uncaught errors', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        await page.goto('/files');

        await expect(page.getByRole('heading', { name: 'ASSETS', exact: true })).toBeVisible();
        await expect(page.getByRole('searchbox', { name: 'Search project files' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Grid view' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'List view' })).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('shows the file list area for the current project', async ({ authedPage: page }) => {
        await openFromCommandMenu(page, 'Files');

        // The mock project holds no files, so the browser shows its empty state and the way out of it.
        await expect(page.getByRole('heading', { name: 'No project files yet' })).toBeVisible();
        await expect(page.getByText('Media saved to this project appears here.')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Open Creative Studio' })).toBeVisible();
    });

    test('the filter list changes what the browser shows', async ({ authedPage: page }) => {
        await openFromCommandMenu(page, 'Files');
        await expect(page.getByRole('heading', { name: 'No project files yet' })).toBeVisible();

        // A media-type filter with nothing to show offers to clear itself.
        await page.getByRole('button', { name: /^Images/ }).click();
        await expect(page.getByRole('heading', { name: 'No matching files' })).toBeVisible();
        await page.getByRole('button', { name: 'Clear search and filters' }).click();
        await expect(page.getByRole('heading', { name: 'No project files yet' })).toBeVisible();

        // Trash Vault swaps the search box and adds the provenance filter.
        await page.getByRole('button', { name: /^Trash Vault/ }).click();
        await expect(page.getByRole('heading', { name: 'Trash Vault is empty' })).toBeVisible();
        await expect(page.getByRole('searchbox', { name: 'Search trash' })).toBeVisible();
        await expect(page.getByRole('combobox', { name: 'Trash provenance' })).toBeVisible();

        await page.getByRole('button', { name: 'All Files' }).click();
        await expect(page.getByRole('heading', { name: 'No project files yet' })).toBeVisible();
        await expect(page.getByRole('searchbox', { name: 'Search project files' })).toBeVisible();
    });

    test('Guided Import offers the upload drop zone', async ({ authedPage: page }) => {
        await openFromCommandMenu(page, 'Files');

        // Uploads go through Guided Import; the old "Upload Asset" button no longer exists.
        await page.getByRole('button', { name: 'Guided Import' }).click();

        await expect(page.getByText('Drag & drop files here, or click to choose')).toBeVisible();
        await expect(page.getByText('Nothing imported yet.', { exact: false })).toBeVisible();
    });
});
