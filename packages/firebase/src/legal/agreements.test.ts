import { describe, expect, it } from 'vitest';
import { Timestamp } from 'firebase-admin/firestore';
import { FOUNDING_ARTIST_EVENTS_COLLECTION } from '../foundingArtist/waitlist';
import {
    createSplitSheetAgreement,
    getAgreementForSigning,
    requestAgreementSignatures,
    signAgreement,
    SIGNING_LINK_TTL_MS,
    voidAgreement,
    type AgreementDeps,
    type AgreementFirestore,
    type AgreementRecord,
} from './agreements';
import { COLLABORATION_SCHEMA_VERSION, COLLABORATOR_SIGNOFF_EVENTS_COLLECTION, collaboratorSignoffEvent } from './collaborations';

/** Firestore double: transactional reads, writes buffered and applied only if the transaction succeeds. */
function memoryFirestore() {
    const store = new Map<string, Record<string, unknown>>();
    const ref = (path: string) => ({ path, id: path.split('/').at(-1)! });
    const firestore: AgreementFirestore = {
        doc: path => ref(path),
        collection: path => ({ doc: (id: string) => ref(`${path}/${id}`) }),
        runTransaction: async fn => {
            const writes: Array<{ kind: 'set' | 'create'; path: string; data: Record<string, unknown> }> = [];
            const result = await fn({
                get: async (reference: never) => {
                    const data = store.get((reference as { path: string }).path);
                    return { exists: data !== undefined, data: () => (data ? structuredClone(data) : undefined) };
                },
                set: (reference: never, data) => { writes.push({ kind: 'set', path: (reference as { path: string }).path, data: structuredClone(data) }); },
                create: (reference: never, data) => { writes.push({ kind: 'create', path: (reference as { path: string }).path, data: structuredClone(data) }); },
            });
            for (const write of writes) {
                if (write.kind === 'create' && store.has(write.path)) throw Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
            }
            for (const write of writes) store.set(write.path, write.data);
            return result;
        },
    };
    return { firestore, store };
}

const T0 = Date.parse('2026-11-30T12:00:00.000Z');
const release = {
    userId: 'owner-1',
    metadata: {
        trackTitle: 'Water Finds a Way',
        isrc: 'USABC2600001',
        compositionSplits: [
            { legalName: 'Ada Writer', role: 'songwriter', percentage: 50, email: 'ada@example.com' },
            { legalName: 'Ben Producer', role: 'producer', percentage: 50, email: 'ben@example.com' },
        ],
        recordingSplits: [
            { legalName: 'Ada Writer', role: 'performer', percentage: 70 },
            { legalName: 'Ben Producer', role: 'producer', percentage: 30 },
        ],
    },
};

function setup(nowMs = T0) {
    const { firestore, store } = memoryFirestore();
    store.set('proprietaryIngestionReleases/rel-1', structuredClone(release));
    let clock = nowMs;
    let tokenSeq = 0;
    const deps: AgreementDeps = {
        firestore,
        now: () => new Date(clock),
        newToken: () => `token${String(++tokenSeq).padStart(38, '0')}`,
    };
    const advance = (ms: number) => { clock += ms; };
    const agreement = (id: string) => store.get(`users/owner-1/agreements/${id}`) as unknown as AgreementRecord;
    const events = () => [...store.keys()].filter(key => key.startsWith('users/owner-1/musicCatalogEvents/'));
    return { deps, store, advance, agreement, events };
}

async function requested() {
    const env = setup();
    const { agreementId } = await createSplitSheetAgreement(env.deps, 'owner-1', { releaseId: 'rel-1', effectiveDate: '2026-11-30' });
    const { links } = await requestAgreementSignatures(env.deps, 'owner-1', { agreementId });
    const byName = Object.fromEntries(links.map(link => [link.holderName, link]));
    return { ...env, agreementId, links, ada: byName['Ada Writer']!, ben: byName['Ben Producer']! };
}

