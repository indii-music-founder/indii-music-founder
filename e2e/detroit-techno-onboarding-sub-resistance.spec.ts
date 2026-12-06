import { test as authedTest } from './fixtures/auth';
import { detroitTechnoPersonaName, runDetroitTechnoJourney } from './fixtures/detroitTechnoJourney';

// One persona per file so CI can place the five journeys on different shards.
authedTest.describe('Detroit Techno Onboarding & Studio Flow Stress Test', () => {
    authedTest.use({ viewport: { width: 1440, height: 900 } });
    authedTest.setTimeout(1800000); // 30 minutes total timeout for long execution loop

    authedTest(`Scenario: Detroit Techno Artist Journey (${detroitTechnoPersonaName('sub-resistance')})`, async ({ authedPage: page }) => {
        await runDetroitTechnoJourney(page, 'sub-resistance');
    });
});
