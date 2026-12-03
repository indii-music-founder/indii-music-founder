import { beforeEach, describe, expect, it, vi } from 'vitest';

const { retrieveMock } = vi.hoisted(() => ({ retrieveMock: vi.fn() }));
vi.mock('../../../../stripe/config.js', () => ({ stripe: { accounts: { retrieve: retrieveMock } } }));
vi.mock('firebase-admin', () => ({ firestore: Object.assign(vi.fn(), { FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' } }) }));

import { readStripeAccountId, verifyStripeAccount } from '../stripeAccounts';
import { createFakeFirestore } from './fakeFirestore';

const ready = { payouts_enabled: true, charges_enabled: true, capabilities: { transfers: 'active' }, requirements: { past_due: [], currently_due: [] } };

describe('verifyStripeAccount', () => {
    beforeEach(() => { retrieveMock.mockReset(); });

    it('accepts an account that takes transfers and owes Stripe nothing', async () => {
        retrieveMock.mockResolvedValue(ready);
        expect(await verifyStripeAccount('acct_1')).toEqual({ verified: true });
        expect(retrieveMock).toHaveBeenCalledWith('acct_1');
    });

    it.each([
        ['payouts off', { payouts_enabled: false }, 'payouts_enabled'],
        ['charges off', { charges_enabled: false }, 'charges_enabled'],
        ['transfers pending', { capabilities: { transfers: 'pending' } }, '"pending"'],
        ['tax details due', { requirements: { past_due: [], currently_due: ['individual.ssn_last_4'] } }, 'individual.ssn_last_4'],
        ['details past due', { requirements: { past_due: ['company.tax_id'], currently_due: [] } }, 'company.tax_id'],
    ])('refuses when %s', async (_label, patch, reasonPart) => {
        retrieveMock.mockResolvedValue({ ...ready, ...patch });
        const check = await verifyStripeAccount('acct_1');
        expect(check.verified).toBe(false);
        expect(check.reason).toContain(reasonPart);
    });

    it('refuses, with the reason, when Stripe cannot be reached', async () => {
        retrieveMock.mockRejectedValue(new Error('No such account'));
        expect(await verifyStripeAccount('acct_gone')).toEqual({ verified: false, reason: 'No such account' });
    });
});

describe('readStripeAccountId', () => {
    it('reads the field Connect onboarding writes, then the older name (ISSUE-1762)', async () => {
        const { firestore, docs } = createFakeFirestore();
        docs.set('users/a', { stripeConnectAccountId: ' acct_new ', stripeAccountId: 'acct_old' });
        docs.set('users/b', { stripeAccountId: 'acct_old' });
        docs.set('users/c', { stripeConnectAccountId: '   ' });
        expect(await readStripeAccountId(firestore, 'a')).toBe('acct_new');
        expect(await readStripeAccountId(firestore, 'b')).toBe('acct_old');
        expect(await readStripeAccountId(firestore, 'c')).toBeUndefined();
        expect(await readStripeAccountId(firestore, 'missing')).toBeUndefined();
    });
});