const expectHttps = async (promise: Promise<unknown>, code: string, message?: RegExp) => {
    await expect(promise).rejects.toMatchObject({ code });
    if (message) await expect(promise).rejects.toThrow(message);
};

describe('createSplitSheetAgreement', () => {
    it('creates a draft agreement from the release with one signer per person and records agreement.generated', async () => {
        const { deps, agreement, events } = setup();
        const result = await createSplitSheetAgreement(deps, 'owner-1', { releaseId: 'rel-1', effectiveDate: '2026-11-30' });

        expect(result).toMatchObject({ created: true, status: 'draft' });
        expect(result.agreementId).toMatch(/^agr_[0-9a-f]{40}$/);
        const record = agreement(result.agreementId);
        expect(Object.values(record.signers).map(s => s.holderName).sort()).toEqual(['Ada Writer', 'Ben Producer']);
        expect(record.text).toContain('SPLIT SHEET');
        expect(record.text).not.toContain('DRAFT');
        expect(record.text).not.toContain('example.com');
        expect(events()).toEqual([`users/owner-1/musicCatalogEvents/agreement.generated:${result.agreementId}:1`]);
    });

    it('returns the same agreement when called again for unchanged splits', async () => {
        const { deps, events } = setup();
        const first = await createSplitSheetAgreement(deps, 'owner-1', { releaseId: 'rel-1', effectiveDate: '2026-11-30' });
        const second = await createSplitSheetAgreement(deps, 'owner-1', { releaseId: 'rel-1', effectiveDate: '2026-11-30' });
        expect(second).toEqual({ ...first, created: false });
        expect(events()).toHaveLength(1);
    });

    it('restarts a cancelled sheet with the same details as a fresh draft whose old links stay dead', async () => {
        const first = await requested();
        await voidAgreement(first.deps, 'owner-1', { agreementId: first.agreementId });

        const again = await createSplitSheetAgreement(first.deps, 'owner-1', { releaseId: 'rel-1', effectiveDate: '2026-11-30' });
        expect(again).toEqual({ agreementId: first.agreementId, created: true, status: 'draft' });
        const record = first.agreement(first.agreementId);
        expect(record.version).toBe(4);
        expect(record.voidedAt).toBeUndefined();
        expect(Object.values(record.signers).every(signer => signer.status === 'pending' && !signer.activeLinkHash)).toBe(true);
        expect(first.events()).toContain(`users/owner-1/musicCatalogEvents/agreement.generated:${first.agreementId}:4`);
        await expectHttps(getAgreementForSigning(first.deps, { token: first.ada.token }), 'failed-precondition');

        const { links } = await requestAgreementSignatures(first.deps, 'owner-1', { agreementId: first.agreementId });
        await expect(getAgreementForSigning(first.deps, { token: links[0]!.token })).resolves.toMatchObject({ agreementId: first.agreementId });
    });

    it('refuses someone else\'s release and releases missing split details', async () => {
        const { deps, store } = setup();
        await expectHttps(createSplitSheetAgreement(deps, 'intruder', { releaseId: 'rel-1', effectiveDate: '2026-11-30' }), 'not-found');
        store.set('proprietaryIngestionReleases/rel-2', { userId: 'owner-1', metadata: { trackTitle: 'No Splits' } });
        await expectHttps(createSplitSheetAgreement(deps, 'owner-1', { releaseId: 'rel-2', effectiveDate: '2026-11-30' }), 'failed-precondition', /missing split details/);
    });
});

