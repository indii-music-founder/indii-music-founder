import { doc, onSnapshot } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { ref as storageRef } from 'firebase/storage';
import { db, functions, storage } from '@/services/firebase';
import { COLLECTIONS } from '@/core/config/collections';

export interface VideoJobUpdatePayload {
    status: 'processing' | 'completed' | 'failed';
    videoUrl?: string;
    safety_ratings?: unknown[];
    error?: string;
}

/**
 * Subscribes to live Firestore status updates for a generated video job.
 */
export function subscribeVideoJobStatus(
    jobId: string,
    onUpdate: (data: VideoJobUpdatePayload) => void,
): () => void {
    const jobRef = doc(db, COLLECTIONS.VIDEO.JOBS, jobId);
    return onSnapshot(jobRef, (docSnap) => {
        if (docSnap.exists()) {
            onUpdate(docSnap.data() as VideoJobUpdatePayload);
        }
    });
}

/**
 * Subscribes to live `videoSessions` ingestion status documents.
 */
export function subscribeVideoSessionRecord(
    sessionId: string,
    onData: (candidate: unknown) => void,
    onError: (message: string) => void,
): () => void {
    return onSnapshot(
        doc(db, 'videoSessions', sessionId),
        (snapshot) => {
            onData(snapshot.data());
        },
        (snapshotError) => {
            onError(snapshotError.message);
        },
    );
}

/**
 * Cancels a running video generation job via the `cancelVideoJob` Cloud Function.
 */
export async function cancelVideoGenerationJob(jobId: string): Promise<void> {
    const cancelVideoJob = httpsCallable(functions, 'cancelVideoJob');
    await cancelVideoJob({ jobId });
}

/**
 * Converts a Cloud Storage object path into its canonical `gs://` storage URI string.
 */
export function getCanonicalStorageRefUri(storagePath: string): string {
    return storageRef(storage, storagePath).toString();
}

/**
 * Invokes the `generateOmniRemixV3` Cloud Function with the validated payload.
 */
export async function invokeOmniRemixV3(payload: Record<string, unknown>): Promise<unknown> {
    const generateOmniRemixV3 = httpsCallable(functions, 'generateOmniRemixV3');
    const response = await generateOmniRemixV3(payload);
    return response.data;
}
