import { collection, limit, onSnapshot, orderBy, query, Timestamp, where } from 'firebase/firestore';
import { db } from '@/services/firebase';

export interface RawAuditLogDoc {
    id: string;
    data: Record<string, unknown>;
}

/**
 * Normalize a Firestore Timestamp, Date, string, or numeric epoch into an ISO-8601 string.
 */
export function normalizeAuditTimestamp(value: unknown): string {
    if (value instanceof Timestamp) return value.toDate().toISOString();
    if (value instanceof Date) return value.toISOString();
    if (typeof value === 'string' || typeof value === 'number') {
        const date = new Date(value);
        if (!Number.isNaN(date.getTime())) return date.toISOString();
    }
    return '';
}

/**
 * Format a Firestore Timestamp or string into a compact `YYYY-MM-DD HH:mm:ss` timestamp string.
 */
export function formatCompactAuditTimestamp(value: unknown): string {
    if (value instanceof Timestamp) {
        return value.toDate().toISOString().replace('T', ' ').slice(0, 19);
    }
    return typeof value === 'string' ? value : '';
}

/**
 * Subscribe to the signed-in owner's immutable `audit_logs` records ordered newest-first.
 */
export function subscribeToAuditLogs(
    userId: string,
    options: { maxEntries: number },
    onDocs: (docs: RawAuditLogDoc[]) => void,
    onError?: (error: Error) => void,
): () => void {
    // Firestore rules permit account owners to read only their own global
    // audit records, so the ownership predicate must be part of the query.
    const q = query(
        collection(db, 'audit_logs'),
        where('userId', '==', userId),
        orderBy('timestamp', 'desc'),
        limit(options.maxEntries),
    );

    return onSnapshot(
        q,
        (snapshot) => {
            const docs = snapshot.docs.map((snap) => ({
                id: snap.id,
                data: snap.data() as Record<string, unknown>,
            }));
            onDocs(docs);
        },
        onError,
    );
}
