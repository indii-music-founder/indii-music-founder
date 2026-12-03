import {
    addDoc,
    collection,
    doc,
    onSnapshot,
    orderBy,
    query,
    serverTimestamp,
    setDoc,
    updateDoc,
    where,
} from 'firebase/firestore';
import { auth, db } from '@/services/firebase';
import type { NormalizedStatementReport } from '@indii/shared';

export interface LabelDealRecord {
    id: string;
    label: string;
    advanceAmount: number;
    recoupedAmount: number;
    dealDate: string;
    notes?: string;
    userId: string;
    createdAt: unknown;
}

export type NewLabelDealInput = Omit<LabelDealRecord, 'id' | 'userId' | 'createdAt'>;

/**
 * Returns the authenticated user's UID when available for finance tracking views.
 */
export function getAuthenticatedFinanceUserId(): string | undefined {
    return auth.currentUser?.uid;
}

/**
 * Persists a locally booked statement report into the `earnings_reports` Firestore collection.
 */
export async function persistBookedEarningsReport(
    statementId: string,
    report: NormalizedStatementReport,
): Promise<void> {
    const user = auth.currentUser;
    if (!user || !db) return;

    const docRef = doc(db, 'earnings_reports', statementId);
    await setDoc(
        docRef,
        {
            userId: user.uid,
            statementId,
            formatId: report.formatId,
            reportingEntity: report.reportingEntity,
            currency: report.currency,
            totalGrossRevenue: report.totalGrossRevenue,
            totalNetRevenue: report.totalNetRevenue,
            totalDistributorFees: report.totalDistributorFees,
            totalTransactions: report.transactions.length,
            periodStart: report.periodStart ?? null,
            periodEnd: report.periodEnd ?? null,
            provenance: report.provenance,
            bookedAt: serverTimestamp(),
            status: 'booked',
        },
        { merge: true },
    );
}

/**
 * Subscribes to label deals owned by `userId`, ordered newest first.
 */
export function subscribeToLabelDeals(
    userId: string,
    onDeals: (deals: LabelDealRecord[]) => void,
    onError: () => void,
): () => void {
    const dealsQuery = query(
        collection(db, 'label_deals'),
        where('userId', '==', userId),
        orderBy('createdAt', 'desc'),
    );

    return onSnapshot(
        dealsQuery,
        (snap) => {
            onDeals(snap.docs.map((docSnap) => ({ id: docSnap.id, ...docSnap.data() } as LabelDealRecord)));
        },
        () => {
            onError();
        },
    );
}

/**
 * Creates a new label deal document for `userId`.
 */
export async function createLabelDeal(userId: string, input: NewLabelDealInput): Promise<void> {
    const { notes, ...requiredData } = input;
    await addDoc(collection(db, 'label_deals'), {
        ...requiredData,
        ...(notes ? { notes } : {}),
        userId,
        createdAt: serverTimestamp(),
    });
}

/**
 * Updates the recouped balance for an existing label deal, rounded to cents.
 */
export async function updateLabelDealRecouped(dealId: string, amount: number): Promise<void> {
    await updateDoc(doc(db, 'label_deals', dealId), {
        recoupedAmount: Math.round(amount * 100) / 100,
    });
}
