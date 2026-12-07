import 'dotenv/config';
import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright Configuration — indii E2E Tests
 *
 * Run:           npx playwright test
 * A11y only:     npx playwright test e2e/a11y.spec.ts
 * Mobile only:   npx playwright test --project=mobile-chrome
 * Single spec:   npx playwright test e2e/navigation.spec.ts
 */

const baseURL = process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:4242';
const isLocalhost = baseURL.startsWith('http://localhost') || baseURL.startsWith('http://127.0.0.1');

export default defineConfig({
    testDir: './e2e',
    // DISABLE parallel execution to prevent E2E auth mock cross-contamination 
    // inside the shared browser context / dev server environment.
    fullyParallel: false,
    forbidOnly: !!process.env.CI,
    retries: process.env.CI ? 1 : 0,
    maxFailures: process.env.CI ? 5 : 0,
    // Enforce serial worker execution for stable mocked tests
    workers: 1,
    // CI sets E2E_TIMINGS_JSON so each shard's timings can refresh
    // e2e/shard-durations.json (scripts/e2e-shard.mjs --update).
    reporter: process.env.E2E_TIMINGS_JSON
        ? [['html'], ['list'], ['json', { outputFile: process.env.E2E_TIMINGS_JSON }]]
        : [['html'], ['list']],
    timeout: 60_000,
    use: {
        baseURL,
        trace: 'on-first-retry',
        screenshot: 'only-on-failure',
        video: 'retain-on-failure',
        serviceWorkers: 'block',
    },
    projects: [
        {
            name: 'chromium',
            use: {
                ...devices['Desktop Chrome'],
                launchOptions: {
                    args: ['--no-sandbox', '--disable-setuid-sandbox']
                }
            },
        },
    ],
    ...(isLocalhost ? {
        webServer: {
            command: 'VITE_E2E=true VITE_FIREBASE_E2E_MOCK=true VITE_RENDERER_ONLY=true vite --config packages/renderer/vite.config.ts --port 4242',
            url: 'http://localhost:4242',
            reuseExistingServer: !process.env.CI,
            timeout: 60_000,
        },
    } : {}),
});
