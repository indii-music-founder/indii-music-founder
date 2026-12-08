import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    doc: vi.fn((_db: unknown, ...segments: string[]) => segments.join('/')),
    collection: vi.fn((_db: unknown, name: string) => ({ collection: name })),
    where: vi.fn((field: string, op: string, value: unknown) => ({ where: [field, op, value] })),
    limit: vi.fn((count: number) => ({ limit: count })),
    query: vi.fn((source: unknown, ...constraints: unknown[]) => ({ source, constraints })),
    onSnapshot: vi.fn(),
    unsubscribe: vi.fn(),
    getSubscription: vi.fn(),
}));

vi.mock('@/services/firebase', () => ({ db: 'mock-db' }));
vi.mock('firebase/firestore', () => ({
    doc: mocks.doc,
    collection: mocks.collection,
    where: mocks.where,
    limit: mocks.limit,
    query: mocks.query,
    onSnapshot: mocks.onSnapshot,
}));
vi.mock('@/services/subscription/SubscriptionService', () => ({
    subscriptionService: { getSubscription: mocks.getSubscription },
}));
vi.mock('@/utils/logger', () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));

import {
    isPaidSubscription,
    watchCreditPackPayment,
    watchFounderPayment,
    watchMarketplacePurchase,
    watchSubscriptionPayment,
} from '@/services/payment/PaymentReturnStatusService';
import { SubscriptionTier } from '@/services/subscription/SubscriptionTier';
import type { Subscription } from '@/services/subscription/types';

function subscription(overrides: Partial<Subscription>): Subscription {
    return {
        id: 'sub-1',
        userId: 'uid-1',
        tier: SubscriptionTier.FREE,
        status: 'active',
        currentPeriodStart: 0,
        currentPeriodEnd: 0,
        cancelAtPeriodEnd: false,
        createdAt: 0,
        updatedAt: 0,
        ...overrides,
    };
}

const PAID = subscription({ tier: SubscriptionTier.FOUNDER });

describe('watchFounderPayment', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.onSnapshot.mockReturnValue(mocks.unsubscribe);
    });

    it("listens to the buyer's own user document and reports the webhook's record", () => {
        const onState = vi.fn();
        const stop = watchFounderPayment('uid-1', onState);

        expect(mocks.doc).toHaveBeenCalledWith('mock-db', 'users', 'uid-1');
        const [, onNext] = mocks.onSnapshot.mock.calls[0] as [unknown, (snap: { data: () => unknown }) => void];

        onNext({ data: () => ({ founderPaymentStatus: 'pending' }) });
        onNext({ data: () => undefined });
        expect(onState.mock.calls).toEqual([['unknown'], ['unknown']]);

        onNext({ data: () => ({ founderPaymentStatus: 'fulfilled' }) });
        expect(onState).toHaveBeenLastCalledWith('confirmed');

        stop();
        expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
    });

    it('reports unavailable when the listener errors, instead of waiting forever', () => {
        const onState = vi.fn();
        watchFounderPayment('uid-1', onState);

        const [, , onError] = mocks.onSnapshot.mock.calls[0] as [unknown, unknown, (error: Error) => void];
        onError(new Error('permission-denied'));

        expect(onState).toHaveBeenCalledWith('unavailable');
    });
});

describe('watchCreditPackPayment', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.onSnapshot.mockReturnValue(mocks.unsubscribe);
    });

    it("confirms when the webhook's credit record for that checkout session exists", () => {
        const onState = vi.fn();
        watchCreditPackPayment('uid-1', 'cs_test_1', onState);

        expect(mocks.doc).toHaveBeenCalledWith('mock-db', 'users', 'uid-1', 'credit_transactions', 'cs_test_1');
        const [, onNext, onError] = mocks.onSnapshot.mock.calls[0] as [
            unknown,
            (snap: { exists: () => boolean }) => void,
            (error: Error) => void,
        ];

        onNext({ exists: () => false });
        expect(onState).toHaveBeenLastCalledWith('unknown');
        onNext({ exists: () => true });
        expect(onState).toHaveBeenLastCalledWith('confirmed');
        onError(new Error('permission-denied'));
        expect(onState).toHaveBeenLastCalledWith('unavailable');
    });
});

