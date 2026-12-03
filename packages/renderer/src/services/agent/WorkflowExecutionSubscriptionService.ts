import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import type { WorkflowExecution } from '@indii/shared';
import { auth, db } from '@/services/firebase';
import { parseWorkflowHistoryRecord } from '@/services/agent/WorkflowHistory';

export interface WorkflowExecutionSnapshotResult {
    records: WorkflowExecution[];
    truncated: boolean;
    serverConfirmed: boolean;
}

/**
 * Subscribe to saved workflow execution history for the signed-in owner and project.
 */
export function subscribeToWorkflowExecutions(
    userId: string,
    projectId: string,
    limitCount: number,
    onUpdate: (result: WorkflowExecutionSnapshotResult) => void,
    onError: () => void,
): () => void {
    if (auth.currentUser?.uid !== userId) {
        onError();
        return () => {};
    }

    const q = query(
        collection(db, 'users', userId, 'workflowExecutions'),
        where('sessionId', '==', projectId),
        orderBy('updatedAt', 'desc'),
        limit(limitCount + 1),
    );

    return onSnapshot(
        q,
        { includeMetadataChanges: true },
        (snapshot) => {
            try {
                if (auth.currentUser?.uid !== userId) {
                    throw new Error('Workflow owner changed.');
                }
                const records = snapshot.docs
                    .slice(0, limitCount)
                    .map((snap) => parseWorkflowHistoryRecord(userId, projectId, snap.id, snap.data()));
                onUpdate({
                    records: records.sort((a, b) => b.updatedAt - a.updatedAt),
                    truncated: snapshot.size > limitCount,
                    serverConfirmed: !snapshot.metadata.fromCache && !snapshot.metadata.hasPendingWrites,
                });
            } catch {
                onError();
            }
        },
        onError,
    );
}
