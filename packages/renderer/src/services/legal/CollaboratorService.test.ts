import { beforeEach, describe, expect, it, vi } from 'vitest';
import { httpsCallable } from 'firebase/functions';

const mocks = vi.hoisted(() => ({ callable: vi.fn() }));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn(() => mocks.callable) }));
vi.mock('@/services/firebase', () => ({ db: {}, functions: {} }));

import {
    CollaboratorClientError,
    collaboratorErrorMessage,
    isStripeOnboardingUrl,
    loadCollaboratorView,
    startPayoutSetup,
} from '@/services/legal/CollaboratorService';

const view = { agreements: [], payouts: [], payoutAccount: 'not_linked', truncated: false };

describe('CollaboratorService', () => {
    beforeEach(() => vi.clearAllMocks());

    it('loads the caller\'s view, asking for one agreement only when named', async () => {
        mocks.callable.mockResolvedValue({ data: view });
        // A server from before the waiting list existed still reads, with nothing waiting.
        await expect(loadCollaboratorView()).resolves.toEqual({ ...view, waiting: [] });
        expect(httpsCallable).toHaveBeenLastCalledWith({}, 'getCollaboratorView');
        expect(mocks.callable).toHaveBeenLastCalledWith({});
        await loadCollaboratorView(`owner-1_agr_${'a'.repeat(40)}`);
        expect(mocks.callable).toHaveBeenLastCalledWith({ collaborationId: `owner-1_agr_${'a'.repeat(40)}` });
    });

    it('refuses a response it cannot read, with a plain message', async () => {
        mocks.callable.mockResolvedValue({ data: { ...view, payoutAccount: 'maybe' } });
        const failure = await loadCollaboratorView().catch(error => error);
        expect(failure).toBeInstanceOf(CollaboratorClientError);
        expect(collaboratorErrorMessage(failure)).toBe('The app could not read your split sheets. Try again in a minute.');
    });

    it('starts payout setup back to the collaborator page and follows only Stripe\'s own https pages', async () => {
        mocks.callable.mockResolvedValueOnce({ data: { accountId: 'acct_1', onboardingUrl: 'https://connect.stripe.com/setup/e/acct_1/abc' } });
        await expect(startPayoutSetup()).resolves.toBe('https://connect.stripe.com/setup/e/acct_1/abc');
        expect(httpsCallable).toHaveBeenLastCalledWith({}, 'createStripeConnectAccount');
        expect(mocks.callable).toHaveBeenLastCalledWith({ returnTo: 'collaborations' });

        // Finance asks to come back to Finance; the server holds the URL for the name.
        mocks.callable.mockResolvedValueOnce({ data: { accountId: 'acct_1', onboardingUrl: 'https://connect.stripe.com/setup/e/acct_1/def' } });
        await expect(startPayoutSetup('finance')).resolves.toBe('https://connect.stripe.com/setup/e/acct_1/def');
        expect(mocks.callable).toHaveBeenLastCalledWith({ returnTo: 'finance' });

        mocks.callable.mockResolvedValueOnce({ data: { onboardingUrl: 'https://stripe.com.evil.example/x' } });
        await expect(startPayoutSetup()).rejects.toBeInstanceOf(CollaboratorClientError);
        for (const url of ['http://connect.stripe.com/x', 'javascript:alert(1)', 'https://evilstripe.com/x', 42]) {
            expect(isStripeOnboardingUrl(url)).toBe(false);
        }
        expect(isStripeOnboardingUrl('https://stripe.com/x')).toBe(true);
    });

    it('shows the server\'s user-facing refusals but never internal error text', () => {
        expect(collaboratorErrorMessage(Object.assign(new Error('Verified email is required.'), { code: 'functions/permission-denied' }))).toBe('Verified email is required.');
        expect(collaboratorErrorMessage(Object.assign(new Error('stack trace with secrets'), { code: 'functions/internal' }))).toBe('Something went wrong on our side. Try again in a minute.');
        expect(collaboratorErrorMessage(new TypeError('Failed to fetch'))).toBe('Something went wrong on our side. Try again in a minute.');
    });
});
