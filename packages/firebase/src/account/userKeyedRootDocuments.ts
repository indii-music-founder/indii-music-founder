import { BENCHMARK_CONSENTS_COLLECTION } from '../benchmarks/benchmarks';

/**
 * Root documents keyed by the account's uid that account deletion removes
 * recursively, with every subcollection under them.
 */
export const USER_KEYED_ROOT_COLLECTIONS = [
    'users',
    'registrations',
    // Benchmark consent and its history name the account and keep it counted as opted in.
    BENCHMARK_CONSENTS_COLLECTION,
] as const;

export function userKeyedRootDocuments(
    db: Pick<FirebaseFirestore.Firestore, 'collection'>,
    uid: string,
): FirebaseFirestore.DocumentReference[] {
    return USER_KEYED_ROOT_COLLECTIONS.map(collection => db.collection(collection).doc(uid));
}
