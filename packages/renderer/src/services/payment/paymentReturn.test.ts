import { describe, expect, it } from 'vitest';
import {
    clearPendingCreditSession,
    describePaymentReturn,
    isVerifiablePaymentReturn,
    parsePaymentReturn,
    readPendingCreditSession,
    rememberPendingCreditSession,
    stripPaymentReturnParams,
    PAYMENT_CONFIRMATION_WINDOW_MS,
    type PaymentReturn,
} from '@/services/payment/paymentReturn';

const FOUNDER_SUCCESS: PaymentReturn = { kind: 'founder', outcome: 'success' };

describe('parsePaymentReturn', () => {
    it('reads each checkout the app sends buyers back from', () => {
        expect(parsePaymentReturn('?payment=success&type=founder')).toEqual(FOUNDER_SUCCESS);
        expect(parsePaymentReturn('?payment=cancelled&type=founder')).toEqual({ kind: 'founder', outcome: 'cancelled' });
        expect(parsePaymentReturn('?session_id=cs_test_a1B2c3')).toEqual({ kind: 'subscription', outcome: 'success' });
        expect(parsePaymentReturn('?payment=success&pack=starter')).toEqual({ kind: 'credit_pack', outcome: 'success' });
        expect(parsePaymentReturn('?checkout=success')).toEqual({ kind: 'purchase', outcome: 'success' });
        expect(parsePaymentReturn('?checkout=cancel')).toEqual({ kind: 'purchase', outcome: 'cancelled' });
        expect(parsePaymentReturn('?purchase=success')).toEqual({ kind: 'purchase', outcome: 'success' });
    });

    it('returns null when the address carries no checkout result', () => {
        expect(parsePaymentReturn('')).toBeNull();
        expect(parsePaymentReturn('?section=billing&type=founder')).toBeNull();
        expect(parsePaymentReturn('?payment=maybe')).toBeNull();
    });

    it('ignores a session id that is not a Stripe checkout session', () => {
        expect(parsePaymentReturn('?session_id={CHECKOUT_SESSION_ID}')).toBeNull();
        expect(parsePaymentReturn('?session_id=abc')).toBeNull();
    });
});

describe('stripPaymentReturnParams', () => {
    it('removes the result and keeps unrelated parameters', () => {
        expect(stripPaymentReturnParams('?payment=success&type=founder&section=billing')).toBe('?section=billing');
        expect(stripPaymentReturnParams('?session_id=cs_test_1&present=1')).toBe('?present=1');
        expect(stripPaymentReturnParams('?payment=success&pack=starter')).toBe('');
    });

    it('leaves `type` alone when it is not part of a checkout result', () => {
        expect(stripPaymentReturnParams('?type=founder&section=billing')).toBe('?type=founder&section=billing');
    });
});

describe('describePaymentReturn', () => {
    it('never says a payment was received from the URL alone', () => {
        for (const elapsed of [0, 30_000, PAYMENT_CONFIRMATION_WINDOW_MS, PAYMENT_CONFIRMATION_WINDOW_MS * 10]) {
            expect(describePaymentReturn(FOUNDER_SUCCESS, 'unknown', elapsed).phase).not.toBe('confirmed');
        }
        expect(describePaymentReturn(FOUNDER_SUCCESS, 'unavailable', 0).phase).toBe('delayed');
    });

    it('confirms only from the server record', () => {
        const founder = describePaymentReturn(FOUNDER_SUCCESS, 'confirmed', 5_000);
        expect(founder.phase).toBe('confirmed');
        expect(founder.body).toContain('Founding Owner');

        const plan = describePaymentReturn({ kind: 'subscription', outcome: 'success' }, 'confirmed', 5_000);
        expect(plan.phase).toBe('confirmed');
        expect(plan.body).toContain('plan');
    });

    it('waits inside the window and says it is late after it', () => {
        expect(describePaymentReturn(FOUNDER_SUCCESS, 'unknown', PAYMENT_CONFIRMATION_WINDOW_MS - 1).phase).toBe('confirming');
        expect(describePaymentReturn(FOUNDER_SUCCESS, 'unknown', PAYMENT_CONFIRMATION_WINDOW_MS).phase).toBe('delayed');
    });

    it('states a cancelled checkout plainly whatever the server says', () => {
        const view = describePaymentReturn({ kind: 'founder', outcome: 'cancelled' }, 'confirmed', 0);
        expect(view.phase).toBe('cancelled');
        expect(view.body).toContain('nothing was charged');
    });

    it('does not claim confirmation for purchases this screen cannot check', () => {
        const pack: PaymentReturn = { kind: 'credit_pack', outcome: 'success' };
        expect(isVerifiablePaymentReturn(pack)).toBe(false);
        expect(describePaymentReturn(pack, 'confirmed', 0).phase).toBe('unverified');
        expect(describePaymentReturn({ kind: 'purchase', outcome: 'success' }, 'unknown', 0).phase).toBe('unverified');
    });
});

