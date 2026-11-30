import { beforeEach, describe, expect, it, vi } from 'vitest';

const { projectSemanticNodeMock } = vi.hoisted(() => ({ projectSemanticNodeMock: vi.fn() }));
vi.mock('../catalog/semanticProjection.js', async () => {
    const actual = await vi.importActual<typeof import('../catalog/semanticProjection.js')>('../catalog/semanticProjection.js');
    return { ...actual, projectSemanticNode: projectSemanticNodeMock };
});

// ── firebase-admin/firestore double: path-keyed store + query chains ────────
type Doc = { exists: boolean; data: Record<string, unknown> };
const store = new Map<string, Doc>();
const written: Array<{ path: string; data: Record<string, unknown> }> = [];
let queryDocs: Array<{ id: string; data: () => Record<string, unknown> }> = [];

const docRef = (path: string) => ({
    id: path.split('/').pop() ?? path,
    get: async () => {
        const hit = store.get(path);
        return { exists: hit !== undefined && hit.exists, data: () => hit?.data ?? {} };
    },
    set: async (data: Record<string, unknown>) => {
        store.set(path, { exists: true, data });
        written.push({ path, data });
    },
    delete: async () => { store.delete(path); },
    collection: (sub: string) => colRef(`${path}/${sub}`),
    update: vi.fn(),
});

const colRef = (path: string) => {
    const filters: Array<{ field: string; op: string; value: unknown }> = [];
    const chain = {
        doc: (id: string) => docRef(`${path}/${id}`),
        collection: (sub: string) => colRef(`${path}/${sub}`),
        where: (field: string, op: string, value: unknown) => {
            filters.push({ field, op, value });
            return chain;
        },
        limit: (_n: number) => chain,
        get: async () => {
            // Emulate the production query semantics the helpers rely on:
            // equality + `in` constraints applied by the backend.
            const resolve = (data: Record<string, unknown>, field: string): unknown =>
                field.split('.').reduce<unknown>((node, key) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[key] : undefined), data);
            const docs = queryDocs.filter((entry) =>
                filters.every(({ field, op, value }) => {
                    const actual = resolve(entry.data(), field);
                    if (op === '==') return actual === value;
                    if (op === 'in') return Array.isArray(value) && value.includes(actual);
                    return true;
                }),
            );
            return { docs, empty: docs.length === 0, forEach: () => {} };
        },
    };
    return chain;
};

vi.mock('firebase-admin/firestore', () => ({
    getFirestore: () => ({ collection: (p: string) => colRef(p), doc: (p: string) => docRef(p), runTransaction: vi.fn() }),
    FieldValue: { serverTimestamp: () => 'SERVER_TIMESTAMP' },
    Timestamp: { now: () => ({ toDate: () => new Date('2026-09-26T12:00:00Z') }), fromDate: (d: Date) => d },
}));

import {
    buildLedgerReceipt,
    countOpenBlockingTasks,
    evaluateAdminLock,
    findLinkedReleaseId,
    ledgerReceiptIdFor,
    projectLockedReceipt,
} from './masterIngestionRunbook.js';
import { AdminLedgerReceiptSchema, renderAgreement, resolveSplitSheetFields, SPLIT_SHEET_V1 } from '@indii/shared';

const HALF = 500_000;

beforeEach(() => {
    projectSemanticNodeMock.mockReset().mockResolvedValue({ mirrored: false });
});

describe('countOpenBlockingTasks (master binding, client-side filters)', () => {
    beforeEach(() => {
        store.clear();
        queryDocs = [];
    });

    it('counts only blocking tasks bound to this masterHash', async () => {
        queryDocs = [
            { id: 'a', data: () => ({ severity: 'blocking', status: 'open', entityRefs: { masterHash: 'hash-1' } }) },
            { id: 'b', data: () => ({ severity: 'blocking', status: 'open', entityRefs: { masterHash: 'hash-2' } }) },
            { id: 'c', data: () => ({ severity: 'critical', status: 'open', entityRefs: { masterHash: 'hash-1' } }) },
            { id: 'd', data: () => ({ severity: 'blocking', status: 'executed', entityRefs: { masterHash: 'hash-1' } }) },
        ];
        expect(await countOpenBlockingTasks('user-1', 'hash-1')).toBe(1);
    });
});

