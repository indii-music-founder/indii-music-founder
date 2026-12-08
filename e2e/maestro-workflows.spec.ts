import type { Page } from '@playwright/test';
import { test, expect } from './fixtures/auth';
import { aiStreamBody } from './fixtures/aiStream';
import { trackPageErrors } from './fixtures/navigation';

/**
 * Maestro Workflow E2E Tests (structural: mock sign-in and mock backend).
 *
 * Covers the path from the Home prompt to the agent chat: the request reaches
 * the conversation, the working state shows while the agent runs, a markdown
 * report is drawn as a report, and a failed generation call is shown as an
 * error that leaves the chat usable.
 *
 * The agent's answer comes from the backend `generateContentStream` function.
 * Each test answers that call itself, so no real model is called and the reply
 * under test is known. A browser-side Gemini mock would not be used at all.
 *
 * Run: npx playwright test e2e/maestro-workflows.spec.ts
 */

const GENERATION_CALL = '**/generateContentStream';

/** Answers every generation call with one final text, in the backend's stream format. */
async function agentAnswers(page: Page, text: string): Promise<void> {
    await page.route(GENERATION_CALL, async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'text/event-stream',
            body: aiStreamBody({ text, functionCalls: [] }),
        });
    });
}

/** Types a request into the Home prompt and sends it, as an artist does on the dashboard. */
async function askFromHome(page: Page, request: string): Promise<void> {
    // The Home prompt mounts a moment after the shell. Without it these tests check nothing, so its absence fails.
    const prompt = page.getByTestId('entry-overlay-prompt-input');
    await expect(prompt).toBeVisible({ timeout: 15_000 });
    await prompt.fill(request);
    await prompt.press('Enter');
    await expect(prompt).toHaveValue('');
}

test.describe('Maestro Batch Orchestration', () => {
    // Desktop width: the Home prompt answers in the right panel (a phone-width window goes to the Agent module).
    test.use({ viewport: { width: 1440, height: 900 } });

    // Each test starts on '/' with the Studio shell showing: the authedPage fixture opens it and waits.
    test('the Home prompt is ready for a request', async ({ authedPage: page }) => {
        const prompt = page.getByTestId('entry-overlay-prompt-input');
        await expect(prompt).toBeVisible({ timeout: 15_000 });
        await expect(prompt).toBeEditable();
        await expect(prompt).toHaveValue('');
        // Nothing has been asked yet, so there is no conversation on screen.
        await expect(page.getByTestId('user-message')).toHaveCount(0);
    });

    test('a campaign request from Home reaches the agent chat and gets an answer', async ({ authedPage: page }) => {
        await agentAnswers(page, 'I drafted a three-step campaign plan for the album.');

        await askFromHome(page, 'launch a marketing campaign for my new album');

        const chat = page.getByTestId('right-panel-message-scroll');
        await expect(chat.getByTestId('user-message')).toContainText('launch a marketing campaign for my new album');
        await expect(chat.getByTestId('agent-message')).toContainText('I drafted a three-step campaign plan for the album.');
    });

    test('the chat shows the agent working, then clears that state when the answer lands', async ({ authedPage: page }) => {
        // Hold the generation call so the working state stays on screen until the test lets it go.
        let letAgentAnswer: () => void = () => undefined;
        const answerAllowed = new Promise<void>((resolve) => {
            letAgentAnswer = resolve;
        });
        await page.route(GENERATION_CALL, async (route) => {
            await answerAllowed;
            await route.fulfill({
                status: 200,
                contentType: 'text/event-stream',
                body: aiStreamBody({ text: 'The distribution plan is ready.', functionCalls: [] }),
            });
        });

        try {
            await askFromHome(page, 'create a distribution plan for my release');

            const chat = page.getByTestId('right-panel-message-scroll');
            await expect(chat.getByTestId('agent-thinking-indicator')).toBeVisible();
            await expect(chat.getByRole('status', { name: 'Intelligence is thinking' })).toBeVisible();
            await expect(page.getByRole('button', { name: 'Stop agent', exact: true })).toBeVisible();
        } finally {
            letAgentAnswer();
        }

        const chat = page.getByTestId('right-panel-message-scroll');
        await expect(chat.getByTestId('agent-message')).toContainText('The distribution plan is ready.');
        await expect(chat.getByTestId('agent-thinking-indicator')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Stop agent', exact: true })).toHaveCount(0);
    });

    test('a markdown report is drawn as a heading and a list, not as raw markdown', async ({ authedPage: page }) => {
        await agentAnswers(
            page,
            '## Royalty Report\n\nTask completed.\n\n- Streaming income: three sources\n- Sync income: one placement',
        );

        await askFromHome(page, 'generate a royalty report');

        const answer = page.getByTestId('right-panel-message-scroll').getByTestId('agent-message');
        await expect(answer.getByRole('heading', { name: 'Royalty Report', exact: true })).toBeVisible();
        await expect(answer.getByRole('listitem')).toHaveText([
            'Streaming income: three sources',
            'Sync income: one placement',
        ]);
        await expect(answer).not.toContainText('##');
    });

    test('a failed generation call is shown as an error and the chat stays usable', async ({ authedPage: page }) => {
        const errors = trackPageErrors(page);
        // The backend's own answer when generation is down (packages/firebase/src/index.ts): 503 with plain text.
        await page.route(GENERATION_CALL, async (route) => {
            await route.fulfill({
                status: 503,
                contentType: 'text/plain',
                body: 'Generation is temporarily unavailable.',
            });
        });

        await askFromHome(page, 'trigger an orchestration that will fail');

        const chat = page.getByTestId('right-panel-message-scroll');
        await expect(chat.getByTestId('user-message')).toContainText('trigger an orchestration that will fail');
        await expect(chat.getByTestId('agent-message')).toContainText('Generation is temporarily unavailable.', { timeout: 30_000 });
        // The agent is no longer working, and the artist can write the next message.
        await expect(chat.getByTestId('agent-thinking-indicator')).toHaveCount(0);
        await expect(page.getByRole('button', { name: 'Stop agent', exact: true })).toHaveCount(0);
        const composer = page.locator('[data-testid="main-prompt-input"]:visible');
        await composer.fill('try again');
        await expect(composer).toHaveValue('try again');

        // No dev-server error overlay, and no uncaught error beyond the mock harness's own.
        await expect(page.locator('vite-error-overlay')).toHaveCount(0);
        expect(errors.fatal()).toEqual([]);
    });
});
