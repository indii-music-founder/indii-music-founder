import { describe, expect, it } from 'vitest';
import { CollaboratorViewSchema, MAX_COLLABORATIONS } from '@indii/shared';
import { createFakeFirestore } from '../functions/finance/payouts/__tests__/fakeFirestore';
import {
    createSplitSheetAgreement,
    getAgreementForSigning,
    requestAgreementSignatures,
    signAgreement,
    voidAgreement,
    type AgreementDeps,
    type AgreementFirestore,
} from './agreements';
import { buildCollaboratorView } from './collaboratorView';

const T0 = Date.parse('2026-12-04T12:00:00.000Z');
const release = {
    userId: 'owner-1',
    metadata: {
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
    },
};

async function signedByAda() {
    const { firestore, docs } = createFakeFirestore();
    docs.set('proprietaryIngestionReleases/rel-1', structuredClone(release));
    let clock = T0;
    let tokenSeq = 0;
    const deps: AgreementDeps = {
        firestore: firestore as unknown as AgreementFirestore,
        now: () => new Date(clock),
        newToken: () => `token${String(++tokenSeq).padStart(38, '0')}`,
    };
    const { agreementId } = await createSplitSheetAgreement(deps, 'owner-1', { releaseId: 'rel-1', effectiveDate: '2026-12-04' });
    const { links } = await requestAgreementSignatures(deps, 'owner-1', { agreementId });
    const link = (name: string) => links.find(candidate => candidate.holderName === name)!;
    const sign = async (uid: string, name: string) => {
        const { textHash } = await getAgreementForSigning(deps, { token: link(name).token });
        clock += 60_000;
        return signAgreement(deps, uid, { token: link(name).token, textHash, typedName: name, consent: true });
    };
    await sign('uid-ada', 'Ada Writer');
    const view = (uid = 'uid-ada', request = {}) => buildCollaboratorView(firestore, uid, request);
    return { firestore, docs, deps, agreementId, sign, view, collaborationId: `owner-1_${agreementId}` };
}

const transferEvent = (type: 'payout.transfer_settled' | 'payout.transfer_failed', batch: string, payeeUid: string, attempt: number, at: string, amountMicros = 12_340_000) => ({
    schemaVersion: 'music-domain-event.v1',
    eventId: `${type}:${batch}:${payeeUid}:${attempt}`,
    eventType: type,
    subject: { entityId: `payout_batch:${batch}`, entityType: 'payout_batch' },
    relatedEntities: [],
    occurredAt: at,
    recordedAt: at,
    details: { payoutPeriod: '2026-11', payeeUid, amountMicros, attempt, moneyMoved: type === 'payout.transfer_settled', error: 'stripe said no' },
});

