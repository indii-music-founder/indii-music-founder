/**
 * Founding Owner checkout (ISSUE-1424).
 *
 * The Founding Owner seat is sold through its own callable,
 * `createFoundingOwnerCheckout`, because only that function checks waitlist
 * eligibility on the server and stamps the Stripe session `type: 'founder_seat'`,
 * which is the one value the webhook routes to founder fulfillment. The generic
 * one-off checkout deliberately overwrites that field with `one_time`, so a seat
 * bought through it would be paid for and never fulfilled.
 */

import { httpsCallable } from 'firebase/functions';
import { functions } from '@/services/firebase';
import { logger } from '@/utils/logger';

/** The price the checkout screen shows. The server stays the authority on the charge. */
export const FOUNDING_OWNER_DISPLAY_PRICE_CENTS = 250_000;

/** Server limit for the recognition line (`CheckoutInputSchema.recognitionName`). */
export const FOUNDING_OWNER_RECOGNITION_MAX_LENGTH = 120;

const APPROVED_CHECKOUT_ORIGINS = new Set(['https://app.indii.music', 'https://indii.music']);

export const FOUNDING_OWNER_CHECKOUT_UNAVAILABLE_MESSAGE =
    'Stripe checkout is temporarily unavailable. Please try again or contact support.';

/** Server error codes whose messages are written for the person buying the seat. */
const USER_FACING_CODES = new Set([
    'functions/already-exists',
    'functions/failed-precondition',
    'functions/permission-denied',
    'functions/resource-exhausted',
    'functions/unauthenticated',
]);

export type FoundingOwnerCheckoutBlock =
    | 'not_eligible'
    | 'already_owner'
    | 'sign_in_required'
    | 'rate_limited'
    | 'price_mismatch'
    | 'unavailable';

const BLOCK_BY_CODE: Record<string, FoundingOwnerCheckoutBlock> = {
    'functions/already-exists': 'already_owner',
    'functions/failed-precondition': 'not_eligible',
    'functions/permission-denied': 'sign_in_required',
    'functions/resource-exhausted': 'rate_limited',
    'functions/unauthenticated': 'sign_in_required',
};

export class FoundingOwnerCheckoutError extends Error {
    readonly reason: FoundingOwnerCheckoutBlock;

    constructor(reason: FoundingOwnerCheckoutBlock, message: string) {
        super(message);
        this.name = 'FoundingOwnerCheckoutError';
        this.reason = reason;
    }
}

interface FoundingOwnerCheckoutRequest {
    successUrl: string;
    cancelUrl: string;
    recognitionName?: string;
}

interface FoundingOwnerCheckoutResponse {
    checkoutUrl: string;
    sessionId: string;
    disclosedPriceCents: number;
    includedUsageDays: number;
}

export interface FoundingOwnerCheckoutSession {
    checkoutUrl: string;
    sessionId: string;
    includedUsageDays: number;
}

function resolveCheckoutOrigin(): string {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return APPROVED_CHECKOUT_ORIGINS.has(origin) ? origin : 'https://app.indii.music';
}

/** Trims the recognition line and keeps it inside the server's limit; empty means "not provided". */
export function normalizeRecognitionName(value: string | null | undefined): string | undefined {
    const trimmed = (value ?? '').trim();
    if (!trimmed) return undefined;
    return trimmed.slice(0, FOUNDING_OWNER_RECOGNITION_MAX_LENGTH).trim() || undefined;
}

function toCheckoutError(error: unknown): FoundingOwnerCheckoutError {
    if (error instanceof FoundingOwnerCheckoutError) return error;
    const code = (error as { code?: unknown } | null)?.code;
    const message = (error as { message?: unknown } | null)?.message;
    if (typeof code === 'string' && USER_FACING_CODES.has(code) && typeof message === 'string' && message.trim()) {
        return new FoundingOwnerCheckoutError(BLOCK_BY_CODE[code] ?? 'unavailable', message.trim());
    }
    return new FoundingOwnerCheckoutError('unavailable', FOUNDING_OWNER_CHECKOUT_UNAVAILABLE_MESSAGE);
}

/**
 * Creates the Stripe Checkout session for a Founding Owner seat and returns its
 * URL. Throws `FoundingOwnerCheckoutError` with a message that is safe to show.
 */
export async function createFoundingOwnerCheckout(
    options: { recognitionName?: string | null } = {},
): Promise<FoundingOwnerCheckoutSession> {
    const callable = httpsCallable<FoundingOwnerCheckoutRequest, FoundingOwnerCheckoutResponse>(
        functions,
        'createFoundingOwnerCheckout',
    );

    const origin = resolveCheckoutOrigin();
    const recognitionName = normalizeRecognitionName(options.recognitionName);

    try {
        const result = await callable({
            successUrl: `${origin}/finance?payment=success&type=founder`,
            cancelUrl: `${origin}/finance?payment=cancelled&type=founder`,
            ...(recognitionName ? { recognitionName } : {}),
        });

        const { checkoutUrl, sessionId, disclosedPriceCents, includedUsageDays } = result.data;

        if (disclosedPriceCents !== FOUNDING_OWNER_DISPLAY_PRICE_CENTS) {
            // Never send a buyer to a charge that differs from the price on screen.
            logger.error('[FoundingOwnerCheckout] Server price differs from the displayed price', {
                disclosedPriceCents,
                displayedPriceCents: FOUNDING_OWNER_DISPLAY_PRICE_CENTS,
            });
            throw new FoundingOwnerCheckoutError(
                'price_mismatch',
                'The checkout price does not match the price shown here, so checkout was stopped. Please contact support.',
            );
        }

        if (typeof checkoutUrl !== 'string' || !checkoutUrl) {
            throw new FoundingOwnerCheckoutError('unavailable', FOUNDING_OWNER_CHECKOUT_UNAVAILABLE_MESSAGE);
        }

        logger.info(`[FoundingOwnerCheckout] Checkout session created: ${sessionId}`);
        return { checkoutUrl, sessionId, includedUsageDays };
    } catch (error: unknown) {
        const checkoutError = toCheckoutError(error);
        logger.warn(`[FoundingOwnerCheckout] Checkout was not started (${checkoutError.reason}).`, error);
        throw checkoutError;
    }
}