describe('signing flow', () => {
    it('issues single-use links stored only by hash', async () => {
        const { store, links, agreementId, agreement, events } = await requested();
        expect(links).toHaveLength(2);
        expect(links.every(link => Date.parse(link.expiresAt) === T0 + SIGNING_LINK_TTL_MS)).toBe(true);
        const everything = JSON.stringify([...store.entries()]);
        for (const link of links) expect(everything).not.toContain(link.token);
        expect(agreement(agreementId).status).toBe('signature_requested');
        expect(events()).toContain(`users/owner-1/musicCatalogEvents/agreement.signature_requested:${agreementId}:2`);
    });

    it('shows a signer exactly what they will sign', async () => {
        const { deps, ada, agreementId, agreement } = await requested();
        const view = await getAgreementForSigning(deps, { token: ada.token });
        expect(view).toMatchObject({ agreementId, holderName: 'Ada Writer', textHash: agreement(agreementId).textHash });
        expect(view.text).toBe(agreement(agreementId).text);
    });

    it('executes only when everyone has signed, then records agreement.signed once', async () => {
        const { deps, ada, ben, agreementId, agreement, events } = await requested();
        const { textHash } = await getAgreementForSigning(deps, { token: ada.token });

        expect(await signAgreement(deps, 'uid-ada', { token: ada.token, textHash, typedName: '  ada   WRITER ', consent: true }))
            .toEqual({ agreementId, status: 'partially_signed', collaborationId: `owner-1_${agreementId}` });
        expect(events().some(key => key.includes('agreement.signed'))).toBe(false);

        expect(await signAgreement(deps, 'uid-ben', { token: ben.token, textHash, typedName: 'Ben Producer', consent: true }))
            .toEqual({ agreementId, status: 'executed', collaborationId: `owner-1_${agreementId}` });
        const record = agreement(agreementId);
        expect(record.executedAt).toBeDefined();
        for (const signer of Object.values(record.signers)) {
            expect(signer).toMatchObject({ status: 'signed' });
            expect(signer.signatureHash).toMatch(/^[0-9a-f]{64}$/);
            expect(signer).not.toHaveProperty('activeLinkHash');
        }
        expect(record.signers[Object.keys(record.signers).find(id => record.signers[id]!.holderName === 'Ada Writer')!]!.signerUid).toBe('uid-ada');
        expect(events().filter(key => key.includes('agreement.signed'))).toEqual([`users/owner-1/musicCatalogEvents/agreement.signed:${agreementId}:4`]);
    });

    it('rejects a used link, a mismatched text hash, a wrong name, and missing consent without writing anything', async () => {
        const { deps, ada, ben, store, agreementId, agreement } = await requested();
        const { textHash } = await getAgreementForSigning(deps, { token: ada.token });
        const before = JSON.stringify(agreement(agreementId));

        await expectHttps(signAgreement(deps, 'uid-ada', { token: ada.token, textHash: 'f'.repeat(64), typedName: 'Ada Writer', consent: true }), 'failed-precondition', /text changed/);
        await expectHttps(signAgreement(deps, 'uid-ada', { token: ada.token, textHash, typedName: 'Ada W.', consent: true }), 'invalid-argument', /exactly as it appears/);
        await expectHttps(signAgreement(deps, 'uid-ada', { token: ada.token, textHash, typedName: 'Ada Writer', consent: false as unknown as true }), 'invalid-argument');
        expect(JSON.stringify(agreement(agreementId))).toBe(before);

        await signAgreement(deps, 'uid-ada', { token: ada.token, textHash, typedName: 'Ada Writer', consent: true });
        await expectHttps(signAgreement(deps, 'uid-ada', { token: ada.token, textHash, typedName: 'Ada Writer', consent: true }), 'failed-precondition', /already been used/);
        await expectHttps(signAgreement(deps, 'uid-ada', { token: ben.token, textHash, typedName: 'Ben Producer', consent: true }), 'permission-denied');
        expect(store.size).toBeGreaterThan(0);
    });

    it('revokes a person\'s earlier link when links are reissued', async () => {
        const { deps, ada, agreementId } = await requested();
        const { links } = await requestAgreementSignatures(deps, 'owner-1', { agreementId });
        const freshAda = links.find(link => link.holderName === 'Ada Writer')!;
        await expectHttps(getAgreementForSigning(deps, { token: ada.token }), 'failed-precondition', /replaced/);
        await expect(getAgreementForSigning(deps, { token: freshAda.token })).resolves.toMatchObject({ holderName: 'Ada Writer' });
    });

    it('reissues only the named signer\'s link: everyone else\'s link keeps working (ISSUE-1818, plan B1)', async () => {
        const { deps, ada, ben, agreementId, agreement, events } = await requested();
        const before = events().length;
        const { links } = await requestAgreementSignatures(deps, 'owner-1', { agreementId, signerIds: [ben.signerId] });

        expect(links.map(link => link.holderName)).toEqual(['Ben Producer']);
        await expectHttps(getAgreementForSigning(deps, { token: ben.token }), 'failed-precondition', /replaced/);
        await expect(getAgreementForSigning(deps, { token: links[0]!.token })).resolves.toMatchObject({ holderName: 'Ben Producer' });
        // Ada's original link is untouched
        await expect(getAgreementForSigning(deps, { token: ada.token })).resolves.toMatchObject({ holderName: 'Ada Writer' });
        expect(agreement(agreementId).status).toBe('signature_requested');
        expect(events().length).toBe(before + 1);
    });

    it('refuses to reissue for an unknown signer or one who already signed, without writing anything', async () => {
        const { deps, ada, agreementId, agreement, store } = await requested();
        const view = await getAgreementForSigning(deps, { token: ada.token });
        await signAgreement(deps, 'ada-uid', { token: ada.token, textHash: view.textHash, typedName: 'Ada Writer', consent: true });
        const version = agreement(agreementId).version;
        const size = store.size;

        await expectHttps(requestAgreementSignatures(deps, 'owner-1', { agreementId, signerIds: ['sgn_0000000000000000'] }), 'invalid-argument', /not on this agreement/);
        await expectHttps(requestAgreementSignatures(deps, 'owner-1', { agreementId, signerIds: [ada.signerId] }), 'failed-precondition', /already signed/);
        expect(agreement(agreementId).version).toBe(version);
        expect(store.size).toBe(size);
    });

    it('refuses expired and unknown links', async () => {
        const { deps, ada, advance } = await requested();
        await expectHttps(getAgreementForSigning(deps, { token: 'x'.repeat(43) }), 'not-found');
        advance(SIGNING_LINK_TTL_MS);
        await expectHttps(getAgreementForSigning(deps, { token: ada.token }), 'failed-precondition', /expired/);
    });

    it('lets the owner cancel before execution, which stops every link; executed agreements cannot be cancelled', async () => {
        const first = await requested();
        expect(await voidAgreement(first.deps, 'owner-1', { agreementId: first.agreementId })).toMatchObject({ status: 'voided' });
        await expectHttps(getAgreementForSigning(first.deps, { token: first.ada.token }), 'failed-precondition', /cancelled/);
        await expectHttps(requestAgreementSignatures(first.deps, 'owner-1', { agreementId: first.agreementId }), 'failed-precondition');
        await expectHttps(voidAgreement(first.deps, 'intruder', { agreementId: first.agreementId }), 'not-found');

        const second = await requested();
        const { textHash } = await getAgreementForSigning(second.deps, { token: second.ada.token });
        await signAgreement(second.deps, 'uid-ada', { token: second.ada.token, textHash, typedName: 'Ada Writer', consent: true });
        await signAgreement(second.deps, 'uid-ben', { token: second.ben.token, textHash, typedName: 'Ben Producer', consent: true });
        await expectHttps(voidAgreement(second.deps, 'owner-1', { agreementId: second.agreementId }), 'failed-precondition', /executed/);
    });
});

