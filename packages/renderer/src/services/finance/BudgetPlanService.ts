import { collection, doc, getDoc, getDocs, limit, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
    BudgetPlanDocumentSchema,
    ReleaseBudgetActualsSchema,
    type BudgetPlanDocument,
    type ReleaseBudgetActuals,
    type ReleaseBudgetInput,
} from '@indii/shared';
import { db, functions } from '@/services/firebase';

/**
 * Client for pre-release budget plans (BOS plan §5.2). The server saves plans
 * (`saveBudgetPlan`) and is their only writer; this reads them, asks the
 * server to save, and derives the artist's own past per-stream rate from
 * their earnings. Nothing here supplies a default rate.
 */

export type LoadedBudgetPlan =
    | { kind: 'none' }
    | { kind: 'plan'; plan: BudgetPlanDocument }
    /** A stored plan that fails validation is reported, never shown as if it were fine. */
    | { kind: 'invalid' };

export async function getBudgetPlan(ownerUid: string, releaseId: string): Promise<LoadedBudgetPlan> {
    const snapshot = await getDoc(doc(db, 'users', ownerUid, 'budget_plans', releaseId));
    if (!snapshot.exists()) return { kind: 'none' };
    const parsed = BudgetPlanDocumentSchema.safeParse(snapshot.data());
    return parsed.success ? { kind: 'plan', plan: parsed.data } : { kind: 'invalid' };
}

export interface SaveBudgetPlanRequest {
    releaseId: string;
    releaseTitle?: string;
    budget: ReleaseBudgetInput;
    expectedRevision: number;
}

export interface SaveBudgetPlanResponse {
    releaseId: string;
    revision: number;
    changed: boolean;
    summary: BudgetPlanDocument['summary'];
}

export async function saveBudgetPlan(request: SaveBudgetPlanRequest): Promise<SaveBudgetPlanResponse> {
    const call = httpsCallable<SaveBudgetPlanRequest, SaveBudgetPlanResponse>(functions, 'saveBudgetPlan');
    return (await call(request)).data;
}

/** Committed ad spend and earnings for a release the caller owns, read on the server. */
export async function getReleaseBudgetActuals(releaseId: string): Promise<ReleaseBudgetActuals> {
    const call = httpsCallable<{ releaseId: string }, unknown>(functions, 'getReleaseBudgetActuals');
    const parsed = ReleaseBudgetActualsSchema.safeParse((await call({ releaseId })).data);
    if (!parsed.success) throw new Error('The actuals answer failed its check.');
    return parsed.data;
}

/** Earnings records read to derive a past rate; more than this and the rate says it is based on the first ones read. */
const MAX_EARNINGS_RECORDS = 2_000;

export interface HistoricalRate {
    perStreamMicros: number;
    streams: number;
    netMicros: number;
    records: number;
    /** Records still marked as unreviewed uploads. */
    unreviewedRecords: number;
    /** True when there were more records than were read. */
    truncated: boolean;
}

/**
 * The artist's own net revenue per stream across their earnings records,
 * rounded down to a whole micro. Null when there is no positive history to
 * derive a rate from. Records with unusable figures are skipped, not guessed.
 */
export async function getHistoricalPerStreamRate(ownerUid: string): Promise<HistoricalRate | null> {
    const snapshot = await getDocs(query(collection(db, 'earnings'), where('userId', '==', ownerUid), limit(MAX_EARNINGS_RECORDS)));
    let streams = 0n;
    let net = 0n;
    let records = 0;
    let unreviewedRecords = 0;
    snapshot.docs.forEach(docSnap => {
        const data = docSnap.data();
        const recordStreams = data.streams;
        const recordNet = data.netRevenue;
        if (!Number.isSafeInteger(recordStreams) || recordStreams < 0 || typeof recordNet !== 'number' || !Number.isFinite(recordNet)) return;
        // Stored as micros / 1,000,000 by the earnings import; rounding recovers the exact micros.
        const recordNetMicros = Math.round(recordNet * 1_000_000);
        if (!Number.isSafeInteger(recordNetMicros)) return;
        streams += BigInt(recordStreams);
        net += BigInt(recordNetMicros);
        records += 1;
        if (data.reconciliationStatus !== 'reconciled') unreviewedRecords += 1;
    });
    if (streams === 0n || net <= 0n) return null;
    const perStream = net / streams;
    if (perStream < 1n || net > BigInt(Number.MAX_SAFE_INTEGER) || streams > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return {
        perStreamMicros: Number(perStream),
        streams: Number(streams),
        netMicros: Number(net),
        records,
        unreviewedRecords,
        truncated: snapshot.size >= MAX_EARNINGS_RECORDS,
    };
}

const USER_FACING_CODES = new Set([
    'functions/invalid-argument',
    'functions/failed-precondition',
    'functions/permission-denied',
    'functions/resource-exhausted',
    'functions/unauthenticated',
    // The plan changed since it was loaded; the owner needs that message.
    'functions/aborted',
]);

/** Plain message for a failed call; internal error text is never shown. */
export function budgetPlanErrorMessage(error: unknown, fallback = 'The budget could not be saved. Nothing changed. Try again in a minute.'): string {
    const code = (error as { code?: unknown } | null)?.code;
    const message = (error as { message?: unknown } | null)?.message;
    if (typeof code === 'string' && USER_FACING_CODES.has(code) && typeof message === 'string' && message.trim()) return message;
    return fallback;
}
