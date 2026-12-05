import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore } from 'zustand';

const { subscribeToEarnings } = vi.hoisted(() => ({ subscribeToEarnings: vi.fn(() => () => {}) }));
vi.mock('@/services/finance/FinanceService', () => ({ financeService: { subscribeToEarnings } }));

import { createFinanceSlice, type FinanceSlice } from '@/core/store/slices/financeSlice';
import type { ProfileSlice } from '@/core/store/slices/profileSlice';
import type { SubscriptionSlice } from '@/core/store/slices/subscriptionSlice';

type Store = FinanceSlice & ProfileSlice & SubscriptionSlice;
const period = { startDate: '2026-01-01', endDate: '2026-12-31' };

function storeWithProfileId(id: string) {
    return createStore<Store>()((set, get, api) => ({
        ...({ userProfile: { id } } as unknown as ProfileSlice & SubscriptionSlice),
        ...createFinanceSlice(set, get, api),
    }));
}

describe('financeSlice.fetchEarnings', () => {
    beforeEach(() => subscribeToEarnings.mockClear());

    it('subscribes as the signed-in account while the profile is still the placeholder', async () => {
        // The shared test setup signs in 'test-uid'.
        await storeWithProfileId('pending').getState().fetchEarnings(period);
        expect(subscribeToEarnings).toHaveBeenCalledWith('test-uid', expect.any(Function), expect.any(Function));
    });

    it('subscribes as the loaded profile', async () => {
        await storeWithProfileId('artist-uid').getState().fetchEarnings(period);
        expect(subscribeToEarnings).toHaveBeenCalledWith('artist-uid', expect.any(Function), expect.any(Function));
    });
});
