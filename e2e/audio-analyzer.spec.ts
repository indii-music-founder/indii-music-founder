import { test, expect } from './fixtures/auth';
import { openCommandMenu, trackPageErrors } from './fixtures/navigation';

/**
 * Audio check E2E tests (structural: mock sign-in and mock backend).
 *
 * The standalone Audio Analyzer module was removed (ISSUE-1441). Its work now
 * lives in Distribution's "Pre-Flight Audio & QC" tab. An artist reaches it
 * from the ⌘K menu, and the old /audio-analyzer link lands on the same tab.
 * There is no sidebar link, so these tests never look for one.
 */

const QC_ACTION = 'Audio Pre-Flight QC (Acoustics & Loudness)';

test.describe('Audio pre-flight check', () => {
    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('opens from the command menu on the Distribution audio check tab', async ({ authedPage: page }) => {
        const search = await openCommandMenu(page);
        await search.fill('Audio Pre-Flight');
        await page.getByRole('option', { name: QC_ACTION, exact: true }).click();
        await expect(search).toBeHidden();

        await expect(page).toHaveURL(/\/distribution\?tab=qc$/);
        await expect(page.getByTestId('distro-tab-brain')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('heading', { name: 'Pre-Flight Audio & Acoustic QC', exact: true })).toBeVisible();
    });

    test('the old Audio Analyzer link lands on the same tab without uncaught errors', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);

        await page.goto('/audio-analyzer');

        await expect(page).toHaveURL(/[?&]tab=qc$/);
        await expect(page.getByTestId('distro-tab-brain')).toHaveAttribute('aria-selected', 'true');
        await expect(page.getByRole('heading', { name: 'Pre-Flight Audio & Acoustic QC', exact: true })).toBeVisible();
        expect(errors.fatal()).toEqual([]);
    });

    test('the audio check offers a master upload, both analysis modes and a run button', async ({ authedPage: page }) => {
        await page.goto('/audio-analyzer');

        await expect(page.getByRole('heading', { name: 'Ingestion & Master Audio Fingerprint', exact: true })).toBeVisible();
        await expect(page.getByTestId('qc-audio-dropzone')).toBeVisible();
        // The master picker takes lossless files only.
        await expect(page.getByTestId('import-track-input')).toHaveAttribute('accept', '.wav,.flac');
        await expect(page.getByText('Load Audio Master', { exact: true })).toBeVisible();
        await expect(page.getByTestId('connected-audio-analysis-mode')).toBeVisible();
        await expect(page.getByTestId('local-only-audio-analysis-mode')).toBeVisible();
        await expect(page.getByTestId('qc-run-audio-analysis')).toBeVisible();

        // The second sub-tab swaps the audio intake for the release metadata and Content ID check.
        await page.getByTestId('qc-subtab-metadata').click();
        await expect(page.getByTestId('qc-audio-dropzone')).toHaveCount(0);
        await expect(page.getByTestId('qc-input-title')).toBeVisible();
        await expect(page.getByTestId('qc-input-artist')).toBeVisible();
        await expect(page.getByTestId('qc-run-analysis')).toBeVisible();
    });
});
