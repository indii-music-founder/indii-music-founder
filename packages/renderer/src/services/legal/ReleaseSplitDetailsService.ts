import { doc, runTransaction, serverTimestamp } from 'firebase/firestore';
import { resolveSplitSheetFields } from '@indii/shared';
import { auth, db } from '@/services/firebase';
import { getReleaseTitle, PROPRIETARY_RELEASES_COLLECTION } from '@/services/distribution/ReleaseCatalogService';
import { localIsoDate } from '@/services/legal/AgreementSigningService';

export type SplitSection = 'compositionSplits' | 'recordingSplits';
export type SplitRole = 'songwriter' | 'producer' | 'performer' | 'other';
export interface SplitDetail {
    legalName: string;
    role: SplitRole;
    percentage: number;
}

const BEFORE_DELIVERY = new Set([
    'draft', 'metadata_complete', 'assets_uploaded',
    'packaging_failed', 'cover_art_audit_failed', 'ready_for_desktop_delivery',
]);

export function canCompleteReleaseSplits(status: string): boolean {
    return BEFORE_DELIVERY.has(status);
}

export function getReleaseSplitSections(metadata: Record<string, unknown>) {
    const recording = Array.isArray(metadata.recordingSplits) ? metadata.recordingSplits : metadata.splits;
    return {
        compositionSplits: Array.isArray(metadata.compositionSplits) ? metadata.compositionSplits : [],
        recordingSplits: Array.isArray(recording) ? recording : [],
    } as Record<SplitSection, unknown[]>;
}

export function buildMissingSplitPatch(
    metadata: Record<string, unknown>,
    additions: Partial<Record<SplitSection, SplitDetail[]>>,
    date: string,
): Record<string, unknown> {
    const sections = getReleaseSplitSections(metadata);
    const patch: Record<string, unknown> = {};
    for (const section of ['compositionSplits', 'recordingSplits'] as const) {
        const added = additions[section];
        if (!added) continue;
        if (sections[section].length > 0) {
            throw new Error('These splits were added elsewhere. Reopen the editor to see the saved details.');
        }
        patch[`metadata.${section}`] = added;
        sections[section] = added;
    }

    const result = resolveSplitSheetFields({ ...metadata, ...sections }, date);
    if (result.ok === false) throw new Error(result.issues.map(issue => issue.message).join(' '));
    const names = new Map<string, string>();
    for (const row of [...result.fields.composition, ...result.fields.recording]) {
        const key = row.holderName.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();
        const previous = names.get(key);
        if (previous && previous !== row.holderName) throw new Error('Use one spelling of each legal name across both sections.');
        names.set(key, row.holderName);
    }
    return patch;
}

export async function saveMissingReleaseSplits(
    releaseId: string,
    additions: Partial<Record<SplitSection, SplitDetail[]>>,
): Promise<void> {
    const uid = auth.currentUser?.uid;
    if (!uid) throw new Error('Sign in again to save these splits.');
    const reference = doc(db, PROPRIETARY_RELEASES_COLLECTION, releaseId);
    await runTransaction(db, async transaction => {
        const release = (await transaction.get(reference)).data();
        if (!release || release.userId !== uid) throw new Error('Only the release owner can save these splits.');
        if (!canCompleteReleaseSplits(release.status) || release.submittedAt || release.publishedAt) {
            throw new Error('Splits can only be added before delivery.');
        }
        const metadata = release.metadata ?? {};
        const existingTitle = typeof metadata.trackTitle === 'string' ? metadata.trackTitle.trim() : '';
        const trackTitle = existingTitle || getReleaseTitle(release);
        const patch = buildMissingSplitPatch({ ...metadata, trackTitle }, additions, localIsoDate());
        if (!Object.keys(patch).length) return;
        if (!existingTitle && trackTitle) patch['metadata.trackTitle'] = trackTitle;
        transaction.update(reference, { ...patch, updatedAt: serverTimestamp() });
    });
}
