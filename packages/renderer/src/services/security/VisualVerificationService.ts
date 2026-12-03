import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { db } from '@/services/firebase';

export interface VisualVerificationRecord {
    id: string;
    traceId: string;
    passed: boolean;
    attemptNumber: number;
    score: {
        subjectMatch: number;
        sceneMatch: number;
        moodMatch: number;
        technicalAdherence: number;
        overallPass: boolean;
        gapsFound: string;
    } | null;
    createdAt: { toDate?: () => Date } | string | number | Date;
}

/**
 * Subscribe to recent visual verification records for a signed-in user.
 */
export function subscribeToVisualVerifications(
    uid: string,
    maxCount: number,
    onData: (records: VisualVerificationRecord[]) => void,
    onError?: (error: Error) => void,
): () => void {
    const q = query(
        collection(db, 'users', uid, 'visualVerifications'),
        orderBy('createdAt', 'desc'),
        limit(maxCount),
    );
    return onSnapshot(
        q,
        (snapshot) => {
            const data = snapshot.docs.map((snap) => ({
                id: snap.id,
                ...snap.data(),
            })) as VisualVerificationRecord[];
            onData(data);
        },
        onError,
    );
}