describe('marketplace purchase returns', () => {
    it('reads the Stripe session id Stripe writes into the return address', () => {
        expect(parsePaymentReturn('?purchase=success&purchase_session=cs_test_buy1')).toEqual({
            kind: 'purchase',
            outcome: 'success',
            purchaseSessionId: 'cs_test_buy1',
        });
        // The placeholder left unreplaced, or anything else, is not a session id.
        expect(parsePaymentReturn('?purchase=success&purchase_session={CHECKOUT_SESSION_ID}')).toEqual({
            kind: 'purchase',
            outcome: 'success',
        });
        expect(parsePaymentReturn('?purchase=cancelled&purchase_session=cs_test_buy1')).toEqual({
            kind: 'purchase',
            outcome: 'cancelled',
        });
    });

    it('can be confirmed only with a session id, and only from the server record', () => {
        const known = parsePaymentReturn('?purchase=success&purchase_session=cs_test_buy1')!;
        expect(isVerifiablePaymentReturn(known)).toBe(true);
        expect(isVerifiablePaymentReturn({ kind: 'purchase', outcome: 'success' })).toBe(false);
        expect(describePaymentReturn(known, 'unknown', 0).phase).toBe('confirming');
        const confirmed = describePaymentReturn(known, 'confirmed', 0);
        expect(confirmed.phase).toBe('confirmed');
        expect(confirmed.body).toContain('purchase');
    });

    it('removes the session id from the address with the result', () => {
        expect(stripPaymentReturnParams('?purchase=success&purchase_session=cs_test_buy1&tab=shop')).toBe('?tab=shop');
    });
});

describe('credit pack returns', () => {
    const PACK: PaymentReturn = { kind: 'credit_pack', outcome: 'success' };

    it('can be confirmed only when this tab remembers which checkout it started', () => {
        expect(isVerifiablePaymentReturn(PACK)).toBe(false);
        expect(isVerifiablePaymentReturn({ ...PACK, creditSessionId: 'not-a-session' })).toBe(false);
        expect(isVerifiablePaymentReturn({ ...PACK, creditSessionId: 'cs_test_1' })).toBe(true);
    });

    it('waits for the server record, then confirms the credits', () => {
        const known: PaymentReturn = { ...PACK, creditSessionId: 'cs_test_1' };
        expect(describePaymentReturn(known, 'unknown', 0).phase).toBe('confirming');
        const confirmed = describePaymentReturn(known, 'confirmed', 0);
        expect(confirmed.phase).toBe('confirmed');
        expect(confirmed.body).toContain('credits');
    });

    it('remembers, reads and clears one pending checkout, and ignores anything that is not a Stripe session id', () => {
        clearPendingCreditSession();
        expect(readPendingCreditSession()).toBeNull();

        rememberPendingCreditSession('javascript:alert(1)');
        expect(readPendingCreditSession()).toBeNull();

        rememberPendingCreditSession('cs_live_a1B2c3');
        expect(readPendingCreditSession()).toBe('cs_live_a1B2c3');

        clearPendingCreditSession();
        expect(readPendingCreditSession()).toBeNull();
    });
});
