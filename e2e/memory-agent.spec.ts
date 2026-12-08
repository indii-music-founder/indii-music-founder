import { test, expect } from './fixtures/auth';
import { trackPageErrors } from './fixtures/navigation';

/**
 * Memory Agent Module E2E Tests
 * Covers: reaching the Memory Agent, its status and counters, the query and ingest panels.
 *
 * Memory is no longer a sidebar destination: it is the "Memory" tab of the
 * Knowledge Base (ISSUE-1442). The tab and the /memory link exist only while the
 * dev-modules flag is on, which it is on the dev server these specs run against;
 * a production build hides both. A missing tab fails the test.
 */

test.describe('Memory Agent Module', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens as the Memory tab of the Knowledge Base', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        await page.getByTestId('nav-item-knowledge').click();
        const memoryTab = page.getByTestId('knowledge-tab-memory');
        await memoryTab.click();

        await expect(memoryTab).toHaveAttribute('aria-selected', 'true');
        await expect(page).toHaveURL(/\/knowledge\?tab=memory$/);
        const dashboard = page.getByTestId('knowledge-memory-pane').getByTestId('memory-dashboard');
        await expect(dashboard).toBeVisible();
        await expect(dashboard.getByRole('heading', { name: 'Memory Agent', exact: true })).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('shows engine status, counters and the query and ingest panels', async ({ authedPage: page }) => {
        await page.getByTestId('nav-item-knowledge').click();
        await page.getByTestId('knowledge-tab-memory').click();
        const dashboard = page.getByTestId('memory-dashboard');

        await expect(dashboard.getByText(/^(Running|Stopped)$/)).toBeVisible();
        await expect(dashboard.getByText('Memories', { exact: true })).toBeVisible();
        await expect(dashboard.getByText('Insights', { exact: true })).toBeVisible();
        await expect(dashboard.getByText('Unconsolidated', { exact: true })).toBeVisible();
        // The feed is the opening panel; a fresh account has stored nothing.
        await expect(dashboard.getByText('No memories yet')).toBeVisible();

        await dashboard.getByRole('button', { name: /Query$/ }).click();
        const question = dashboard.getByPlaceholder('Ask a question about your memories...');
        await question.fill('What did I decide about the tour?');
        await expect(question).toHaveValue('What did I decide about the tour?');

        await dashboard.getByRole('button', { name: /Ingest$/ }).click();
        const note = dashboard.getByPlaceholder('Paste text, notes, articles, or anything you want to remember...');
        await note.fill('The spring tour starts in Detroit.');
        await expect(note).toHaveValue('The spring tour starts in Detroit.');
    });

    test('a direct /memory link still lands on the Memory Agent', async ({ authedPage: page }) => {
        await page.goto('/memory');

        const dashboard = page.getByTestId('memory-dashboard');
        await expect(dashboard).toBeVisible();
        await expect(dashboard.getByRole('heading', { name: 'Memory Agent', exact: true })).toBeVisible();
    });
});
