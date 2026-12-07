import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    callableFn: vi.fn(),
    httpsCallable: vi.fn(),
}));

vi.mock('@/services/firebase', () => ({
    functions: 'mock-functions',
}));

vi.mock('firebase/functions', () => ({
    httpsCallable: mocks.httpsCallable,
}));

vi.mock('@/utils/logger', () => ({
    logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() },
}));

import {
    createFoundingOwnerCheckout,
    FoundingOwnerCheckoutError,
    FOUNDING_OWNER_CHECKOUT_UNAVAILABLE_MESSAGE,
    FOUNDING_OWNER_DISPLAY_PRICE_CENTS,
    FOUNDING_OWNER_RECOGNITION_MAX_LENGTH,
    normalizeRecognitionName,
} from '@/services/founders/FoundingOwnerCheckoutService';

const SESSION = {
    checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_founder',
    sessionId: 'cs_test_founder',
    disclosedPriceCents: FOUNDING_OWNER_DISPLAY_PRICE_CENTS,
    includedUsageDays: 365,
};

async function rejection(promise: Promise<unknown>): Promise<FoundingOwnerCheckoutError> {
    try {
        await promise;
    } catch (error: unknown) {
        expect(error).toBeInstanceOf(FoundingOwnerCheckoutError);
        return error as FoundingOwnerCheckoutError;
    }
    throw new Error('Expected the checkout call to reject.');
}

describe('createFoundingOwnerCheckout', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.httpsCallable.mockReturnValue(mocks.callableFn);
        mocks.callableFn.mockResolvedValue({ data: SESSION });
    });

    it('calls the Founding Owner callable, never the generic one-off checkout', async () => {
        const session = await createFoundingOwnerCheckout();

        expect(mocks.httpsCallable).toHaveBeenCalledTimes(1);
        expect(mocks.httpsCallable).toHaveBeenCalledWith('mock-functions', 'createFoundingOwnerCheckout');
        expect(session).toEqual({
            checkoutUrl: SESSION.checkoutUrl,
            sessionId: SESSION.sessionId,
            includedUsageDays: 365,
        });
    });

    it('sends only the fields the server schema accepts: no price, product id or routing type', async () => {
        await createFoundingOwnerCheckout({ recognitionName: '  Ada Lovelace  ' });

        const payload = mocks.callableFn.mock.calls[0]?.[0] as Record<string, unknown>;
        expect(Object.keys(payload).sort()).toEqual(['cancelUrl', 'recognitionName', 'successUrl']);
        expect(payload.recognitionName).toBe('Ada Lovelace');
        expect(payload.successUrl).toBe('https://app.indii.music/finance?payment=success&type=founder');
        expect(payload.cancelUrl).toBe('https://app.indii.music/finance?payment=cancelled&type=founder');
    });

    it('omits the recognition line when it is blank', async () => {
        await createFoundingOwnerCheckout({ recognitionName: '   ' });

        const payload = mocks.callableFn.mock.calls[0]?.[0] as Record<string, unknown>;
        expect('recognitionName' in payload).toBe(false);
    });

    it("shows the server's own reason when the account is not invited yet", async () => {
        const reason = 'Founding Owner access is available once your waitlist invitation is issued.';
        mocks.callableFn.mockRejectedValue({ code: 'functions/failed-precondition', message: reason });

        const error = await rejection(createFoundingOwnerCheckout());
        expect(error.reason).toBe('not_eligible');
        expect(error.message).toBe(reason);
    });

    it('reports an existing Founding Owner license as already owned', async () => {
        const reason = 'This account already holds a permanent Founding Owner license.';
        mocks.callableFn.mockRejectedValue({ code: 'functions/already-exists', message: reason });

        const error = await rejection(createFoundingOwnerCheckout());
        expect(error.reason).toBe('already_owner');
        expect(error.message).toBe(reason);
    });

    it('maps an unverified or signed-out caller to sign-in required', async () => {
        mocks.callableFn.mockRejectedValue({ code: 'functions/unauthenticated', message: 'Verify your email first.' });

        const error = await rejection(createFoundingOwnerCheckout());
        expect(error.reason).toBe('sign_in_required');
        expect(error.message).toBe('Verify your email first.');
    });

    it('never leaks an internal error message', async () => {
        mocks.callableFn.mockRejectedValue({ code: 'functions/internal', message: 'provider rejected the platform credential' });

        const error = await rejection(createFoundingOwnerCheckout());
        expect(error.reason).toBe('unavailable');
        expect(error.message).toBe(FOUNDING_OWNER_CHECKOUT_UNAVAILABLE_MESSAGE);
    });

    it('stops checkout when the server price differs from the price on screen', async () => {
        mocks.callableFn.mockResolvedValue({ data: { ...SESSION, disclosedPriceCents: 99 } });

        const error = await rejection(createFoundingOwnerCheckout());
        expect(error.reason).toBe('price_mismatch');
    });

    it('treats a session without a URL as unavailable', async () => {
        mocks.callableFn.mockResolvedValue({ data: { ...SESSION, checkoutUrl: '' } });

        const error = await rejection(createFoundingOwnerCheckout());
        expect(error.reason).toBe('unavailable');
    });
});

describe('normalizeRecognitionName', () => {
    it('returns undefined for empty input', () => {
        expect(normalizeRecognitionName(undefined)).toBeUndefined();
        expect(normalizeRecognitionName(null)).toBeUndefined();
        expect(normalizeRecognitionName(' \n ')).toBeUndefined();
    });

    it('keeps the line inside the server limit', () => {
        const long = 'x'.repeat(FOUNDING_OWNER_RECOGNITION_MAX_LENGTH + 40);
        expect(normalizeRecognitionName(long)).toHaveLength(FOUNDING_OWNER_RECOGNITION_MAX_LENGTH);
    });
});