describe('collaborator funnel (BOS plan §6.1)', () => {
    const signoffPath = (uid: string) => `foundingArtistEvents/${uid}_collaborator_signoff`;

    it('indexes a signed agreement on the collaborator\'s account and records the signoff with no names', async () => {
        const { deps, store, ada, agreementId } = await requested();
        const { textHash } = await getAgreementForSigning(deps, { token: ada.token });
        await signAgreement(deps, 'uid-ada', { token: ada.token, textHash, typedName: 'Ada Writer', consent: true });

        const signerId = Object.values((store.get(`users/owner-1/agreements/${agreementId}`) as unknown as AgreementRecord).signers)
            .find(signer => signer.holderName === 'Ada Writer')!.signerId;
        expect(store.get(`users/uid-ada/collaborations/owner-1_${agreementId}`)).toEqual({
            schemaVersion: COLLABORATION_SCHEMA_VERSION,
            ownerUid: 'owner-1',
            agreementId,
            releaseId: 'rel-1',
            signerId,
            holderName: 'Ada Writer',
            songTitle: 'Water Finds a Way',
            signedAt: new Date(T0).toISOString(),
        });
        const event = store.get(signoffPath('uid-ada'))!;
        expect(Object.keys(event).sort()).toEqual(['agreementId', 'createdAt', 'invitedByUid', 'source', 'type', 'uid']);
        expect(event).toMatchObject({ uid: 'uid-ada', type: 'collaborator_signoff', source: 'collaborator_signoff', invitedByUid: 'owner-1', agreementId });
        expect(JSON.stringify(event)).not.toMatch(/Ada|example\.com/);
        // Ben has not signed yet: nothing on his account.
        expect([...store.keys()].some(key => key.startsWith('users/uid-ben/') || key === signoffPath('uid-ben'))).toBe(false);
    });

    it('records the signoff once per account: a later signature for another artist adds an index entry, not a second attribution', async () => {
        const { deps, store, ada, agreementId } = await requested();
        const first = await getAgreementForSigning(deps, { token: ada.token });
        await signAgreement(deps, 'uid-ada', { token: ada.token, textHash: first.textHash, typedName: 'Ada Writer', consent: true });

        store.set('proprietaryIngestionReleases/rel-9', structuredClone({ ...release, userId: 'owner-2', metadata: { ...release.metadata, trackTitle: 'Second Song' } }));
        const other = await createSplitSheetAgreement(deps, 'owner-2', { releaseId: 'rel-9', effectiveDate: '2026-12-01' });
        const { links } = await requestAgreementSignatures(deps, 'owner-2', { agreementId: other.agreementId });
        const adaLink = links.find(link => link.holderName === 'Ada Writer')!;
        const second = await getAgreementForSigning(deps, { token: adaLink.token });
        await signAgreement(deps, 'uid-ada', { token: adaLink.token, textHash: second.textHash, typedName: 'Ada Writer', consent: true });

        expect([...store.keys()].filter(key => key.startsWith('users/uid-ada/collaborations/')).sort()).toEqual([
            `users/uid-ada/collaborations/owner-1_${agreementId}`,
            `users/uid-ada/collaborations/owner-2_${other.agreementId}`,
        ].sort());
        expect([...store.keys()].filter(key => key.startsWith('foundingArtistEvents/'))).toEqual([signoffPath('uid-ada')]);
        expect(store.get(signoffPath('uid-ada'))).toMatchObject({ invitedByUid: 'owner-1', agreementId });
    });

    it('records neither when the owner signs their own line, nor when a signature is refused', async () => {
        const { deps, store, ada, ben } = await requested();
        const { textHash } = await getAgreementForSigning(deps, { token: ada.token });
        expect(await signAgreement(deps, 'owner-1', { token: ada.token, textHash, typedName: 'Ada Writer', consent: true })).not.toHaveProperty('collaborationId');
        await expectHttps(signAgreement(deps, 'uid-ben', { token: ben.token, textHash, typedName: 'Not Ben', consent: true }), 'invalid-argument');

        expect([...store.keys()].filter(key => key.includes('/collaborations/') || key.startsWith('foundingArtistEvents/'))).toEqual([]);
    });

    it('stamps the attribution with a Firestore Timestamp in the founding-artist events collection', () => {
        const at = new Date(T0);
        const event = collaboratorSignoffEvent({ signerUid: 'uid-ada', ownerUid: 'owner-1', agreementId: 'agr_x', at });
        expect(event.createdAt).toBeInstanceOf(Timestamp);
        expect(event.createdAt.toMillis()).toBe(T0);
        expect(COLLABORATOR_SIGNOFF_EVENTS_COLLECTION).toBe(FOUNDING_ARTIST_EVENTS_COLLECTION);
    });
});
