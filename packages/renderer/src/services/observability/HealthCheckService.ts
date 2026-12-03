import { collection, getDocs, limit, query } from 'firebase/firestore';
import { db } from '@/services/firebase';

/**
 * Verify Firestore connectivity with a bounded single-document read against `_health_check`.
 */
export async function pingFirestoreHealth(): Promise<void> {
    const q = query(collection(db, '_health_check'), limit(1));
    await getDocs(q);
}
