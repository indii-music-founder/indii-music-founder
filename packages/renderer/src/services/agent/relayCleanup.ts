import { deleteDoc, getDocs, query, where, type CollectionReference, type Timestamp } from 'firebase/firestore';
import { logger } from '@/utils/logger';

/**
 * Delete the old relay commands a client may delete, mirroring firestore.rules:
 * Studio commands and all responses are server-owned. Every refused delete
 * closes the Firestore write stream and holds up the artist's own writes, so
 * this goes one at a time and stops at the first refusal (ISSUE-1730).
 */
export async function deleteClientOwnedCommands(commands: CollectionReference, cutoff: Timestamp): Promise<number> {
    const snap = await getDocs(query(commands, where('createdAt', '<', cutoff)));
    const deletable = snap.docs.filter((d) => (d.data().executionTarget ?? 'cloud') !== 'studio');
    let deleted = 0;
    for (const d of deletable) {
        try {
            await deleteDoc(d.ref);
            deleted++;
        } catch (err: unknown) {
            logger.warn('[RemoteRelay] Cleanup stopped at a refused delete:', err);
            break;
        }
    }
    return deleted;
}
