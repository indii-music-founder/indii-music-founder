import { randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import { z } from 'zod';
import { CollaboratorViewRequestSchema } from '@indii/shared';
import { arcjetKey } from '../config/secrets';
import { validateAppCheckV2 } from '../middleware/appCheck';
import { protectAuthenticatedApiRequest } from '../functions/security/arcjet';
import {
    createSplitSheetAgreement,
    defaultNewToken,
    getAgreementForSigning,
    requestAgreementSignatures,
    signAgreement,
    voidAgreement,
    type AgreementDeps,
    type AgreementFirestore,
} from './agreements';
import { buildCollaboratorView } from './collaboratorView';

/**
 * Callables for in-app agreement signing (BOS plan §3.3) and the collaborator
 * view (§6.1). Each requires App Check, a signed-in non-anonymous account with
 * a verified email, and Arcjet admission, matching the other owner-facing
 * callables.
 */

const AgreementIdSchema = z.string().regex(/^agr_[0-9a-f]{40}$/);
const TokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

const schemas = {
    create: z.object({ releaseId: z.string().trim().min(1).max(200).regex(/^[^/]+$/), effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict(),
    request: z.object({
        agreementId: AgreementIdSchema,
        // Reissue only these people's links; the others keep working (ISSUE-1818).
        signerIds: z.array(z.string().regex(/^sgn_[0-9a-f]{16}$/)).min(1).max(50).optional(),
    }).strict(),
    view: z.object({ token: TokenSchema }).strict(),
    sign: z.object({
        token: TokenSchema,
        textHash: z.string().regex(/^[0-9a-f]{64}$/),
        typedName: z.string().trim().min(1).max(200),
        consent: z.literal(true),
    }).strict(),
    void: z.object({ agreementId: AgreementIdSchema }).strict(),
};

function deps(): AgreementDeps {
    return { firestore: getFirestore() as unknown as AgreementFirestore, now: () => new Date(), newToken: defaultNewToken };
}

async function admit(request: CallableRequest<unknown>, operation: string): Promise<string> {
    validateAppCheckV2(request);
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to continue.');
    if (request.auth?.token?.firebase?.sign_in_provider === 'anonymous') {
        throw new HttpsError('permission-denied', 'Anonymous accounts may not perform this operation.');
    }
    if (request.auth?.token?.email_verified === false) throw new HttpsError('permission-denied', 'Verified email is required.');
    if (request.rawRequest) {
        const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
            userId: uid,
            policy: 'verified-free',
            operationId: `${operation}:${randomUUID()}`,
        });
        if (!protection.allowed) {
            throw new HttpsError(
                protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                protection.message,
            );
        }
    }
    return uid;
}

function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new HttpsError('invalid-argument', 'The request is malformed.');
    return parsed.data;
}

const options = { timeoutSeconds: 30, memory: '512MiB' as const, enforceAppCheck: false, secrets: [arcjetKey] };

export const createSplitSheetAgreementCallable = onCall(options, async request => {
    const uid = await admit(request, 'create-split-sheet-agreement');
    return createSplitSheetAgreement(deps(), uid, parse(schemas.create, request.data));
});

export const requestAgreementSignaturesCallable = onCall(options, async request => {
    const uid = await admit(request, 'request-agreement-signatures');
    return requestAgreementSignatures(deps(), uid, parse(schemas.request, request.data));
});

export const getAgreementForSigningCallable = onCall(options, async request => {
    await admit(request, 'get-agreement-for-signing');
    return getAgreementForSigning(deps(), parse(schemas.view, request.data));
});

export const signAgreementCallable = onCall(options, async request => {
    const uid = await admit(request, 'sign-agreement');
    return signAgreement(deps(), uid, parse(schemas.sign, request.data));
});

export const voidAgreementCallable = onCall(options, async request => {
    const uid = await admit(request, 'void-agreement');
    return voidAgreement(deps(), uid, parse(schemas.void, request.data));
});

/** A collaborator's signed agreements, share lines and payouts (BOS plan §6.1); always the caller's own. */
export const getCollaboratorViewCallable = onCall(options, async request => {
    const uid = await admit(request, 'get-collaborator-view');
    return buildCollaboratorView(getFirestore(), uid, parse(CollaboratorViewRequestSchema, request.data ?? {}));
});
