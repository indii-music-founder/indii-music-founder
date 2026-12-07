import { randomUUID } from 'node:crypto';
import { getFirestore } from 'firebase-admin/firestore';
import { defineInt } from 'firebase-functions/params';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';
import type { z } from 'zod';
import { GetBenchmarkConsentRequestSchema, GetBenchmarkReportRequestSchema, SetBenchmarkConsentRequestSchema } from '@indii/shared';
import { arcjetKey } from '../config/secrets';
import { validateAppCheckV2 } from '../middleware/appCheck';
import { protectAuthenticatedApiRequest } from '../functions/security/arcjet';
import { requireFoundingArtistAdmin } from '../foundingArtist/admin';
import { buildBenchmarkReport, readBenchmarkConsent, setBenchmarkConsent } from './benchmarks';

/**
 * Callables for benchmarks (BOS plan §6.2). The consent pair serves the
 * signed-in artist's own choice; the report is for verified indii.music
 * administrators only. All require App Check and Arcjet admission.
 */

/** k for every metric; raising it is a deploy-time setting, and the guard never goes below 20. */
const benchmarkMinArtists = defineInt('BENCHMARK_MIN_ARTISTS', { default: 20 });

async function protect(request: CallableRequest<unknown>, uid: string, operation: string): Promise<void> {
    if (!request.rawRequest) return;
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

/** A signed-in, non-anonymous account with a verified email, as for the other owner-facing callables. */
async function admitArtist(request: CallableRequest<unknown>, operation: string): Promise<string> {
    validateAppCheckV2(request);
    const uid = request.auth?.uid;
    if (!uid) throw new HttpsError('unauthenticated', 'Sign in to continue.');
    if (request.auth?.token?.firebase?.sign_in_provider === 'anonymous') {
        throw new HttpsError('permission-denied', 'Anonymous accounts may not perform this operation.');
    }
    if (request.auth?.token?.email_verified === false) throw new HttpsError('permission-denied', 'Verified email is required.');
    await protect(request, uid, operation);
    return uid;
}

function parse<S extends z.ZodTypeAny>(schema: S, data: unknown): z.infer<S> {
    const parsed = schema.safeParse(data);
    if (!parsed.success) throw new HttpsError('invalid-argument', 'The request is malformed.');
    return parsed.data;
}

const options = { timeoutSeconds: 30, memory: '512MiB' as const, enforceAppCheck: false, secrets: [arcjetKey] };

export const getBenchmarkConsentCallable = onCall(options, async request => {
    const uid = await admitArtist(request, 'get-benchmark-consent');
    parse(GetBenchmarkConsentRequestSchema, request.data ?? {});
    return readBenchmarkConsent(getFirestore(), uid);
});

export const setBenchmarkConsentCallable = onCall(options, async request => {
    const uid = await admitArtist(request, 'set-benchmark-consent');
    const { optIn } = parse(SetBenchmarkConsentRequestSchema, request.data);
    return setBenchmarkConsent(getFirestore(), uid, optIn, new Date());
});

export const getBenchmarkReportCallable = onCall({ ...options, timeoutSeconds: 120 }, async request => {
    validateAppCheckV2(request);
    const actor = requireFoundingArtistAdmin(request);
    if (request.auth?.token?.firebase?.sign_in_provider === 'anonymous') {
        throw new HttpsError('permission-denied', 'Anonymous accounts may not perform this operation.');
    }
    await protect(request, actor.uid, 'get-benchmark-report');
    parse(GetBenchmarkReportRequestSchema, request.data ?? {});
    return buildBenchmarkReport(getFirestore(), { now: new Date(), minArtists: benchmarkMinArtists.value() });
});
