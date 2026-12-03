import { collection, getFirestore, onSnapshot, query, where } from 'firebase/firestore';
import { getFunctions, httpsCallable } from 'firebase/functions';

export interface SplitEscrowDocSnapshot {
    id: string;
    data: {
        holdAmountCents?: number;
        status?: string;
        parties?: string[];
        splits?: Record<string, number>;
        signoffs?: Record<string, boolean>;
        stripeAccountIds?: Record<string, string | undefined>;
        trackId?: string;
    };
}

export interface SplitSheetExportCollaborator {
    id: string;
    name: string;
    role: string;
    splitPct: number;
    signed: boolean;
    accountId?: string;
}

/**
 * Subscribes to live split-sheet escrow documents that include `userId` as a party.
 */
export function subscribeToUserSplitEscrows(
    userId: string,
    onSnapshotDoc: (doc: SplitEscrowDocSnapshot | null) => void,
    onError: (error: unknown) => void,
): () => void {
    const db = getFirestore();
    const q = query(collection(db, 'split_escrows'), where('parties', 'array-contains', userId));

    return onSnapshot(
        q,
        (snapshot) => {
            if (!snapshot.empty) {
                const docSnap = snapshot.docs[0]!;
                onSnapshotDoc({
                    id: docSnap.id,
                    data: docSnap.data() as SplitEscrowDocSnapshot['data'],
                });
            } else {
                onSnapshotDoc(null);
            }
        },
        (error) => {
            onError(error);
        },
    );
}

/**
 * Records the current collaborator's signature on a split escrow document.
 */
export async function signSplitEscrow(
    escrowDocId: string,
): Promise<{ success: boolean; message: string }> {
    const functions = getFunctions();
    const signEscrowFn = httpsCallable<{ escrowDocId: string }, { success: boolean; message: string }>(
        functions,
        'signEscrow',
    );
    const result = await signEscrowFn({ escrowDocId });
    return result.data;
}

/**
 * Releases funds held in a fully signed split escrow.
 */
export async function releaseSplitEscrow(
    escrowDocId: string,
): Promise<{ success: boolean; message: string }> {
    const functions = getFunctions();
    const releaseEscrowFn = httpsCallable<{ escrowDocId: string }, { success: boolean; message: string }>(
        functions,
        'releaseEscrow',
    );
    const result = await releaseEscrowFn({ escrowDocId });
    return result.data;
}

/**
 * Exports a formatted split-sheet document via Cloud Functions and returns the signed download URL.
 */
export async function exportSplitSheetDocument(payload: {
    splitSheetId: string;
    releaseTitle: string;
    collaborators: SplitSheetExportCollaborator[];
    totalEscrowAmount?: number;
}): Promise<{ url: string; storagePath: string }> {
    const functions = getFunctions();
    const exportFn = httpsCallable<
        typeof payload,
        { url: string; storagePath: string }
    >(functions, 'exportSplitSheet');
    const result = await exportFn(payload);
    return result.data;
}
