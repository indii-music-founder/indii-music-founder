import { expect } from '@playwright/test';
import { join } from 'path';
import { test } from './fixtures/auth';
import { openBoardroomScenario, SCENARIO_SCREENSHOT_DIR } from './fixtures/boardroomScenario';

// STRUCTURAL ONLY: this scenario injects store state and intercepts AI calls;
// it does not represent a genuine account or customer service journey.
//
// One multi-turn Boardroom conversation, split into independent turns (three
// files, run in parallel) so CI can spread it across shards. Each turn opens a
// fresh studio with the departments the earlier turns would have seated.

test.describe('Boardroom Structural Multi-Turn Scenario: filling and clearing the table', () => {
    test.describe.configure({ mode: 'parallel' });
    test.beforeEach(() => test.setTimeout(120_000));

    test('turn 7: the Conductor seats Social and Publicist', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['legal']);
        await boardroom.submitTurn("Social and Publicist, let's outline the social copy and write a press release hook.");

        const seated = await boardroom.activeAgents();
        expect(seated).toContain('social');
        expect(seated).toContain('publicist');
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn7.png') });
    });

    test('turn 8: the Conductor seats Brand and Music', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['legal', 'social', 'publicist']);
        await boardroom.submitTurn("Brand and Music, let's align on the artistic vibe");

        const seated = await boardroom.activeAgents();
        expect(seated).toContain('brand');
        expect(seated).toContain('music');
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn8.png') });
    });

    test('turn 9: clearing the table unseats every department', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['legal', 'social', 'publicist', 'brand', 'music']);
        await boardroom.submitTurn('Thank you team, we are done for today. Clear the table.');

        const seated = await boardroom.activeAgents();
        for (const agent of ['legal', 'creative', 'video', 'social', 'publicist', 'brand', 'music']) {
            expect(seated).not.toContain(agent);
        }
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-final.png') });
    });
});
