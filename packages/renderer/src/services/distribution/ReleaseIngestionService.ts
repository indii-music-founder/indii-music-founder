import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/services/firebase';
import { buildReleaseCatalogRecord } from '@/modules/distribution/releaseCatalogRecord';

export type ReleaseArtworkConformanceStatus = 'compliant' | 'non_compliant' | 'unknown';
export type ReleaseCatalogInput = Parameters<typeof buildReleaseCatalogRecord>[0];

/**
 * Persists an initial proprietary ingestion release record prior to server artwork audit.
 */
export async function savePendingReleaseRecord(
    releaseId: string,
    input: ReleaseCatalogInput,
): Promise<void> {
    const releaseRef = doc(db, 'proprietaryIngestionReleases', releaseId);
    await setDoc(releaseRef, {
        ...buildReleaseCatalogRecord(input),
        status: 'cover_art_audit_pending',
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
    });
}

/**
 * Audits release artwork conformance on the backend prior to delivery.
 */
export async function auditReleaseArtworkForDelivery(
    releaseId: string,
): Promise<{ status: ReleaseArtworkConformanceStatus }> {
    const audit = httpsCallable<{ releaseId: string }, { status: ReleaseArtworkConformanceStatus }>(
        functions,
        'auditReleaseArtworkForDelivery',
    );
    const audited = await audit({ releaseId });
    return audited.data;
}

/**
 * Updates the ingestion status of a saved release record.
 */
export async function updateReleaseIngestionStatus(
    releaseId: string,
    status: 'cover_art_audit_failed' | 'ready_for_desktop_delivery',
): Promise<void> {
    const releaseRef = doc(db, 'proprietaryIngestionReleases', releaseId);
    await setDoc(
        releaseRef,
        {
            status,
            updatedAt: serverTimestamp(),
        },
        { merge: true },
    );
}
