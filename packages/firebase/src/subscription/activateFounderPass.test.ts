import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeFirestore } from '../functions/finance/payouts/__tests__/fakeFirestore';

const state = vi.hoisted(() => ({ fake: null as null | ReturnType<typeof import('../functions/finance/payouts/__tests__/fakeFirestore').createFakeFirestore> }));

vi.mock('firebase-admin/firestore', () => ({
    getFirestore: () => state.fake!.firestore,
    FieldValue: { serverTimestamp: () => 'server-time' },
}));
vi.mock('firebase-functions/v2/https', () => ({
    onCall: (_opts: unknown, handler: unknown) => handler,
    HttpsError: class extends Error {
        constructor(public code: string, message: string) { super(message); }
    },
}));
vi.mock('../config/secrets', () => ({ arcjetKey: {} }));
vi.mock('../middleware/appCheck', () => ({ validateAppCheckV2: vi.fn() }));
vi.mock('../functions/security/arcjet', () => ({ protectAuthenticatedApiRequest: vi.fn() }));
vi.mock('../functions/auth/entitlements', () => ({ writeFounderEntitlementGrant: vi.fn() }));

import { activateFounderPass } from './activateFounderPass';

type Handler = (request: unknown) => Promise<{ seat: number; verificationHash: string; joinedAt: string; message: string }>;
const activate = activateFounderPass as unknown as Handler;
const adminRequest = (targetUid: string, displayName: string) => ({
    auth: { uid: 'admin-uid', token: { admin: true, email_verified: true, firebase: { sign_in_provider: 'password' } } },
    data: { targetUid, displayName },
});
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

describe('activateFounderPass', () => {
    const fetchSpy = vi.fn();

    beforeEach(() => {
        state.fake = createFakeFirestore();
        vi.stubGlobal('fetch', fetchSpy);
        fetchSpy.mockReset();
    });
    afterEach(() => vi.unstubAllGlobals());

    it('publishes the hashed public record without the uid, rebuilt from every founder, and calls no outside service', async () => {
        const docs = state.fake!.docs;
        // Seat 1 was backfilled before hashes were published: the summary entry has no hash.
        docs.set('founders/u-one', { seat: 1, name: 'wiil', joinedAt: '2026-08-20T00:00:00.000Z', verificationHash: 'c'.repeat(64), agreementVersion: '1.0.0', uid: 'u-one', activatedBy: 'system' });
        docs.set('founders_meta/summary', { count: 1, founders: [{ seat: 1, name: 'wiil', joinedAt: '2026-08-20T00:00:00.000Z' }] });

        const result = await activate(adminRequest('u-ada', '  Ada Lovelace '));

        expect(result.seat).toBe(2);
        expect(result.verificationHash).toBe(sha(`Ada Lovelace|1.0.0|${result.joinedAt}`));
        expect(result.message).toContain('indii.music/founders');
        expect(fetchSpy).not.toHaveBeenCalled();

        const summary = docs.get('founders_meta/summary')!;
        expect(summary.count).toBe(2);
        expect(summary.founders).toEqual([
            { seat: 1, name: 'wiil', joinedAt: '2026-08-20T00:00:00.000Z', verificationHash: 'c'.repeat(64), agreementVersion: '1.0.0' },
            { seat: 2, name: 'Ada Lovelace', joinedAt: result.joinedAt, verificationHash: result.verificationHash, agreementVersion: '1.0.0' },
        ]);
        expect(JSON.stringify(summary.founders)).not.toContain('u-');
        expect(docs.get('founders/u-ada')).toMatchObject({ seat: 2, uid: 'u-ada', verificationHash: result.verificationHash });
    });

    it('refuses a second activation for the same account and leaves the public record unchanged', async () => {
        await activate(adminRequest('u-ada', 'Ada'));
        const before = JSON.stringify(state.fake!.docs.get('founders_meta/summary'));

        await expect(activate(adminRequest('u-ada', 'Ada again'))).rejects.toMatchObject({ code: 'already-exists' });
        expect(JSON.stringify(state.fake!.docs.get('founders_meta/summary'))).toBe(before);
    });

    it('refuses callers who are not admins', async () => {
        await expect(activate({ auth: { uid: 'u-ada', token: {} }, data: { targetUid: 'u-ada', displayName: 'Ada' } }))
            .rejects.toMatchObject({ code: 'permission-denied' });
        expect(state.fake!.docs.size).toBe(0);
    });
});
