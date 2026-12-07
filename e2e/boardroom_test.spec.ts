import { expect } from '@playwright/test';
import { test } from './fixtures/auth';

// STRUCTURAL ONLY: uses mock auth/stream fixtures and store setup; not live-account evidence.
test('Live Test: Boardroom', async ({ authedPage: page }) => {
    const uncaughtErrors: string[] = [];
    page.on('pageerror', (error) => {
        uncaughtErrors.push(error.message);
    });

    await page.goto('/', { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => window.useStore !== undefined);

    await page.evaluate(() => {
        window.useStore.getState().setConversationMode('boardroom');
    });

    const boardroom = page.locator('[data-testid="boardroom-module"]');
    // The Boardroom is a lazy module: when this is a worker's first test, the dev server
    // compiles it on request, which in CI has taken longer than the 5 s default (run 47877238260).
    await expect(boardroom).toBeVisible({ timeout: 20_000 });

    const input = page.locator('[data-testid="main-prompt-input"]:visible');
    await expect(input).toBeVisible();

    await input.fill('hi');
    await input.press('Enter');

    await expect.poll(async () => page.evaluate(() => {
        const state = window.useStore.getState();
        const latestModelReply = [...state.agentHistory]
            .reverse()
            .find(msg => msg.role === 'model' && msg.isStreaming === false);
        return {
            processing: state.isAgentProcessing,
            replyText: latestModelReply?.text?.trim() ?? '',
        };
    }), { timeout: 15_000 }).toEqual({
        processing: false,
        replyText: expect.stringMatching(/.+/),
    });

    const lastModelMessage = await page.evaluate(() =>
        [...window.useStore.getState().agentHistory]
            .reverse()
            .find(msg => msg.role === 'model' && msg.isStreaming === false)
    );
    expect(lastModelMessage).toBeDefined();
    expect(lastModelMessage!.text).not.toMatch(/^Error:/);
    await expect(page.locator(`[data-message-id="${lastModelMessage!.id}"] .message-content`)).not.toHaveText(/^\s*$/);
    const fatalErrors = uncaughtErrors.filter(
        (message) => !message.includes('auth/invalid-api-key')
    );
    expect(fatalErrors).toEqual([]);
});
