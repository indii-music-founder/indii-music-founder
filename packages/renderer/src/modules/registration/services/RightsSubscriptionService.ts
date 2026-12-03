import {
    collection,
    doc,
    limit,
    onSnapshot,
    orderBy,
    query,
    where,
    type DocumentData,
    type Query,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/services/firebase';
import type { CwrWorkOutcome } from '@indii/shared';

export interface RightsCwrBatchSummary {
    id: string;
    filename: string;
    checksum: string;
    state: string;
}

export interface RightsCwrDecisionSummary {
    id: string;
    workId: string;
    status: string;
    outcome: string;
    source: string;
    revision: number;
    sender: string;
    messages: string[];
}

export interface CatalogMasterAdminEntry {
    id: string;
    data: Record<string, unknown>;
}

function subscribeQueryDocs<T>(
    q: Query<DocumentData>,
    mapDoc: (id: string, data: Record<string, unknown>) => T,
    onData: (items: T[]) => void,
    onError: () => void,
): () => void {
    return onSnapshot(
        q,
        (snapshot) => {
            onData(snapshot.docs.map((docSnap) => mapDoc(docSnap.id, docSnap.data() as Record<string, unknown>)));
        },
        () => {
            onError();
        },
    );
}

/**
 * Subscribes to server-owned locked master catalog records eligible for public/private visibility toggles.
 */
export function subscribeCatalogVisibilityRecords(
    userId: string,
    onRecords: (records: CatalogMasterAdminEntry[]) => void,
    onError: () => void,
): () => void {
    const q = query(
        collection(db, 'users', userId, 'master_admin'),
        where('lifecycle', 'in', ['ADMIN_LOCKED', 'DISTRIBUTION_READY']),
        limit(51),
    );
    return subscribeQueryDocs(
        q,
        (id, data) => ({ id, data }),
        onRecords,
        onError,
    );
}

/**
 * Updates a master record's catalog visibility via the `setCatalogVisibility` Cloud Function.
 */
export async function updateCatalogVisibilitySetting(
    masterHash: string,
    visibility: 'private' | 'public',
): Promise<void> {
    if (!functions) {
        throw new Error('Catalog visibility is unavailable.');
    }
    const change = httpsCallable<{ masterHash: string; visibility: 'private' | 'public' }, unknown>(
        functions,
        'setCatalogVisibility',
    );
    await change({ masterHash, visibility });
}

/**
 * Subscribes to saved rights cases and filing evidence for `userId`.
 */
export function subscribeRightsFilingWorkspaces<
    TCase = { id: string } & Record<string, unknown>,
    TFiling = { id: string } & Record<string, unknown>,
>(
    userId: string,
    handlers: {
        onCases: (cases: TCase[]) => void;
        onFilings: (filings: TFiling[]) => void;
        onConsent: (consent: { exists: boolean; data: Record<string, unknown> | undefined }) => void;
        onCasesError: () => void;
        onFilingsError: () => void;
        onConsentError: () => void;
    },
): () => void {
    const unsubCases = subscribeQueryDocs(
        collection(db, 'users', userId, 'rightsCases'),
        (id, data) => ({ id, ...data } as TCase),
        handlers.onCases,
        handlers.onCasesError,
    );

    const unsubFilings = subscribeQueryDocs(
        collection(db, 'users', userId, 'rightsFilings'),
        (id, data) => ({ id, ...data } as TFiling),
        handlers.onFilings,
        handlers.onFilingsError,
    );

    const unsubConsent = onSnapshot(
        doc(db, 'users', userId, 'rightsPortalConsents', 'loc_copyright'),
        (snapshot) => {
            handlers.onConsent({
                exists: snapshot.exists(),
                data: snapshot.data() as Record<string, unknown> | undefined,
            });
        },
        () => {
            handlers.onConsentError();
        },
    );

    return () => {
        unsubCases();
        unsubFilings();
        unsubConsent();
    };
}

/**
 * Subscribes to exported CWR registration batches owned by `userId`.
 */
export function subscribeRightsCwrBatches(
    userId: string,
    onBatches: (batches: RightsCwrBatchSummary[]) => void,
    onError: () => void,
): () => void {
    return subscribeQueryDocs(
        collection(db, 'users', userId, 'rightsCwrBatches'),
        (id, data) => ({
            id,
            filename: String(data.filename),
            checksum: String(data.checksum),
            state: String(data.state),
        }),
        onBatches,
        onError,
    );
}

/**
 * Subscribes to society-reconciled work outcomes, batch acknowledgments, and acknowledgment decisions.
 */
export function subscribeSocietyCwrBatchDetails<TAck extends { id: string }>(
    userId: string,
    activeRecipient: string,
    activeBatchId: string,
    handlers: {
        onOutcomes: (outcomes: CwrWorkOutcome[]) => void;
        onAckEvidence: (evidence: TAck[]) => void;
        onDecisions: (decisions: RightsCwrDecisionSummary[]) => void;
        onOutcomesError: () => void;
        onAckEvidenceError: () => void;
        onDecisionsError: () => void;
    },
): () => void {
    const stopOutcomes = subscribeQueryDocs(
        query(
            collection(db, 'users', userId, 'rightsSocietyOutcomes'),
            where('recipient', '==', activeRecipient),
            limit(500),
        ),
        (_id, data) => data as unknown as CwrWorkOutcome,
        handlers.onOutcomes,
        handlers.onOutcomesError,
    );

    const stopEvidence = subscribeQueryDocs(
        query(collection(db, 'users', userId, 'rightsCwrBatches', activeBatchId, 'acknowledgments'), limit(100)),
        (id, data) => ({ ...data, id } as TAck),
        handlers.onAckEvidence,
        handlers.onAckEvidenceError,
    );

    const stopDecisions = subscribeQueryDocs(
        query(
            collection(db, 'users', userId, 'rightsCwrBatches', activeBatchId, 'decisions'),
            orderBy('importedAt', 'desc'),
            limit(100),
        ),
        (id, data) => ({
            id,
            workId: String(data.workId),
            status: String(data.status),
            outcome: String(data.outcome ?? 'review_required'),
            source: String(data.source),
            revision: Number(data.revision),
            sender: String(data.sender),
            messages: Array.isArray(data.messages) ? (data.messages as string[]) : [],
        }),
        handlers.onDecisions,
        handlers.onDecisionsError,
    );

    return () => {
        stopOutcomes();
        stopEvidence();
        stopDecisions();
    };
}
