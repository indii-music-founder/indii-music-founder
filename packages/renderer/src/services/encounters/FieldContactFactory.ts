import { Timestamp } from 'firebase/firestore';

/**
 * Creates a Firestore Timestamp representing the current moment for field contact captures.
 */
export function createFieldContactTimestamp(): Timestamp {
    return Timestamp.now();
}