describe('findLinkedReleaseId (master → track → isrc → release)', () => {
    beforeEach(() => {
        store.clear();
    });

    it('walks the track→isrc→release chain', async () => {
        store.set('users/user-1/tracks/fp-1', { exists: true, data: { isrc: 'USABC7123456' } });
        store.set('proprietaryIngestionReleases/rel-9', { exists: true, data: { userId: 'user-1', metadata: { isrc: 'USABC7123456' } } });
        // The release query returns filtered docs via queryDocs injection:
        queryDocs = [{ id: 'rel-9', data: () => ({ userId: 'user-1', metadata: { isrc: 'USABC7123456' } }) }];
        expect(await findLinkedReleaseId('user-1', 'fp-1')).toBe('rel-9');
    });

    it('returns undefined without a track or without an ISRC', async () => {
        expect(await findLinkedReleaseId('user-1', undefined)).toBeUndefined();
        store.set('users/user-1/tracks/fp-2', { exists: true, data: {} });
        expect(await findLinkedReleaseId('user-1', 'fp-2')).toBeUndefined();
    });
});

describe('evaluateAdminLock (human-gate observation)', () => {
    const release = {
        metadata: {
            splits: [
                { legalName: 'Ana Artist', percentage: 50 },
                { legalName: 'Zed Producer', percentage: 50 },
            ],
            compositionSplits: [
                { legalName: 'Ana Artist', percentage: 60 },
                { legalName: 'Wren Writer', percentage: 40 },
            ],
        },
    };

    beforeEach(() => {
        queryDocs = [];
    });

    it('withholds the lock while signature tasks are outstanding', async () => {
        queryDocs = [
            { id: 'sig-1', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'action_ready', entityRefs: { releaseId: 'rel-1', collaboratorId: 'Ana Artist' } }) },
        ];
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', release);
        expect(evaluation.lockable).toBe(false);
        expect(evaluation.reason).toContain('signature(s) outstanding');
    });

    it('locks when every signature executed and both streams resolve exactly', async () => {
        queryDocs = [
            { id: 'sig-1', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-1', collaboratorId: 'Ana Artist' }, proposedAction: { payload: { sheetHash: 'a'.repeat(40) } } }) },
            { id: 'sig-2', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-1', collaboratorId: 'Zed Producer' }, proposedAction: { payload: { sheetHash: 'a'.repeat(40) } } }) },
            { id: 'sig-3', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-1', collaboratorId: 'Wren Writer' }, proposedAction: { payload: { sheetHash: 'a'.repeat(40) } } }) },
        ];
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', release);
        expect(evaluation.lockable).toBe(true);
        expect(evaluation.splits?.recording).toEqual([
            { collaboratorId: 'Ana Artist', shareBasisUnits: HALF },
            { collaboratorId: 'Zed Producer', shareBasisUnits: HALF },
        ]);
        expect(evaluation.splits?.publishing[0]).toEqual({ collaboratorId: 'Ana Artist', shareBasisUnits: 600_000 });
    });

    it('withholds the lock when no signature was ever recorded (no vacuous pass)', async () => {
        queryDocs = [];
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', release);
        expect(evaluation).toMatchObject({ lockable: false, reason: '3 collaborator(s) have no signature on record' });
    });

    it('withholds the lock when someone named in the splits has no signature task', async () => {
        queryDocs = [
            { id: 'sig-1', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-1', collaboratorId: 'ana  artist' } }) },
            { id: 'sig-2', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-1', collaboratorId: 'Zed Producer' } }) },
            { id: 'sig-3', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-OTHER', collaboratorId: 'Wren Writer' } }) },
        ];
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', release);
        expect(evaluation).toMatchObject({ lockable: false, reason: '1 collaborator(s) have no signature on record' });
    });

    it('withholds the lock on float-only splits that merely look like 100', async () => {
        const floaty = { metadata: { splits: [{ legalName: 'A', percentage: 33.333333 }, { legalName: 'B', percentage: 33.333333 }, { legalName: 'C', percentage: 33.333334 }], compositionSplits: [{ legalName: 'A', percentage: 100 }] } };
        queryDocs = [];
        const evaluation = await evaluateAdminLock('user-1', 'rel-2', floaty);
        expect(evaluation.lockable).toBe(false);
        expect(evaluation.reason).toContain('100.00%');
    });
});

describe('evaluateAdminLock with in-app signatures (BOS plan §3.3)', () => {
    const metadata = {
        trackTitle: 'Water Finds a Way',
        isrc: 'USABC2600001',
        compositionSplits: [
            { legalName: 'Ada Writer', role: 'songwriter', percentage: 50 },
            { legalName: 'Ben Producer', role: 'producer', percentage: 50 },
        ],
        recordingSplits: [
            { legalName: 'Ada Writer', role: 'performer', percentage: 70 },
            { legalName: 'Ben Producer', role: 'producer', percentage: 30 },
        ],
    };
    const release = { userId: 'user-1', metadata };

    function executedAgreement(overrides: Record<string, unknown> = {}) {
        const resolved = resolveSplitSheetFields(metadata, '2026-11-30');
        if (!resolved.ok) throw new Error('fixture metadata must resolve');
        const rendered = renderAgreement(SPLIT_SHEET_V1, resolved.fields);
        const signer = (name: string, uid: string, signedAt: string) => ({
            holderName: name, status: 'signed', signerUid: uid, signedAt, signatureHash: (uid === 'uid-ada' ? 'a' : 'b').repeat(64),
        });
        return {
            agreementId: `agr_${rendered.contentHash.slice(0, 40)}`,
            releaseId: 'rel-1',
            status: 'executed',
            templateId: 'split_sheet',
            templateVersion: 1,
            contentHash: rendered.contentHash,
            executedAt: '2026-11-30T12:05:00.000Z',
            fields: resolved.fields,
            signers: {
                sgn_ada: signer('Ada Writer', 'uid-ada', '2026-11-30T12:01:00.000Z'),
                sgn_ben: signer('Ben Producer', 'uid-ben', '2026-11-30T12:05:00.000Z'),
            },
            ...overrides,
        };
    }

    beforeEach(() => { queryDocs = []; });

    it('locks from a matching executed split sheet with real signature evidence and payee bindings', async () => {
        queryDocs = [{ id: 'agr', data: () => executedAgreement() }];
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', release);
        expect(evaluation.lockable).toBe(true);
        expect(evaluation.splits?.recording).toEqual([
            { collaboratorId: 'Ada Writer', shareBasisUnits: 700_000, payeeUid: 'uid-ada' },
            { collaboratorId: 'Ben Producer', shareBasisUnits: 300_000, payeeUid: 'uid-ben' },
        ]);
        expect(evaluation.splits?.publishing.map((line) => line.payeeUid)).toEqual(['uid-ada', 'uid-ben']);
        expect(evaluation.signatories).toEqual([
            { collaboratorId: 'Ada Writer', method: 'indii-signature@v1', receiptHash: 'a'.repeat(64), signedAt: '2026-11-30T12:01:00.000Z' },
            { collaboratorId: 'Ben Producer', method: 'indii-signature@v1', receiptHash: 'b'.repeat(64), signedAt: '2026-11-30T12:05:00.000Z' },
        ]);

        const receipt = buildLedgerReceipt({
            userId: 'user-1', masterHash: 'c'.repeat(64), generation: '1', releaseId: 'rel-1',
            evaluation: { ...evaluation, splits: evaluation.splits!, signatories: evaluation.signatories! },
            identifiers: { isrc: 'USABC2600001' }, lockedAtIso: '2026-11-30T13:00:00.000Z',
        });
        const parsed = AdminLedgerReceiptSchema.parse(receipt);
        expect(parsed.signatories.map((signatory) => signatory.signedAt)).toEqual(['2026-11-30T12:01:00.000Z', '2026-11-30T12:05:00.000Z']);
        expect(parsed.splits.recording[0]?.payeeUid).toBe('uid-ada');
    });

    it('refuses to lock when the splits changed after signing, without falling back to owner attestation', async () => {
        queryDocs = [
            { id: 'agr', data: () => executedAgreement() },
            { id: 'sig-1', data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-1', collaboratorId: 'Ada Writer' } }) },
        ];
        const changed = { ...release, metadata: { ...metadata, recordingSplits: [
            { legalName: 'Ada Writer', role: 'performer', percentage: 80 },
            { legalName: 'Ben Producer', role: 'producer', percentage: 20 },
        ] } };
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', changed);
        expect(evaluation).toEqual({ lockable: false, reason: 'the release splits changed after the split sheet was signed; sign a new split sheet' });
    });

    it('refuses an executed sheet that lacks signature evidence', async () => {
        const agreement = executedAgreement();
        queryDocs = [{ id: 'agr', data: () => ({ ...agreement, signers: { ...agreement.signers, sgn_ben: { holderName: 'Ben Producer', status: 'signed' } } }) }];
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', release);
        expect(evaluation).toEqual({ lockable: false, reason: 'the executed split sheet is missing signature evidence' });
    });

    it('labels legacy task-based locks as owner-attested, never as signatures (ISSUE-1748)', async () => {
        queryDocs = ['Ada Writer', 'Ben Producer'].map((name, index) => ({
            id: `sig-${index}`,
            data: () => ({ type: 'SPLIT_SIGNATURE_OUTSTANDING', status: 'executed', entityRefs: { releaseId: 'rel-1', collaboratorId: name }, proposedAction: { payload: { sheetHash: 'd'.repeat(40) } } }),
        }));
        const evaluation = await evaluateAdminLock('user-1', 'rel-1', release);
        expect(evaluation.lockable).toBe(true);
        expect(evaluation.signatories?.every((signatory) => signatory.method === 'owner-attested@v1' && !signatory.signedAt)).toBe(true);
        expect(evaluation.splits?.recording.some((line) => 'payeeUid' in line)).toBe(false);
    });
});

describe('buildLedgerReceipt (content-addressed, schema-validated)', () => {
    const base = {
        userId: 'user-1',
        masterHash: 'a'.repeat(64),
        generation: '17273000000000000',
        releaseId: 'rel-1',
        evaluation: {
            lockable: true as const,
            reason: 'ok',
            splits: {
                recording: [
                    { collaboratorId: 'Ana Artist', shareBasisUnits: 600_000 },
                    { collaboratorId: 'Zed Producer', shareBasisUnits: 400_000 },
                ],
                publishing: [
                    { collaboratorId: 'Ana Artist', shareBasisUnits: 600_000 },
                    { collaboratorId: 'Wren Writer', shareBasisUnits: 400_000 },
                ],
            },
            signatories: [
                { collaboratorId: 'Ana Artist', method: 'split-invitation@v1', receiptHash: 'b'.repeat(40) },
                { collaboratorId: 'Zed Producer', method: 'split-invitation@v1', receiptHash: 'b'.repeat(40) },
                { collaboratorId: 'Wren Writer', method: 'split-invitation@v1', receiptHash: 'c'.repeat(40) },
            ],
        },
        identifiers: { isrc: 'USABC7123456' },
        lockedAtIso: '2026-09-26T12:00:00.000Z',
    };

    it('produces a schema-valid receipt with a deterministic id', () => {
        const receipt = buildLedgerReceipt(base);
        expect(receipt['id']).toMatch(/^led_v1_[0-9a-f]{40}$/);
        expect(receipt['id']).toBe(buildLedgerReceipt(base)['id']);
        const parsed = AdminLedgerReceiptSchema.safeParse(receipt);
        expect(parsed.success).toBe(true);
    });

    it('changes the id when the locked content changes (tamper-evident)', () => {
        const modified = buildLedgerReceipt({ ...base, lockedAtIso: '2026-09-26T12:00:01.000Z' });
        expect(modified['id']).not.toBe(buildLedgerReceipt(base)['id']);
    });

    it('never emits undefined identifier values (Firestore rejects them)', () => {
        const receipt = buildLedgerReceipt({ ...base, identifiers: { isrc: 'USABC7123456', iswc: undefined, upc: undefined } });
        expect(receipt['identifiers']).toEqual({ isrc: 'USABC7123456' });
        expect(Object.keys(receipt['identifiers'] as object)).not.toContain('iswc');
    });

    it('differs per master (different hashes never collide)', () => {
        const other = buildLedgerReceipt({ ...base, masterHash: 'b'.repeat(64) });
        expect(other['id']).not.toBe(ledgerReceiptIdFor(base));
    });
});

describe('projectLockedReceipt (verified catalog projection)', () => {
    const receipt = buildLedgerReceipt({
        userId: 'user-1',
        masterHash: 'a'.repeat(64),
        generation: '17273000000000000',
        releaseId: 'rel-1',
        evaluation: {
            lockable: true,
            reason: 'ok',
            splits: {
                recording: [{ collaboratorId: 'Ana', shareBasisUnits: 1_000_000 }],
                publishing: [{ collaboratorId: 'Ana', shareBasisUnits: 1_000_000 }],
            },
            signatories: [{ collaboratorId: 'Ana', method: 'split-invitation@v1', receiptHash: 'b'.repeat(40) }],
        },
        identifiers: { isrc: 'USABC7123456' },
        lockedAtIso: '2026-09-26T12:00:00.000Z',
    });

    beforeEach(() => {
        store.clear();
    });

    it('projects only the validated persisted receipt and keeps the default private', async () => {
        const result = await projectLockedReceipt('user-1', receipt, {
            userId: 'user-1',
            metadata: { trackTitle: 'Verified title', instrumentalAvailable: true },
        });
        expect(result).toEqual({ projected: true });
        const node = projectSemanticNodeMock.mock.calls[0]?.[1] as Record<string, unknown>;
        expect(node['visibility']).toBe('private');
        expect(node['relations']).toContainEqual({ subject: 'a'.repeat(64), predicate: 'master_owned_by', object: receipt['id'] });
        expect(node['master100PercentPrecleared']).toBe(true);
        expect(node['publishing100PercentPrecleared']).toBe(true);
        expect(node['displayName']).toBe('Verified title');
        expect(projectSemanticNodeMock).toHaveBeenCalledTimes(1);
    });

    it('honors a persisted public choice only when both rights streams are precleared', async () => {
        const result = await projectLockedReceipt('user-1', { ...receipt, serverUpdatedAt: 'server-time' }, {
            userId: 'user-1',
            metadata: { trackTitle: 'Verified title' },
        }, 'public');
        expect(result).toEqual({ projected: true });
        expect((projectSemanticNodeMock.mock.calls[0]?.[1] as Record<string, unknown>)['visibility']).toBe('public');
    });

    it('fails closed on owner mismatch, invalid receipt, or missing title', async () => {
        expect(await projectLockedReceipt('other-user', receipt, { userId: 'user-1', metadata: { trackTitle: 'Title' } }))
            .toEqual({ projected: false, reason: 'ledger receipt owner mismatch' });
        expect(await projectLockedReceipt('user-1', { ...receipt, masterHash: 'bad' }, { userId: 'user-1', metadata: { trackTitle: 'Title' } }))
            .toEqual({ projected: false, reason: 'ledger receipt failed schema validation' });
        expect(await projectLockedReceipt('user-1', receipt, { userId: 'user-1', metadata: {} }))
            .toEqual({ projected: false, reason: 'release title unavailable' });
        expect(projectSemanticNodeMock).not.toHaveBeenCalled();
    });
});
