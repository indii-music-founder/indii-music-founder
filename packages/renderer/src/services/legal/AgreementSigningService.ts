import { httpsCallable } from 'firebase/functions';
import { functions } from '@/services/firebase';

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

export async function submitAgreementSignature(input: SignAgreementInput): Promise<{ agreementId: string; status: AgreementSignStatus }> {
    const call = httpsCallable<SignAgreementInput, { agreementId: string; status: AgreementSignStatus }>(functions, 'signAgreement');
    return (await call(input)).data;
}

/** Server error codes whose messages are written for the person signing. */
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
