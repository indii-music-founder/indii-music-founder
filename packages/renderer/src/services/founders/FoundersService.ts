import { doc, getDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/services/firebase';
import { parsePublicFounders, type PublicFounderRecord } from '@shared/founders/publicFounderRecord';

/** The public page that lists every founder and recomputes each hash in the browser. */
export const PUBLIC_FOUNDERS_URL = 'https://indii.music/founders';

export interface FounderData {
    seat: number;
    name: string;
    joinedAt: string;
    verificationHash: string;
    agreementVersion: string;
}

export interface FoundersSummary {
    /** Founders recorded so far (written by activation and card payment). */
    count?: number;
}

export interface ReleaseDownloadUrlResponse {
    success: boolean;
    url?: string;
    message?: string;
}

/**
 * Fetch public founder cohort summary metadata (`founders_meta/summary`).
 */
export async function fetchFoundersSummary(): Promise<FoundersSummary | null> {
    const snap = await getDoc(doc(db, 'founders_meta', 'summary'));
    if (!snap.exists()) return null;
    return snap.data() as FoundersSummary;
}

/**
 * Fetch the public founder record (`founders_meta/summary.founders`): seat,
 * name, join time, agreement version and verification hash, in seat order.
 */
export async function fetchPublicFounders(): Promise<PublicFounderRecord[]> {
    const snap = await getDoc(doc(db, 'founders_meta', 'summary'));
    return snap.exists() ? parsePublicFounders(snap.data()) : [];
}

/**
 * Fetch a user's founder seat record (`founders/{uid}`).
 */
export async function fetchFounderRecord(uid: string): Promise<FounderData | null> {
    const snap = await getDoc(doc(db, 'founders', uid));
    if (!snap.exists()) return null;
    return snap.data() as FounderData;
}

/**
 * Request a signed desktop release installer download URL for the given platform.
 */
export async function requestReleaseDownloadUrl(
    platform: 'mac' | 'windows',
): Promise<ReleaseDownloadUrlResponse> {
    const generateDownloadUrl = httpsCallable<{ platform: 'mac' | 'windows' }, ReleaseDownloadUrlResponse>(
        functions,
        'generateReleaseDownloadUrl',
    );
    const result = await generateDownloadUrl({ platform });
    return result.data;
}
