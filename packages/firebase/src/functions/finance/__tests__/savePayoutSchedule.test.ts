import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({ firestore: vi.fn() }));
vi.mock('../../../config/secrets', () => ({ arcjetKey: {} }));
vi.mock('../../../middleware/appCheck', () => ({ validateAppCheckV2: vi.fn() }));
vi.mock('../../security/arcjet', () => ({ protectAuthenticatedApiRequest: vi.fn() }));

import { processSavePayoutSchedule } from '../savePayoutSchedule';

/** In-memory Firestore covering exactly what the function uses: docs, one equality query, transactions. */
function fakeFirestore() {
    const docs = new Map<string, Record<string, unknown>>();
    const writes: Array<[string, Record<string, unknown>]> = [];
    const docRef = (path: string) => ({
        __path: path,
        collection: (name: string) => collectionRef(`${path}/${name}`),
    });
    const collectionRef = (path: string) => ({
        doc: (id: string) => docRef(`${path}/${id}`),
        where: (field: string, _op: '==', value: unknown) => ({
            limit: (count: number) => ({ __query: { path, field, value, count } }),
        }),
    });
    const snapshot = (path: string) => {
        const data = docs.get(path);
        return { exists: data !== undefined, data: () => data, get: (field: string) => data?.[field], id: path.split('/').pop()! };
    };
    const runQuery = (query: { path: string; field: string; value: unknown; count: number }) => {
        const matches = [...docs.keys()]
            .filter(path => path.startsWith(`${query.path}/`) && !path.slice(query.path.length + 1).includes('/'))
            .filter(path => docs.get(path)?.[query.field] === query.value)
            .slice(0, query.count)
            .map(snapshot);
        return { empty: matches.length === 0, size: matches.length, docs: matches };
    };
    const firestore = {
        collection: (name: string) => collectionRef(name),
        runTransaction: async <T>(fn: (tx: unknown) => Promise<T>) => {
            const pending: Array<[string, Record<string, unknown>]> = [];
            const result = await fn({
                get: async (target: { __path?: string; __query?: Parameters<typeof runQuery>[0] }) =>
                    target.__query ? runQuery(target.__query) : snapshot(target.__path!),
                set: (ref: { __path: string }, data: Record<string, unknown>) => { pending.push([ref.__path, data]); },
            });
            for (const [path, data] of pending) { docs.set(path, data); writes.push([path, data]); }
            return result;
        },
    };
    return { firestore: firestore as unknown as FirebaseFirestore.Firestore, docs, writes };
}

const OWNER = 'u-owner';

function receipt(id: string, isrc: string, recording: Array<{ collaboratorId: string; shareBasisUnits: number; payeeUid?: string }>) {
    return {
        id, userId: OWNER, schemaVersion: 'admin-ledger-receipt.v1', masterHash: 'a'.repeat(64), storageGeneration: '1700000000000000',
        splits: { recording, publishing: [{ collaboratorId: recording[0]!.collaboratorId, shareBasisUnits: 1_000_000 }] },
        signatories: recording.map(line => ({ collaboratorId: line.collaboratorId, method: 'agreement@v1', signedAt: '2026-02-01T00:00:00.000Z', receiptHash: 'b'.repeat(64) })),
        identifiers: { isrc }, lockedAt: '2026-02-01T00:00:00.000Z',
    };
}

const signed = [
    { collaboratorId: 'Ada Writer', shareBasisUnits: 600_000, payeeUid: OWNER },
    { collaboratorId: 'Ben Producer', shareBasisUnits: 400_000, payeeUid: 'u-ben' },
];
const T0 = new Date('2026-12-03T10:00:00.000Z');
const T1 = new Date('2026-12-04T10:00:00.000Z');

