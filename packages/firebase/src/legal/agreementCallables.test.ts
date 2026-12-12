import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    protectAuthenticated: vi.fn(),
    validateAppCheck: vi.fn(),
    buildCollaboratorView: vi.fn(),
}));

vi.mock('firebase-admin/firestore', () => ({
    getFirestore: vi.fn(() => ({ marker: 'firestore' })),
    FieldPath: { documentId: vi.fn(() => '__name__') },
    FieldValue: { serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP') },
    Timestamp: { fromDate: vi.fn((date: Date) => ({ toMillis: () => date.getTime() })) },
}));
vi.mock('firebase-functions/v2/https', () => ({
    onCall: vi.fn((_options: unknown, handler: unknown) => handler),
    HttpsError: class HttpsError extends Error {
        constructor(public code: string, message: string) {
            super(message);
        }
    },
}));
vi.mock('firebase-functions/params', () => ({
    defineString: vi.fn(() => ({ value: vi.fn(() => 'test-param') })),
    defineSecret: vi.fn((name: string) => ({ name, value: vi.fn(() => '') })),
}));
vi.mock('../config/secrets', () => ({ arcjetKey: { name: 'ARCJET_KEY' } }));
vi.mock('../functions/security/arcjet', () => ({ protectAuthenticatedApiRequest: mocks.protectAuthenticated }));
vi.mock('../middleware/appCheck', () => ({ validateAppCheckV2: mocks.validateAppCheck }));
vi.mock('./collaboratorView', () => ({ buildCollaboratorView: mocks.buildCollaboratorView }));

import {
    createSplitSheetAgreementCallable,
    getAgreementForSigningCallable,
    getCollaboratorViewCallable,
    requestAgreementSignaturesCallable,
    signAgreementCallable,
    voidAgreementCallable,
} from './agreementCallables';

const request = (overrides: Record<string, unknown> = {}, data: unknown = {}) => ({
    auth: { uid: 'caller-uid', token: { email_verified: true, firebase: { sign_in_provider: 'password' } } },
    data,
    rawRequest: { method: 'POST', headers: {} },
    ...overrides,
}) as never;

const callables: Array<{ name: string; fn: unknown; data: unknown }> = [
    { name: 'createSplitSheetAgreement', fn: createSplitSheetAgreementCallable, data: { releaseId: 'rel-1', effectiveDate: '2026-12-04' } },
    { name: 'requestAgreementSignatures', fn: requestAgreementSignaturesCallable, data: { agreementId: `agr_${'a'.repeat(40)}` } },
    { name: 'getAgreementForSigning', fn: getAgreementForSigningCallable, data: { token: 'a'.repeat(43) } },
    { name: 'signAgreement', fn: signAgreementCallable, data: { token: 'a'.repeat(43), textHash: 'b'.repeat(64), typedName: 'Ada', consent: true } },
    { name: 'voidAgreement', fn: voidAgreementCallable, data: { agreementId: `agr_${'a'.repeat(40)}` } },
    { name: 'getCollaboratorView', fn: getCollaboratorViewCallable, data: {} },
];

describe('agreement callables admission', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.protectAuthenticated.mockResolvedValue({ allowed: true });
    });

    for (const { name, fn, data } of callables) {
        describe(name, () => {
            const invoke = fn as (req: unknown) => Promise<unknown>;

            it('checks App Check and rejects signed-out callers', async () => {
                await expect(invoke(request({ auth: null }, data))).rejects.toMatchObject({ code: 'unauthenticated' });
                expect(mocks.validateAppCheck).toHaveBeenCalled();
            });
            it('rejects anonymous and unverified accounts', async () => {
                const anonymous = { uid: 'anon', token: { email_verified: true, firebase: { sign_in_provider: 'anonymous' } } };
                const unverified = { uid: 'unverified', token: { email_verified: false, firebase: { sign_in_provider: 'password' } } };
                await expect(invoke(request({ auth: anonymous }, data))).rejects.toMatchObject({ code: 'permission-denied' });
                await expect(invoke(request({ auth: unverified }, data))).rejects.toMatchObject({ code: 'permission-denied' });
            });
            it('maps Arcjet refusals', async () => {
                mocks.protectAuthenticated.mockResolvedValueOnce({ allowed: false, status: 429, message: 'Slow down.' });
                await expect(invoke(request({}, data))).rejects.toMatchObject({ code: 'resource-exhausted' });
                mocks.protectAuthenticated.mockResolvedValueOnce({ allowed: false, status: 403, message: 'Forbidden.' });
                await expect(invoke(request({}, data))).rejects.toMatchObject({ code: 'permission-denied' });
                expect(mocks.protectAuthenticated).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ userId: 'caller-uid', policy: 'verified-free' }));
            });
        });
    }

    describe('requestAgreementSignatures', () => {
        it('accepts only well-formed signer ids when reissuing for some people (ISSUE-1818)', async () => {
            const call = requestAgreementSignaturesCallable as unknown as (req: unknown) => Promise<unknown>;
            const agreementId = `agr_${'a'.repeat(40)}`;
            await expect(call(request({}, { agreementId, signerIds: [] }))).rejects.toMatchObject({ code: 'invalid-argument' });
            await expect(call(request({}, { agreementId, signerIds: ['../users/x'] }))).rejects.toMatchObject({ code: 'invalid-argument' });
            await expect(call(request({}, { agreementId, signerIds: 'sgn_0123456789abcdef' }))).rejects.toMatchObject({ code: 'invalid-argument' });
        });
    });

    describe('getCollaboratorView', () => {
        it('always builds the caller\'s own view and refuses any other field', async () => {
            const view = getCollaboratorViewCallable as unknown as (req: unknown) => Promise<unknown>;
            mocks.buildCollaboratorView.mockResolvedValue({ agreements: [], payouts: [], payoutAccount: 'not_linked', truncated: false });
            const collaborationId = `owner-1_agr_${'c'.repeat(40)}`;
            await view(request({}, { collaborationId }));
            expect(mocks.buildCollaboratorView).toHaveBeenCalledWith({ marker: 'firestore' }, 'caller-uid', { collaborationId });
            await view(request({}, undefined));
            expect(mocks.buildCollaboratorView).toHaveBeenLastCalledWith({ marker: 'firestore' }, 'caller-uid', {});

            await expect(view(request({}, { uid: 'someone-else' }))).rejects.toMatchObject({ code: 'invalid-argument' });
            await expect(view(request({}, { collaborationId: '../users/x' }))).rejects.toMatchObject({ code: 'invalid-argument' });
            expect(mocks.buildCollaboratorView).toHaveBeenCalledTimes(2);
        });
    });
});