describe('watchMarketplacePurchase', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.onSnapshot.mockReturnValue(mocks.unsubscribe);
    });

    it("asks only for the buyer's own purchase for that session, as the rules require", () => {
        const onState = vi.fn();
        const stop = watchMarketplacePurchase('uid-1', 'cs_test_buy1', onState);

        expect(mocks.collection).toHaveBeenCalledWith('mock-db', 'purchases');
        expect(mocks.where).toHaveBeenCalledWith('buyerId', '==', 'uid-1');
        expect(mocks.where).toHaveBeenCalledWith('transactionId', '==', 'cs_test_buy1');
        expect(mocks.doc).not.toHaveBeenCalled();

        const [, onNext, onError] = mocks.onSnapshot.mock.calls[0] as [
            unknown,
            (snap: { empty: boolean }) => void,
            (error: Error) => void,
        ];
        onNext({ empty: true });
        expect(onState).toHaveBeenLastCalledWith('unknown');
        onNext({ empty: false });
        expect(onState).toHaveBeenLastCalledWith('confirmed');
        onError(new Error('permission-denied'));
        expect(onState).toHaveBeenLastCalledWith('unavailable');

        stop();
        expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
    });
});

describe('isPaidSubscription', () => {
    it('accepts an active or trialing paid plan from the server', () => {
        expect(isPaidSubscription(PAID)).toBe(true);
        expect(isPaidSubscription(subscription({ tier: SubscriptionTier.FOUNDER, status: 'trialing' }))).toBe(true);
    });

    it('rejects the free plan, an unpaid status, and the local fallback record', () => {
        expect(isPaidSubscription(subscription({}))).toBe(false);
        expect(isPaidSubscription(subscription({ tier: SubscriptionTier.FOUNDER, status: 'incomplete' }))).toBe(false);
        expect(isPaidSubscription(subscription({ tier: SubscriptionTier.FOUNDER, isFallback: true }))).toBe(false);
    });
});

describe('watchSubscriptionPayment', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.useFakeTimers();
    });

    afterEach(() => {
        vi.useRealTimers();
    });

    it('re-reads the billing record until it shows a paid plan', async () => {
        mocks.getSubscription.mockImplementation(async () =>
            mocks.getSubscription.mock.calls.length < 3 ? subscription({}) : PAID);
        const onState = vi.fn();

        watchSubscriptionPayment('uid-1', onState, { intervalMs: 1_000, windowMs: 60_000 });
        await vi.advanceTimersByTimeAsync(0);
        expect(onState).not.toHaveBeenCalled();

        await vi.advanceTimersByTimeAsync(2_000);
        expect(mocks.getSubscription).toHaveBeenCalledTimes(3);
        expect(mocks.getSubscription).toHaveBeenCalledWith('uid-1', true);
        expect(onState).toHaveBeenCalledWith('confirmed');

        await vi.advanceTimersByTimeAsync(10_000);
        expect(mocks.getSubscription).toHaveBeenCalledTimes(3);
    });

    it('stops at the end of the window without claiming a payment', async () => {
        mocks.getSubscription.mockImplementation(async () => subscription({}));
        const onState = vi.fn();

        watchSubscriptionPayment('uid-1', onState, { intervalMs: 1_000, windowMs: 3_000 });
        await vi.advanceTimersByTimeAsync(20_000);

        expect(onState).not.toHaveBeenCalled();
        expect(mocks.getSubscription.mock.calls.length).toBeLessThanOrEqual(5);
    });

    it('reports unavailable when the billing record cannot be read', async () => {
        mocks.getSubscription.mockImplementation(async () => { throw new Error('offline'); });
        const onState = vi.fn();

        watchSubscriptionPayment('uid-1', onState, { intervalMs: 1_000 });
        await vi.advanceTimersByTimeAsync(0);

        expect(onState).toHaveBeenCalledWith('unavailable');
    });

    it('makes no further reads after it is stopped', async () => {
        mocks.getSubscription.mockImplementation(async () => subscription({}));
        const stop = watchSubscriptionPayment('uid-1', vi.fn(), { intervalMs: 1_000 });
        await vi.advanceTimersByTimeAsync(0);

        stop();
        await vi.advanceTimersByTimeAsync(10_000);

        expect(mocks.getSubscription).toHaveBeenCalledTimes(1);
    });
});
