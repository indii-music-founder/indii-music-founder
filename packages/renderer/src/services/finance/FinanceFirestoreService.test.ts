import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
    createLabelDeal,
    getAuthenticatedFinanceUserId,
    subscribeToLabelDeals,
    updateLabelDealRecouped,
} from '@/services/finance/FinanceFirestoreService';

const mocks = vi.hoisted(() => ({
    collection: vi.fn((_db, name: string) => ({ collectionName: name })),
    doc: vi.fn((_db, col: string, id: string) => ({ path: `${col}/${id}` })),
    query: vi.fn((...args: unknown[]) => ({ queryArgs: args })),
    where: vi.fn((field: string, op: string, val: unknown) => ({ field, op, val })),
    orderBy: vi.fn((field: string, dir: string) => ({ field, dir })),
    onSnapshot: vi.fn(),
    addDoc: vi.fn(),
    updateDoc: vi.fn(),
    setDoc: vi.fn(),
    serverTimestamp: vi.fn(() => 'mock-ts'),
    currentUid: 'user-fin-1' as string | undefined,
}));

vi.mock('@/services/firebase', () => ({
    db: {},
    get auth() {
        return { currentUser: mocks.currentUid ? { uid: mocks.currentUid } : null };
    },
}));

vi.mock('firebase/firestore', () => ({
    collection: mocks.collection,
    doc: mocks.doc,
    query: mocks.query,
    where: mocks.where,
    orderBy: mocks.orderBy,
    onSnapshot: mocks.onSnapshot,
    addDoc: mocks.addDoc,
    updateDoc: mocks.updateDoc,
    setDoc: mocks.setDoc,
    serverTimestamp: mocks.serverTimestamp,
}));

describe('FinanceFirestoreService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.currentUid = 'user-fin-1';
    });

    it('reads the current finance user UID safely', () => {
        expect(getAuthenticatedFinanceUserId()).toBe('user-fin-1');
        mocks.currentUid = undefined;
        expect(getAuthenticatedFinanceUserId()).toBeUndefined();
    });

    it('creates label deals omitting undefined optional notes and rounds recouped amounts to cents', async () => {
        mocks.addDoc.mockResolvedValue({ id: 'deal-new' });
        mocks.updateDoc.mockResolvedValue(undefined);

        await createLabelDeal('user-fin-1', {
            label: 'Indie Records',
            advanceAmount: 25000,
            recoupedAmount: 0,
            dealDate: '2026-04-01',
        });

        expect(mocks.addDoc).toHaveBeenCalledWith(
            { collectionName: 'label_deals' },
            expect.objectContaining({
                label: 'Indie Records',
                advanceAmount: 25000,
                recoupedAmount: 0,
                userId: 'user-fin-1',
                createdAt: 'mock-ts',
            }),
        );
        expect(mocks.addDoc.mock.calls[0]![1]).not.toHaveProperty('notes');

        await updateLabelDealRecouped('deal-new', 1234.567);
        expect(mocks.updateDoc).toHaveBeenCalledWith(
            { path: 'label_deals/deal-new' },
            { recoupedAmount: 1234.57 },
        );
    });

    it('subscribes to user label deals ordered newest first and forwards snapshot errors', () => {
        const unsub = vi.fn();
        mocks.onSnapshot.mockReturnValue(unsub);
        const onDeals = vi.fn();
        const onError = vi.fn();

        const returnedUnsub = subscribeToLabelDeals('user-fin-1', onDeals, onError);

        expect(mocks.where).toHaveBeenCalledWith('userId', '==', 'user-fin-1');
        expect(mocks.orderBy).toHaveBeenCalledWith('createdAt', 'desc');
        expect(returnedUnsub).toBe(unsub);

        const [, cb, errCb] = mocks.onSnapshot.mock.calls[0]!;
        cb({
            docs: [{ id: 'deal-1', data: () => ({ label: 'Label One', advanceAmount: 5000, recoupedAmount: 1000 }) }],
        });
        expect(onDeals).toHaveBeenCalledWith([
            expect.objectContaining({ id: 'deal-1', label: 'Label One', advanceAmount: 5000 }),
        ]);

        errCb();
        expect(onError).toHaveBeenCalledTimes(1);
    });
});
