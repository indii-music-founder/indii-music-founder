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

test.describe('Boardroom Structural Multi-Turn Scenario: seating and budget', () => {
    test.describe.configure({ mode: 'parallel' });
    test.beforeEach(() => test.setTimeout(120_000));

    test('turn 1: the Conductor seats Marketing and Finance', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page);
        await boardroom.submitTurn("Let's bring in Marketing and Finance");

        const seated = await boardroom.activeAgents();
        expect(seated).toContain('marketing');
        expect(seated).toContain('finance');
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn1.png') });
    });

    test('turn 2: Marketing answers the budget question', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['marketing', 'finance']);
        await boardroom.submitTurn('How much should we spend on this campaign?');

        const history = await boardroom.history();
        expect(history.some(m => m.text?.includes('$5,000') && m.agentId === 'marketing')).toBe(true);
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn2.png') });
    });

    test('turn 3: the Conductor seats Legal', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['marketing', 'finance']);
        await boardroom.submitTurn("Let's bring in Legal to check the agreements");

        expect(await boardroom.activeAgents()).toContain('legal');
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn3.png') });
    });
});
