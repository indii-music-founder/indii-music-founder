import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    subscribeCatalogVisibilityRecords,
    subscribeRightsFilingWorkspaces,
    updateCatalogVisibilitySetting,
} from '@/modules/registration/services/RightsSubscriptionService';

const mocks = vi.hoisted(() => ({
    collection: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
    doc: vi.fn((_db, ...segments: string[]) => ({ path: segments.join('/') })),
    query: vi.fn((...args: unknown[]) => ({ queryArgs: args })),
    where: vi.fn((field: string, op: string, val: unknown) => ({ field, op, val })),
    orderBy: vi.fn((field: string, dir: string) => ({ field, dir })),
    limit: vi.fn((n: number) => ({ limit: n })),
    onSnapshot: vi.fn(),
    callableFn: vi.fn(),
    hasFunctions: true,
}));

vi.mock('@/services/firebase', () => ({
    db: {},
    get functions() {
        return mocks.hasFunctions ? {} : null;
    },
}));

vi.mock('firebase/firestore', () => ({
    collection: mocks.collection,
    doc: mocks.doc,
    query: mocks.query,
    where: mocks.where,
    orderBy: mocks.orderBy,
    limit: mocks.limit,
    onSnapshot: mocks.onSnapshot,
}));

vi.mock('firebase/functions', () => ({
    httpsCallable: vi.fn((_fn, name: string) => {
        if (name === 'setCatalogVisibility') return mocks.callableFn;
        throw new Error(`Unexpected callable: ${name}`);
    }),
}));

describe('RightsSubscriptionService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.hasFunctions = true;
    });

    it('subscribes to master_admin catalog visibility records and maps snapshot entries', () => {
        const unsub = vi.fn();
        mocks.onSnapshot.mockReturnValue(unsub);
        const onRecords = vi.fn();
        const onError = vi.fn();

        const stop = subscribeCatalogVisibilityRecords('user-1', onRecords, onError);

        expect(stop).toBe(unsub);
        expect(mocks.collection).toHaveBeenCalledWith({}, 'users', 'user-1', 'master_admin');
        expect(mocks.where).toHaveBeenCalledWith('lifecycle', 'in', ['ADMIN_LOCKED', 'DISTRIBUTION_READY']);
        expect(mocks.limit).toHaveBeenCalledWith(51);

        const [, cb, errCb] = mocks.onSnapshot.mock.calls[0]!;
        cb({
            docs: [{ id: 'abcd1234', data: () => ({ catalogVisibility: 'private' }) }],
        });
        expect(onRecords).toHaveBeenCalledWith([{ id: 'abcd1234', data: { catalogVisibility: 'private' } }]);

        errCb();
        expect(onError).toHaveBeenCalledTimes(1);
    });

    it('calls setCatalogVisibility callable and rejects if functions are uninitialized', async () => {
        mocks.callableFn.mockResolvedValue({ data: { ok: true } });
        await updateCatalogVisibilitySetting('abcd1234', 'public');
        expect(mocks.callableFn).toHaveBeenCalledWith({ masterHash: 'abcd1234', visibility: 'public' });

        mocks.hasFunctions = false;
        await expect(updateCatalogVisibilitySetting('abcd1234', 'private')).rejects.toThrow(
            'Catalog visibility is unavailable.',
        );
    });

    it('unsubscribes all three rights filing workspace listeners together', () => {
        const unsub1 = vi.fn();
        const unsub2 = vi.fn();
        const unsub3 = vi.fn();
        mocks.onSnapshot
            .mockReturnValueOnce(unsub1)
            .mockReturnValueOnce(unsub2)
            .mockReturnValueOnce(unsub3);

        const stop = subscribeRightsFilingWorkspaces('user-1', {
            onCases: vi.fn(),
            onFilings: vi.fn(),
            onConsent: vi.fn(),
            onCasesError: vi.fn(),
            onFilingsError: vi.fn(),
            onConsentError: vi.fn(),
        });

        stop();
        expect(unsub1).toHaveBeenCalledTimes(1);
        expect(unsub2).toHaveBeenCalledTimes(1);
        expect(unsub3).toHaveBeenCalledTimes(1);
    });
});
