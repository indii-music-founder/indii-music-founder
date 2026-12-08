import { describe, it, expect, vi, beforeEach } from 'vitest';

const callable = vi.fn();
const httpsCallable = vi.fn((_functions: unknown, _name: string) => callable);
vi.mock('firebase/functions', () => ({ httpsCallable: (...args: [unknown, string]) => httpsCallable(...args) }));
vi.mock('@/services/firebase', () => ({ functions: { app: 'test' }, auth: { currentUser: { uid: 'artist-1' } }, db: {} }));

import { FinanceTools } from '@/services/agent/tools/FinanceTools';

type ToolResult = { success: boolean; message?: string; data?: Record<string, unknown> };
const run = (args: Record<string, unknown> = {}) =>
    (FinanceTools.onboard_stripe_connect as unknown as (a: Record<string, unknown>) => Promise<ToolResult>)(args);

const SETUP_URL = 'https://connect.stripe.com/setup/e/acct_123/abc';

/**
 * ISSUE-1839: `createStripeConnectAccount` only ever sets up the signed-in
 * caller's own payout account. The tool must send what the server reads and
 * say what the server did.
 */
describe('onboard_stripe_connect (ISSUE-1839)', () => {
    beforeEach(() => {
        callable.mockReset();
        httpsCallable.mockClear();
        callable.mockResolvedValue({ data: { accountId: 'acct_123', onboardingUrl: SETUP_URL } });
    });

    it('starts the signed-in artist\'s own payout setup and sends only what the server reads', async () => {
        const result = await run();

        expect(httpsCallable.mock.calls[0]![1]).toBe('createStripeConnectAccount');
        expect(callable).toHaveBeenCalledTimes(1);
        expect(callable).toHaveBeenCalledWith({ returnTo: 'finance' });
        expect(result.success).toBe(true);
        expect(result.data).toEqual({ onboardingUrl: SETUP_URL, accountOwner: 'signed_in_user' });
        expect(result.message).toMatch(/your own payout/i);
        expect(result.message).not.toMatch(/collaborator .* onboard(ed|ing initiated)/i);
    });

    it.each([
        { email: 'producer@example.com' },
        { role: 'producer' },
        { splitPercentage: 20 },
    ])('refuses collaborator details %o instead of setting up the artist\'s account', async (args) => {
        const result = await run(args);

        expect(callable).not.toHaveBeenCalled();
        expect(result.success).toBe(false);
        expect(JSON.stringify(result)).toMatch(/split sheet/i);
    });

    it('reports a failure when Stripe returns no setup link', async () => {
        callable.mockResolvedValue({ data: { accountId: 'acct_123' } });
        const result = await run();

        expect(result.success).toBe(false);
        expect(JSON.stringify(result)).not.toContain('acct_123');
    });
});
