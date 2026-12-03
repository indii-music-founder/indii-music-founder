import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => {
    class MockTimestamp {
        private readonly iso: string;
        constructor(iso: string) {
            this.iso = iso;
        }
        toDate() {
            return new Date(this.iso);
        }
    }
    return {
        MockTimestamp,
        collection: vi.fn(() => 'audit-collection'),
        where: vi.fn(() => 'owner-filter'),
        orderBy: vi.fn(() => 'timestamp-order'),
        limit: vi.fn(() => 'result-limit'),
        query: vi.fn(() => 'audit-query'),
        onSnapshot: vi.fn(),
        unsubscribe: vi.fn(),
    };
});

vi.mock('@/services/firebase', () => ({
    db: 'firestore-db',
}));

vi.mock('firebase/firestore', () => ({
    collection: mocks.collection,
    where: mocks.where,
    orderBy: mocks.orderBy,
    limit: mocks.limit,
    query: mocks.query,
    onSnapshot: mocks.onSnapshot,
    Timestamp: mocks.MockTimestamp,
}));

import {
    formatCompactAuditTimestamp,
    normalizeAuditTimestamp,
    subscribeToAuditLogs,
} from '@/services/security/AuditLogService';

describe('AuditLogService', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('normalizes Timestamp, Date, string, numeric, and invalid values', () => {
        const ts = new mocks.MockTimestamp('2026-08-15T12:30:45.000Z');
        expect(normalizeAuditTimestamp(ts)).toBe('2026-08-15T12:30:45.000Z');
        expect(normalizeAuditTimestamp(new Date('2026-08-15T00:00:00.000Z'))).toBe('2026-08-15T00:00:00.000Z');
        expect(normalizeAuditTimestamp('2026-08-15T12:00:00Z')).toBe('2026-08-15T12:00:00.000Z');
        expect(normalizeAuditTimestamp(0)).toBe('1970-01-01T00:00:00.000Z');
        expect(normalizeAuditTimestamp('not-a-date')).toBe('');
        expect(normalizeAuditTimestamp(null)).toBe('');
    });

    it('formats compact timestamps cleanly', () => {
        const ts = new mocks.MockTimestamp('2026-08-15T12:30:45.123Z');
        expect(formatCompactAuditTimestamp(ts)).toBe('2026-08-15 12:30:45');
        expect(formatCompactAuditTimestamp('2026-08-15 09:00:00')).toBe('2026-08-15 09:00:00');
        expect(formatCompactAuditTimestamp(undefined)).toBe('');
    });

    it('queries owner-scoped audit logs, forwards docs, and returns unsubscribe handle', () => {
        const onDocs = vi.fn();
        const onError = vi.fn();
        mocks.onSnapshot.mockImplementation((_q, next) => {
            next({
                docs: [
                    { id: 'log-1', data: () => ({ action: 'tool.run', status: 'success' }) },
                ],
            });
            return mocks.unsubscribe;
        });

        const unsubscribe = subscribeToAuditLogs('user-42', { maxEntries: 50 }, onDocs, onError);

        expect(mocks.collection).toHaveBeenCalledWith('firestore-db', 'audit_logs');
        expect(mocks.where).toHaveBeenCalledWith('userId', '==', 'user-42');
        expect(mocks.orderBy).toHaveBeenCalledWith('timestamp', 'desc');
        expect(mocks.limit).toHaveBeenCalledWith(50);
        expect(onDocs).toHaveBeenCalledWith([
            { id: 'log-1', data: { action: 'tool.run', status: 'success' } },
        ]);
        unsubscribe();
        expect(mocks.unsubscribe).toHaveBeenCalledTimes(1);
    });
});
