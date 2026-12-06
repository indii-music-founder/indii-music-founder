import { describe, expect, it } from 'vitest';
import {
    awaitingFunding,
    formatUsdMicros,
    isStripeCheckoutUrl,
    payoutErrorMessage,
    payoutFundingReturnUrls,
    toPayoutBatchView,
} from '@/services/finance/PayoutBatchService';

const OWNER = 'owner-uid-1234';
const COLLAB = 'collab-uid-9876';

describe('toPayoutBatchView', () => {
    const raw = {
        payoutPeriod: '2026-11',
        status: 'partially_settled',
        revision: 2,
        contentHash: 'hash-a',
        approvedContentHash: 'hash-a',
        stagedNetMicros: 80_000_000,
        awaitingAllocationNetMicros: 5_000_000,
        recoupmentAppliedMicros: 3_000_000,
        payeeNames: { [COLLAB]: 'Dana Producer' },
        recipients: [
            { uid: OWNER, role: 'owner', amountMicros: 50_000_000, accountStatus: 'verified' },
            { uid: COLLAB, role: 'collaborator', amountMicros: 30_000_000, accountStatus: 'verified' },
            { uid: 'stranger-uid-0042', role: 'collaborator', amountMicros: 1.5, accountStatus: 'weird', blockReason: 'No Stripe account' },
        ],
        transfers: {
            [OWNER]: { state: 'settled' },
            [COLLAB]: { state: 'failed', lastError: 'Account closed' },
        },
        legs: [
            { payeeUid: COLLAB, releaseId: 'rel-1', waitReason: 'below_minimum', carryOutMicros: 4_000_000 },
            { payeeUid: OWNER, waitReason: 'waiting_for_quarter_end', carryOutMicros: 0 },
            { payeeUid: OWNER, carryOutMicros: 9 },
        ],
        heldEarnings: [{ isrc: 'USABC2600001', netMicros: 7_000_000, reason: 'no_payout_schedule' }],
    };

    it('names the owner "You", collaborators by stored name, and others by a short id', () => {
        const view = toPayoutBatchView('batch-1', raw, OWNER);
        expect(view.recipients.map(r => r.name)).toEqual(['You', 'Dana Producer', 'Collaborator 0042']);
    });

    it('joins each recipient to its transfer state and error', () => {
        const [owner, collab, stranger] = toPayoutBatchView('batch-1', raw, OWNER).recipients;
        expect(owner).toMatchObject({ transferState: 'settled', accountStatus: 'verified' });
        expect(collab).toMatchObject({ transferState: 'failed', transferError: 'Account closed' });
        expect(stranger!.transferState).toBeUndefined();
    });

    it('reads unsafe amounts and unknown account states as empty, never invented', () => {
        const stranger = toPayoutBatchView('batch-1', raw, OWNER).recipients[2]!;
        expect(stranger.amountMicros).toBe(0);
        expect(stranger.accountStatus).toBe('missing');
        expect(stranger.blockReason).toBe('No Stripe account');
    });

    it('lists only legs that wait with a non-zero carry', () => {
        expect(toPayoutBatchView('batch-1', raw, OWNER).waits).toEqual([
            { uid: COLLAB, name: 'Dana Producer', releaseId: 'rel-1', amountMicros: 4_000_000, reason: 'below_minimum' },
        ]);
    });

    it('keeps held earnings, totals and hashes', () => {
        const view = toPayoutBatchView('batch-1', raw, OWNER);
        expect(view.held).toEqual([{ isrc: 'USABC2600001', netMicros: 7_000_000, reason: 'no_payout_schedule' }]);
        expect(view).toMatchObject({ status: 'partially_settled', contentHash: 'hash-a', approvedContentHash: 'hash-a', awaitingAllocationNetMicros: 5_000_000, recoupmentAppliedMicros: 3_000_000 });
    });

    it('maps an unrecognised status to unknown and tolerates a bare document', () => {
        const view = toPayoutBatchView('batch-2', { status: 'paid_somehow' }, OWNER);
        expect(view).toMatchObject({ status: 'unknown', recipients: [], waits: [], held: [], stagedNetMicros: 0 });
        expect(view.approvedContentHash).toBeUndefined();
    });
});

describe('formatUsdMicros', () => {
    it.each([
        [52_000_000, '$52.00'],
        [1_234_567_890_000, '$1,234,567.89'],
        [5_000, '$0.01'],
        [4_999, '$0.00'],
        [-25_000_000, '-$25.00'],
    ])('formats %d as %s', (value, expected) => {
        expect(formatUsdMicros(value)).toBe(expected);
    });
});

describe('payoutErrorMessage', () => {
    it('shows the server message for a changed batch', () => {
        expect(payoutErrorMessage({ code: 'functions/aborted', message: 'The batch changed. Review it again.' })).toBe('The batch changed. Review it again.');
    });

    it('hides internal error text', () => {
        expect(payoutErrorMessage({ code: 'functions/internal', message: 'stack trace at line 4' })).toMatch(/Nothing was paid/);
        expect(payoutErrorMessage(new Error('boom'))).toMatch(/Nothing was paid/);
        expect(payoutErrorMessage(null)).toMatch(/Nothing was paid/);
    });
});

describe('payout funding', () => {
    it('reads the owner kept share and the card payment still due', () => {
        const view = toPayoutBatchView('batch-3', {
            status: 'approved',
            recipients: [{ uid: OWNER, role: 'owner', amountMicros: 52_000_000, accountStatus: 'kept_by_owner' }],
            transfers: { [OWNER]: { state: 'kept' } },
            funding: { state: 'checkout_open', owedCents: 4000, feeCents: 151, totalCents: 4151, attempt: 1, checkoutSessionId: 'cs_1' },
        }, OWNER);
        expect(view.recipients[0]).toMatchObject({ accountStatus: 'kept_by_owner', transferState: 'kept' });
        expect(view.funding).toEqual({ state: 'checkout_open', owedCents: 4000, feeCents: 151, totalCents: 4151 });
        expect(awaitingFunding(view)).toBe(true);
        expect(awaitingFunding({ funding: { ...view.funding!, state: 'funded' } })).toBe(false);
        expect(toPayoutBatchView('batch-4', { funding: { state: 'made_up' } }, OWNER).funding).toBeUndefined();
    });

    it('returns to Finance on an origin the server accepts', () => {
        expect(payoutFundingReturnUrls({ origin: 'https://app.indii.music', hostname: 'app.indii.music' })).toEqual({
            successUrl: 'https://app.indii.music/finance?payout_funding=paid',
            cancelUrl: 'https://app.indii.music/finance?payout_funding=cancelled',
        });
        expect(payoutFundingReturnUrls({ origin: 'http://localhost:4243', hostname: 'localhost' }).successUrl).toBe('http://localhost:4243/finance?payout_funding=paid');
        expect(payoutFundingReturnUrls({ origin: 'app://indii', hostname: 'indii' }).successUrl).toBe('https://app.indii.music/finance?payout_funding=paid');
    });

    it('opens only Stripe hosted Checkout', () => {
        expect(isStripeCheckoutUrl('https://checkout.stripe.com/c/pay/cs_1')).toBe(true);
        expect(isStripeCheckoutUrl('https://checkout.stripe.com.evil.test/c/pay')).toBe(false);
        expect(isStripeCheckoutUrl('http://checkout.stripe.com/c/pay')).toBe(false);
        expect(isStripeCheckoutUrl('javascript:alert(1)')).toBe(false);
    });
});