describe('buildCollaboratorView (BOS plan §6.1)', () => {
    it('shows what the collaborator signed and their own share lines, without the text unless asked', async () => {
        const { view, agreementId, collaborationId } = await signedByAda();
        const result = await view();

        expect(CollaboratorViewSchema.parse(result)).toEqual(result);
        expect(result).toEqual({
            agreements: [{
                collaborationId,
                agreementId,
                songTitle: 'Water Finds a Way',
                holderName: 'Ada Writer',
                signedAt: new Date(T0 + 60_000).toISOString(),
                status: 'awaiting_others',
                signedCount: 1,
                signerCount: 2,
                shares: [
                    { section: 'composition', role: 'songwriter', shareBasisUnits: 500_000 },
                    { section: 'recording', role: 'artist', shareBasisUnits: 700_000 },
                ],
            }],
            payouts: [],
            waiting: [],
            payoutAccount: 'not_linked',
            truncated: false,
        });
        expect(JSON.stringify(result)).not.toContain('Ben Producer');
    });

    it('reads in effect once everyone signed, and returns the exact signed text for the one agreement asked for', async () => {
        const { view, sign, collaborationId, docs, agreementId } = await signedByAda();
        await sign('uid-ben', 'Ben Producer');
        const result = await view('uid-ada', { collaborationId });
        const agreement = docs.get(`users/owner-1/agreements/${agreementId}`)!;
        expect(result.agreements[0]).toMatchObject({ status: 'in_effect', signedCount: 2, signerCount: 2, text: agreement.text, textHash: agreement.textHash });
        expect((await view()).agreements[0]).not.toHaveProperty('text');
    });

    it('lists payouts sent to this collaborator only: one line per batch, a settled retry wins, failures carry no error text', async () => {
        const { view, docs } = await signedByAda();
        const events = 'users/owner-1/musicCatalogEvents';
        const put = (event: ReturnType<typeof transferEvent>) => docs.set(`${events}/${event.eventId}`, event);
        put(transferEvent('payout.transfer_failed', 'pb_1', 'uid-ada', 1, '2026-12-01T10:00:00.000Z'));
        put(transferEvent('payout.transfer_settled', 'pb_1', 'uid-ada', 2, '2026-12-02T10:00:00.000Z'));
        put(transferEvent('payout.transfer_failed', 'pb_2', 'uid-ada', 1, '2026-12-03T10:00:00.000Z', 5_000_000));
        put(transferEvent('payout.transfer_settled', 'pb_1', 'uid-ben', 1, '2026-12-02T10:00:00.000Z', 99_000_000));
        docs.set(`${events}/payout.batch_staged:pb_1:1`, { eventType: 'payout.batch_staged', details: { payoutPeriod: '2026-11', stagedNetMicros: 1 } });

        const { payouts } = await view();
        expect(payouts).toEqual([
            { payoutPeriod: '2026-11', amountMicros: 5_000_000, state: 'failed', attempt: 1, occurredAt: '2026-12-03T10:00:00.000Z', fromSongs: ['Water Finds a Way'] },
            { payoutPeriod: '2026-11', amountMicros: 12_340_000, state: 'sent', attempt: 2, occurredAt: '2026-12-02T10:00:00.000Z', fromSongs: ['Water Finds a Way'] },
        ]);
        expect(JSON.stringify(payouts)).not.toMatch(/stripe said no|99000000|uid-ben/);
    });

    it('shows money waiting on this collaborator\'s payout setup from the latest staging, until a transfer to them is sent', async () => {
        const { view, docs } = await signedByAda();
        const events = 'users/owner-1/musicCatalogEvents';
        const staged = (batch: string, revision: number, at: string, waiting: Array<[string, number, string]>, recipients = ['uid-owner', 'uid-ada', 'uid-ben']) =>
            docs.set(`${events}/payout.batch_staged:${batch}:${revision}`, {
                eventType: 'payout.batch_staged',
                subject: { entityId: `payout_batch:${batch}`, entityType: 'payout_batch' },
                occurredAt: at,
                details: {
                    payoutPeriod: batch === 'pb_1' ? '2026-10' : '2026-11',
                    revision,
                    recipientUids: recipients,
                    waitingPayeeUids: waiting.map(([uid]) => uid),
                    waitingAmountsMicros: waiting.map(([, amount]) => amount),
                    waitingAccountStatuses: waiting.map(([, , status]) => status),
                },
            });
        // pb_1: Ada had no account at revision 1, then a restaged revision 2 still waits on Stripe details.
        staged('pb_1', 1, '2026-11-02T10:00:00.000Z', [['uid-ada', 7_000_000, 'missing'], ['uid-ben', 3_000_000, 'missing']]);
        staged('pb_1', 2, '2026-11-05T10:00:00.000Z', [['uid-ada', 7_500_000, 'blocked']]);
        // pb_2: waiting at revision 1, then paid.
        staged('pb_2', 1, '2026-12-02T10:00:00.000Z', [['uid-ada', 4_000_000, 'missing']]);
        docs.set(`${events}/settled`, transferEvent('payout.transfer_settled', 'pb_2', 'uid-ada', 1, '2026-12-03T10:00:00.000Z', 4_000_000));
        // pb_3: Ada was waiting, but the latest revision can pay her.
        staged('pb_3', 1, '2026-12-01T10:00:00.000Z', [['uid-ada', 1_000_000, 'missing']]);
        staged('pb_3', 2, '2026-12-04T10:00:00.000Z', []);
        // pb_4: Ada is not a recipient at all.
        staged('pb_4', 1, '2026-12-04T11:00:00.000Z', [['uid-ben', 2_000_000, 'missing']], ['uid-owner', 'uid-ben']);

        const { waiting } = await view();

        expect(waiting).toEqual([
            { payoutPeriod: '2026-10', amountMicros: 7_500_000, reason: 'payout_account_not_ready', stagedAt: '2026-11-05T10:00:00.000Z', fromSongs: ['Water Finds a Way'] },
        ]);
        expect(JSON.stringify(waiting)).not.toMatch(/uid-ben|3000000|2000000/);
        expect((await view('uid-ben')).waiting).toEqual([]);
    });

    it('reports a linked payout account from the login\'s own profile', async () => {
        const { view, docs } = await signedByAda();
        docs.set('users/uid-ada', { stripeConnectAccountId: 'acct_123' });
        expect((await view()).payoutAccount).toBe('linked');
    });

    it('shows a cancelled or restarted sheet as cancelled, with no shares or text', async () => {
        const { view, deps, collaborationId } = await signedByAda();
        const agreementId = collaborationId.slice('owner-1_'.length);
        await voidAgreement(deps, 'owner-1', { agreementId });
        expect((await view('uid-ada', { collaborationId })).agreements[0]).toMatchObject({ status: 'cancelled', shares: [] });

        await createSplitSheetAgreement(deps, 'owner-1', { releaseId: 'rel-1', effectiveDate: '2026-12-04' });
        const restarted = (await view('uid-ada', { collaborationId })).agreements[0]!;
        expect(restarted).toMatchObject({ status: 'cancelled', shares: [], signedCount: 0 });
        expect(restarted).not.toHaveProperty('text');
    });

    it('is always the caller\'s own view: another account sees nothing, and an index entry the agreement does not back exposes nothing', async () => {
        const { view, docs, agreementId, collaborationId } = await signedByAda();
        expect(await view('uid-ben')).toEqual({ agreements: [], payouts: [], waiting: [], payoutAccount: 'not_linked', truncated: false });

        docs.set(`users/uid-mallory/collaborations/${collaborationId}`, {
            ...docs.get(`users/uid-ada/collaborations/${collaborationId}`),
        });
        const forged = (await view('uid-mallory', { collaborationId })).agreements[0]!;
        expect(forged).toMatchObject({ agreementId, status: 'cancelled', shares: [] });
        expect(forged).not.toHaveProperty('text');
    });

    it('caps the list and says so; unreadable agreements read as unavailable', async () => {
        const { firestore, docs } = createFakeFirestore();
        for (let index = 0; index <= MAX_COLLABORATIONS; index++) {
            const agreementId = `agr_${index.toString(16).padStart(40, '0')}`;
            docs.set(`users/uid-ada/collaborations/owner-1_${agreementId}`, {
                schemaVersion: 'collaboration.v1', ownerUid: 'owner-1', agreementId, releaseId: 'rel-1', signerId: 'sgn_x',
                holderName: 'Ada Writer', songTitle: `Song ${index}`, signedAt: new Date(T0 + index).toISOString(),
            });
        }
        docs.set('users/uid-ada/collaborations/malformed', { schemaVersion: 'collaboration.v1', ownerUid: 'owner-1' });
        const result = await buildCollaboratorView(firestore, 'uid-ada', {});
        expect(result.truncated).toBe(true);
        expect(result.agreements.length).toBeLessThanOrEqual(MAX_COLLABORATIONS);
        expect(result.agreements.every(agreement => agreement.status === 'unavailable' && agreement.shares.length === 0)).toBe(true);
    });
});