describe('processSavePayoutSchedule', () => {
    let fake: ReturnType<typeof fakeFirestore>;
    beforeEach(() => {
        fake = fakeFirestore();
        fake.docs.set(`users/${OWNER}/master_admin/m1`, { linkedReleaseId: 'rel-1', lifecycle: 'ADMIN_LOCKED', ledgerReceiptId: 'led_v1_dddddddd01' });
        fake.docs.set(`users/${OWNER}/master_admin/m2`, { linkedReleaseId: 'rel-1', lifecycle: 'DISTRIBUTION_READY', ledgerReceiptId: 'led_v1_dddddddd02' });
        fake.docs.set(`users/${OWNER}/master_admin/m-other`, { linkedReleaseId: 'rel-2', lifecycle: 'SPLITS_PENDING' });
        fake.docs.set(`users/${OWNER}/admin_ledger/led_v1_dddddddd01`, receipt('led_v1_dddddddd01', 'USABC2600001', signed));
        fake.docs.set(`users/${OWNER}/admin_ledger/led_v1_dddddddd02`, receipt('led_v1_dddddddd02', 'USABC2600002', [
            { collaboratorId: 'Ada Writer', shareBasisUnits: 500_000, payeeUid: OWNER },
            { collaboratorId: 'Cy Mixer', shareBasisUnits: 500_000, payeeUid: 'u-cy' },
        ]));
    });

    const save = (input: Record<string, unknown>, at = T0) =>
        processSavePayoutSchedule(OWNER, { releaseId: 'rel-1', cadence: 'monthly', minimumPayoutMicros: 25_000_000, ...input } as never, fake.firestore, () => at);

    it('saves the schedule from every locked, fully signed track and lists every payee', async () => {
        const result = await save({});
        expect(result).toEqual({
            releaseId: 'rel-1', cadence: 'monthly', minimumPayoutMicros: 25_000_000,
            payeeUids: ['u-ben', 'u-cy', OWNER], trackCount: 2, created: true,
        });
        expect(fake.writes).toHaveLength(1);
        const [path, data] = fake.writes[0]!;
        expect(path).toBe(`users/${OWNER}/payout_schedules/rel-1`);
        expect(data).toEqual({
            schemaVersion: 'payout-schedule.v1',
            ownerUid: OWNER,
            releaseId: 'rel-1',
            cadence: 'monthly',
            minimumPayoutMicros: 25_000_000,
            receipts: [
                { masterHash: 'm1', ledgerReceiptId: 'led_v1_dddddddd01', isrc: 'USABC2600001' },
                { masterHash: 'm2', ledgerReceiptId: 'led_v1_dddddddd02', isrc: 'USABC2600002' },
            ],
            payeeUids: ['u-ben', 'u-cy', OWNER],
            createdAt: T0.toISOString(),
            updatedAt: T0.toISOString(),
        });
    });

    it('keeps createdAt when the owner changes the schedule later', async () => {
        await save({});
        const result = await save({ cadence: 'quarterly', minimumPayoutMicros: 0 }, T1);
        expect(result.created).toBe(false);
        const data = fake.docs.get(`users/${OWNER}/payout_schedules/rel-1`)!;
        expect(data).toMatchObject({ cadence: 'quarterly', minimumPayoutMicros: 0, createdAt: T0.toISOString(), updatedAt: T1.toISOString() });
    });

    it('refuses when one recording share was not signed with an indii account, and saves nothing', async () => {
        fake.docs.set(`users/${OWNER}/admin_ledger/led_v1_dddddddd02`, receipt('led_v1_dddddddd02', 'USABC2600002', [
            { collaboratorId: 'Ada Writer', shareBasisUnits: 500_000, payeeUid: OWNER },
            { collaboratorId: 'Cy Mixer', shareBasisUnits: 500_000 },
        ]));
        await expect(save({})).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringContaining('1 recording share(s) on ISRC USABC2600002') });
        expect(fake.writes).toHaveLength(0);
    });

    it('refuses when any linked track is not locked yet', async () => {
        fake.docs.set(`users/${OWNER}/master_admin/m3`, { linkedReleaseId: 'rel-1', lifecycle: 'SPLITS_PENDING' });
        await expect(save({})).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringContaining('1 track(s) on this release do not have locked splits') });
        expect(fake.writes).toHaveLength(0);
    });

    it('refuses when a lock points at a missing or invalid receipt', async () => {
        fake.docs.delete(`users/${OWNER}/admin_ledger/led_v1_dddddddd01`);
        await expect(save({})).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringContaining('master m1') });
        fake.docs.set(`users/${OWNER}/admin_ledger/led_v1_dddddddd01`, { ...receipt('led_v1_dddddddd01', 'USABC2600001', signed), signatories: [] });
        await expect(save({})).rejects.toMatchObject({ code: 'failed-precondition' });
        expect(fake.writes).toHaveLength(0);
    });

    it('refuses a release with no linked track', async () => {
        await expect(save({ releaseId: 'rel-none' })).rejects.toMatchObject({ code: 'failed-precondition', message: expect.stringContaining('No mastered track') });
    });

    it('rejects bad input before reading anything', async () => {
        for (const input of [
            { releaseId: 'a/b' }, { releaseId: '' }, { cadence: 'weekly' },
            { minimumPayoutMicros: -1 }, { minimumPayoutMicros: 1.5 }, { minimumPayoutMicros: '100' }, { minimumPayoutMicros: 1_000_000_000_001 },
        ]) {
            await expect(save(input)).rejects.toMatchObject({ code: 'invalid-argument' });
        }
        expect(fake.writes).toHaveLength(0);
    });
});
