import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    protectAuthenticated: vi.fn(),
    validateAppCheck: vi.fn(),
    readBenchmarkConsent: vi.fn(),
    setBenchmarkConsent: vi.fn(),
    buildBenchmarkReport: vi.fn(),
    minArtists: vi.fn(() => 25),
}));

vi.mock('firebase-admin/firestore', () => ({ getFirestore: vi.fn(() => ({ marker: 'firestore' })) }));
vi.mock('firebase-functions/v2/https', () => ({
    onCall: vi.fn((_options: unknown, handler: unknown) => handler),
    HttpsError: class HttpsError extends Error {
        constructor(public code: string, message: string) {
            super(message);
        }
    },
}));
vi.mock('firebase-functions/params', () => ({
    defineInt: vi.fn(() => ({ value: mocks.minArtists })),
    defineString: vi.fn(() => ({ value: vi.fn(() => 'test-param') })),
    defineSecret: vi.fn((name: string) => ({ name, value: vi.fn(() => '') })),
}));
vi.mock('../config/secrets', () => ({ arcjetKey: { name: 'ARCJET_KEY' } }));
vi.mock('../functions/security/arcjet', () => ({ protectAuthenticatedApiRequest: mocks.protectAuthenticated }));
vi.mock('../middleware/appCheck', () => ({ validateAppCheckV2: mocks.validateAppCheck }));
vi.mock('./benchmarks', () => ({
    readBenchmarkConsent: mocks.readBenchmarkConsent,
    setBenchmarkConsent: mocks.setBenchmarkConsent,
    buildBenchmarkReport: mocks.buildBenchmarkReport,
}));

import {
    getBenchmarkConsentCallable as getConsentCallable,
    getBenchmarkReportCallable as getReportCallable,
    setBenchmarkConsentCallable as setConsentCallable,
} from './benchmarkCallables';

type Invoke = (req: unknown) => Promise<unknown>;
// onCall is mocked to return the handler itself.
const getBenchmarkConsentCallable = getConsentCallable as unknown as Invoke;
const setBenchmarkConsentCallable = setConsentCallable as unknown as Invoke;
const getBenchmarkReportCallable = getReportCallable as unknown as Invoke;
const artist = { uid: 'artist-uid', token: { email: 'artist@example.com', email_verified: true, firebase: { sign_in_provider: 'password' } } };
const staff = { uid: 'staff-uid', token: { email: 'ops@indii.music', email_verified: true, firebase: { sign_in_provider: 'password' } } };
const request = (auth: unknown, data: unknown = {}) => ({ auth, data, rawRequest: { method: 'POST', headers: {} } }) as never;

describe('benchmark callables admission', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.protectAuthenticated.mockResolvedValue({ allowed: true });
    });

    const all: Array<{ name: string; fn: unknown; data: unknown; auth: typeof artist }> = [
        { name: 'getBenchmarkConsent', fn: getBenchmarkConsentCallable, data: {}, auth: artist },
        { name: 'setBenchmarkConsent', fn: setBenchmarkConsentCallable, data: { optIn: true }, auth: artist },
        { name: 'getBenchmarkReport', fn: getBenchmarkReportCallable, data: {}, auth: staff },
    ];
    for (const { name, fn, data, auth } of all) {
        describe(name, () => {
            const invoke = fn as Invoke;
            it('checks App Check and rejects signed-out and anonymous callers', async () => {
                await expect(invoke(request(null, data))).rejects.toMatchObject({ code: 'unauthenticated' });
                expect(mocks.validateAppCheck).toHaveBeenCalled();
                const anonymous = { ...auth, token: { ...auth.token, firebase: { sign_in_provider: 'anonymous' } } };
                await expect(invoke(request(anonymous, data))).rejects.toMatchObject({ code: 'permission-denied' });
            });
            it('rejects unverified email and maps Arcjet refusals', async () => {
                await expect(invoke(request({ ...auth, token: { ...auth.token, email_verified: false } }, data))).rejects.toMatchObject({ code: 'permission-denied' });
                mocks.protectAuthenticated.mockResolvedValueOnce({ allowed: false, status: 429, message: 'Slow down.' });
                await expect(invoke(request(auth, data))).rejects.toMatchObject({ code: 'resource-exhausted' });
            });
            it('rejects unexpected input', async () => {
                await expect(invoke(request(auth, { ...(data as object), extra: true }))).rejects.toMatchObject({ code: 'invalid-argument' });
            });
        });
    }

    it('reads and writes only the caller’s own consent', async () => {
        mocks.readBenchmarkConsent.mockResolvedValue({ optedIn: false });
        mocks.setBenchmarkConsent.mockResolvedValue({ optedIn: true });

        await expect(getBenchmarkConsentCallable(request(artist))).resolves.toEqual({ optedIn: false });
        expect(mocks.readBenchmarkConsent).toHaveBeenCalledWith({ marker: 'firestore' }, 'artist-uid');

        await expect(setBenchmarkConsentCallable(request(artist, { optIn: true }))).resolves.toEqual({ optedIn: true });
        expect(mocks.setBenchmarkConsent).toHaveBeenCalledWith({ marker: 'firestore' }, 'artist-uid', true, expect.any(Date));
        await expect(setBenchmarkConsentCallable(request(artist, { optIn: 'yes' }))).rejects.toMatchObject({ code: 'invalid-argument' });
    });

    it('serves the report to indii.music administrators only, with the configured k', async () => {
        mocks.buildBenchmarkReport.mockResolvedValue({ metrics: [] });

        await expect(getBenchmarkReportCallable(request(artist))).rejects.toMatchObject({ code: 'permission-denied' });
        expect(mocks.buildBenchmarkReport).not.toHaveBeenCalled();

        await expect(getBenchmarkReportCallable(request(staff))).resolves.toEqual({ metrics: [] });
        expect(mocks.buildBenchmarkReport).toHaveBeenCalledWith({ marker: 'firestore' }, { now: expect.any(Date), minArtists: 25 });
    });
});
