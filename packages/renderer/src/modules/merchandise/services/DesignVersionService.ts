import {
    collection,
    deleteDoc,
    doc,
    getDocs,
    orderBy,
    query,
    Timestamp,
    where,
} from 'firebase/firestore';
import { db } from '@/services/firebase';

export interface MerchDesignVersion {
    id: string;
    name: string;
    canvasJSON: string;
    thumbnail: string;
    lastModified: Date;
    createdAt: Date;
}

interface FirestoreTimestampLike {
    toMillis?: () => number;
    toDate?: () => Date;
    seconds?: number;
    nanoseconds?: number;
}

/**
 * Normalizes Firestore Timestamp, Date, or epoch-like values to epoch milliseconds for comparisons.
 */
export function toDesignTimestampMillis(value: unknown): number | null {
    if (!value) return null;
    if (value instanceof Date) return value.getTime();
    if (typeof value === 'object') {
        const candidate = value as FirestoreTimestampLike;
        if (typeof candidate.toMillis === 'function') {
            return candidate.toMillis();
        }
        if (typeof candidate.seconds === 'number') {
            return candidate.seconds * 1000 + Math.floor((candidate.nanoseconds ?? 0) / 1_000_000);
        }
    }
    return null;
}

function toDesignDate(raw: unknown): Date {
    if (raw instanceof Timestamp) {
        return typeof raw.toDate === 'function' ? raw.toDate() : new Date(raw as unknown as string);
    }
    if (raw && typeof raw === 'object' && typeof (raw as FirestoreTimestampLike).toDate === 'function') {
        return (raw as { toDate: () => Date }).toDate();
    }
    return new Date(raw as string | number | Date);
}

/**
 * Fetches saved merch design versions owned by `userId`, ordered newest first.
 */
export async function fetchUserDesignVersions(userId: string): Promise<MerchDesignVersion[]> {
    const q = query(
        collection(db, 'designs'),
        where('userId', '==', userId),
        orderBy('lastModified', 'desc'),
    );

    const snapshot = await getDocs(q);
    const loaded: MerchDesignVersion[] = [];

    snapshot.forEach((docSnap) => {
        const data = docSnap.data();
        loaded.push({
            id: docSnap.id,
            name: data.name || 'Untitled Design',
            canvasJSON: data.canvasJSON || '{}',
            thumbnail: data.thumbnail || '',
            lastModified: toDesignDate(data.lastModified),
            createdAt: toDesignDate(data.createdAt || data.lastModified),
        });
    });

    return loaded;
}

/**
 * Deletes a saved merch design version by document ID.
 */
export async function deleteUserDesignVersion(versionId: string): Promise<void> {
    await deleteDoc(doc(db, 'designs', versionId));
}
