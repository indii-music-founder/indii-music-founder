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

test.describe('Boardroom Structural Multi-Turn Scenario: dismissal and Legal', () => {
    test.describe.configure({ mode: 'parallel' });
    test.beforeEach(() => test.setTimeout(120_000));

    test('turn 4: Marketing and Finance are excused, Legal stays', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['marketing', 'finance', 'legal']);
        await boardroom.submitTurn('Marketing and Finance, you are good to go, thank you');

        const seated = await boardroom.activeAgents();
        expect(seated).toContain('legal');
        expect(seated).not.toContain('marketing');
        expect(seated).not.toContain('finance');
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn4.png') });
    });

    test('turn 5: Legal answers about the split sheet', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['legal']);
        await boardroom.submitTurn('Legal, what templates are we using and what is the visual split sheet agreement?');

        const history = await boardroom.history();
        expect(history.some(m => m.text?.includes('50/50 split') && m.agentId === 'legal')).toBe(true);
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn5.png') });
    });

    test('turn 6: an action for Creative and Video routes for the turn only', async ({ authedPage: page }) => {
        const boardroom = await openBoardroomScenario(page, ['legal']);
        await boardroom.submitTurn("Creative and Video, let's generate a marketing visual for this campaign.");

        // Per ISSUE-1668, action plans route addressed specialists per-turn without
        // mutating the permanent Boardroom table roster.
        const responded = (await boardroom.history())
            .filter(m => m.role === 'model' && m.isStreaming === false)
            .map(m => m.agentId);
        expect(responded).toContain('creative');
        expect(responded).toContain('video');
        expect(await boardroom.activeAgents()).toEqual(['generalist', 'legal']);
        await page.screenshot({ path: join(SCENARIO_SCREENSHOT_DIR, 'boardroom-scenario-turn6.png') });
    });
});
