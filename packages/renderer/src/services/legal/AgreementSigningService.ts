import { collection, getDocs, query, where } from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import { db, functions } from '@/services/firebase';

/**
 * Client for in-app agreement signing (BOS plan §3.3). Thin wrappers over the
 * server callables in `packages/firebase/src/legal/agreementCallables.ts`; the
 * server owns every rule (link validity, text hash, typed name, consent).
 */

export interface AgreementForSigning {
    agreementId: string;
    holderName: string;
    text: string;
    textHash: string;
    expiresAt: string;
}

export type AgreementSignStatus = 'partially_signed' | 'executed';

export interface SignAgreementInput {
    token: string;
    textHash: string;
    typedName: string;
    consent: true;
}

export async function loadAgreementForSigning(token: string): Promise<AgreementForSigning> {
    const call = httpsCallable<{ token: string }, AgreementForSigning>(functions, 'getAgreementForSigning');
    return (await call({ token })).data;
}

/** `collaborationId` is present when the signer is not the sheet's owner (BOS plan §6.1). */
export interface AgreementSignResult {
    agreementId: string;
    status: AgreementSignStatus;
    collaborationId?: string;
}

export async function submitAgreementSignature(input: SignAgreementInput): Promise<AgreementSignResult> {
    const call = httpsCallable<SignAgreementInput, AgreementSignResult>(functions, 'signAgreement');
    return (await call(input)).data;
}

export type AgreementStatus = 'draft' | 'signature_requested' | 'partially_signed' | 'executed' | 'voided';

export interface AgreementSignerSummary {
    signerId: string;
    holderName: string;
    status: 'pending' | 'signed';
    signedAt?: string;
}

export interface AgreementSummary {
    agreementId: string;
    status: AgreementStatus;
    createdAt: string;
    executedAt?: string;
    signers: AgreementSignerSummary[];
}

export interface IssuedSigningLink {
    signerId: string;
    holderName: string;
    token: string;
    expiresAt: string;
}

const STATUSES: readonly AgreementStatus[] = ['draft', 'signature_requested', 'partially_signed', 'executed', 'voided'];

function toSummary(id: string, data: Record<string, unknown>): AgreementSummary | null {
    const status = data['status'];
    if (!STATUSES.includes(status as AgreementStatus) || typeof data['createdAt'] !== 'string') return null;
    const signers = Object.values((data['signers'] ?? {}) as Record<string, Record<string, unknown>>)
        .filter(signer => typeof signer['holderName'] === 'string' && typeof signer['signerId'] === 'string')
        .map(signer => ({
            signerId: String(signer['signerId']),
            holderName: String(signer['holderName']),
            status: signer['status'] === 'signed' ? 'signed' as const : 'pending' as const,
            ...(typeof signer['signedAt'] === 'string' ? { signedAt: signer['signedAt'] } : {}),
        }))
        .sort((a, b) => a.holderName.localeCompare(b.holderName));
    return {
        agreementId: id,
        status: status as AgreementStatus,
        createdAt: data['createdAt'],
        ...(typeof data['executedAt'] === 'string' ? { executedAt: data['executedAt'] } : {}),
        signers,
    };
}

/** The owner's split sheets for one release, newest first (owner read is allowed by rules). */
export async function listReleaseAgreements(ownerUid: string, releaseId: string): Promise<AgreementSummary[]> {
    const snapshot = await getDocs(query(collection(db, 'users', ownerUid, 'agreements'), where('releaseId', '==', releaseId)));
    return snapshot.docs
        .map(document => toSummary(document.id, document.data()))
        .filter((summary): summary is AgreementSummary => summary !== null)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function createReleaseSplitSheet(releaseId: string, effectiveDate: string): Promise<{ agreementId: string; created: boolean; status: AgreementStatus }> {
    const call = httpsCallable<{ releaseId: string; effectiveDate: string }, { agreementId: string; created: boolean; status: AgreementStatus }>(functions, 'createSplitSheetAgreement');
    return (await call({ releaseId, effectiveDate })).data;
}

/**
 * Issues a fresh link for everyone who has not signed, or only for `signerIds`.
 * Each reissued person's earlier link stops working; nobody else's does (ISSUE-1818).
 */
export async function issueSigningLinks(agreementId: string, signerIds?: string[]): Promise<IssuedSigningLink[]> {
    const call = httpsCallable<{ agreementId: string; signerIds?: string[] }, { links: IssuedSigningLink[] }>(functions, 'requestAgreementSignatures');
    return (await call(signerIds ? { agreementId, signerIds } : { agreementId })).data.links;
}

export async function cancelAgreement(agreementId: string): Promise<void> {
    const call = httpsCallable<{ agreementId: string }, unknown>(functions, 'voidAgreement');
    await call({ agreementId });
}

/** Today's date in the owner's own time zone, as the sheet's effective date (YYYY-MM-DD). */
export function localIsoDate(now: Date = new Date()): string {
    const pad = (value: number) => String(value).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** Server error codes whose messages are written for the person using the app. */
const USER_FACING_CODES = new Set([
    'functions/not-found',
    'functions/failed-precondition',
    'functions/invalid-argument',
    'functions/permission-denied',
    'functions/resource-exhausted',
    'functions/unauthenticated',
]);

/** Plain message for a failed signing call; internal errors never leak their text. */
export function signingErrorMessage(error: unknown): string {
    const code = (error as { code?: unknown } | null)?.code;
    const message = (error as { message?: unknown } | null)?.message;
    if (typeof code === 'string' && USER_FACING_CODES.has(code) && typeof message === 'string' && message.trim()) {
        return message;
    }
    return 'Something went wrong on our side. Try again in a minute.';
}
