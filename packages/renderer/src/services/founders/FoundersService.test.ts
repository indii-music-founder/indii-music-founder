import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    doc: vi.fn((_db: unknown, collectionName: string, docId: string) => `${collectionName}/${docId}`),
    getDoc: vi.fn(),
    callableFn: vi.fn(),
    httpsCallable: vi.fn(),
}));

vi.mock('@/services/firebase', () => ({
    db: 'mock-db',
    functions: 'mock-functions',
}));

vi.mock('firebase/firestore', () => ({
    doc: mocks.doc,
    getDoc: mocks.getDoc,
}));

vi.mock('firebase/functions', () => ({
    httpsCallable: mocks.httpsCallable,
}));

import {
    fetchFounderRecord,
    fetchFoundersSummary,
    requestReleaseDownloadUrl,
} from '@/services/founders/FoundersService';

describe('FoundersService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.httpsCallable.mockReturnValue(mocks.callableFn);
    });

    it('fetches founders cohort summary and returns null when missing', async () => {
        mocks.getDoc.mockResolvedValueOnce({
            exists: () => true,
            data: () => ({ remainingSeats: 7 }),
        });
        expect(await fetchFoundersSummary()).toEqual({ remainingSeats: 7 });
        expect(mocks.doc).toHaveBeenCalledWith('mock-db', 'founders_meta', 'summary');

        mocks.getDoc.mockResolvedValueOnce({ exists: () => false });
        expect(await fetchFoundersSummary()).toBeNull();
    });

    it('fetches a founder seat record by uid', async () => {
        const founder = {
            seat: 3,
            name: 'William Roberts',
            joinedAt: '2026-01-01T00:00:00Z',
            verificationHash: 'abc123',
            agreementVersion: '1.0.0',
        };
        mocks.getDoc.mockResolvedValueOnce({
            exists: () => true,
            data: () => founder,
        });

        expect(await fetchFounderRecord('uid-3')).toEqual(founder);
        expect(mocks.doc).toHaveBeenCalledWith('mock-db', 'founders', 'uid-3');
    });

    it('invokes generateReleaseDownloadUrl callable for the requested platform', async () => {
        mocks.callableFn.mockResolvedValue({
            data: { success: true, url: 'https://downloads.example/indii.dmg' },
        });

        const res = await requestReleaseDownloadUrl('mac');

        expect(mocks.httpsCallable).toHaveBeenCalledWith('mock-functions', 'generateReleaseDownloadUrl');
        expect(mocks.callableFn).toHaveBeenCalledWith({ platform: 'mac' });
        expect(res).toEqual({ success: true, url: 'https://downloads.example/indii.dmg' });
    });
});
