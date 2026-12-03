import { beforeEach, describe, expect, it, vi } from 'vitest';

const { accountsRetrieveMock } = vi.hoisted(() => ({ accountsRetrieveMock: vi.fn() }));
vi.mock('../../../stripe/config.js', () => ({
    stripe: {
        accounts: {
            retrieve: accountsRetrieveMock,
        },
    },
}));

vi.mock('firebase-admin');

import { stageStripePayouts } from '../stageStripePayouts.js';
import { McpContext } from '../../types.js';
import * as admin from 'firebase-admin';
import { textContent } from './mcpContent';

const earningsGetMock = vi.fn();
const balancesGetMock = vi.fn();
const splitsGetMock = vi.fn();
const ledgerGetMock = vi.fn();
const ledgerLimitMock = vi.fn(() => ({ get: ledgerGetMock }));
const userGetMock = vi.fn();
// Writes reach these only when the staging WriteBatch commits (atomicity).
const payoutJobsAddMock = vi.fn();
const payoutBatchesAddMock = vi.fn();
let eventCreates: Array<{ id: string; data: Record<string, unknown> }> = [];
const batchCommitMock = vi.fn(async () => undefined);
type StagedRef = { id: string; __col: string };

const firestoreFn = vi.fn(() => ({
    collection: (name: string) => {
        if (name === 'earnings') return { where: () => ({ get: earningsGetMock }) };
        if (name === 'recoupment_balances') return { where: () => ({ get: balancesGetMock }) };
        if (name === 'payoutJobs') return { doc: () => ({ id: 'job-1', __col: 'payoutJobs' }) };
        if (name === 'payoutBatches') return { doc: () => ({ id: 'batch-1', __col: 'payoutBatches' }) };
        if (name === 'users/user-1/musicCatalogEvents') return { doc: (id: string) => ({ id, __col: 'events' }) };
        if (name === 'users') {
            return {
                doc: (uid: string) => ({
                    collection: (sub: string) => {
                        if (sub === 'splits') return { limit: () => ({ get: splitsGetMock }) };
                        if (sub === 'admin_ledger') return { limit: ledgerLimitMock };
                        throw new Error(`unexpected subcollection ${sub}`);
                    },
                    get: () => userGetMock(uid),
                }),
            };
        }
        throw new Error(`unexpected collection ${name}`);
    },
    batch: () => {
        const pending: Array<['set' | 'create', StagedRef, Record<string, unknown>]> = [];
        return {
            set: (ref: StagedRef, data: Record<string, unknown>) => { pending.push(['set', ref, data]); },
            create: (ref: StagedRef, data: Record<string, unknown>) => { pending.push(['create', ref, data]); },
            commit: async () => {
                await batchCommitMock();
                for (const [kind, ref, data] of pending) {
                    if (kind === 'set' && ref.__col === 'payoutJobs') payoutJobsAddMock(data);
                    else if (kind === 'set' && ref.__col === 'payoutBatches') payoutBatchesAddMock(data);
                    else if (kind === 'create' && ref.__col === 'events') eventCreates.push({ id: ref.id, data });
                    else throw new Error(`unexpected ${kind} on ${ref.__col}`);
                }
            },
        };
    },
})) as any;

firestoreFn.FieldValue = { serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP') };
vi.mocked(admin.firestore).mockImplementation(firestoreFn);
vi.mocked(admin.firestore).FieldValue = firestoreFn.FieldValue;

// `McpContext.user` is a full `DecodedIdToken`; the tool under test reads only
// `uid`/`admin`, so the fixture intentionally supplies just those two. Matches
// the `as never` convention used by the other mcp/tools test doubles.
const context = (uid: string, isAdmin = false): McpContext => ({ user: { uid, admin: isAdmin } as never });

/** A schema-valid, create-only admin ledger receipt as masterIngestionRunbook writes it. */
function ledgerReceipt(input: { id: string; isrc: string; recording: ([string, number] | [string, number, string])[]; lockedAt?: string }) {
    const holders = new Set(input.recording.map(([name]) => name));
    return {
        id: input.id,
        userId: 'user-1',
        schemaVersion: 'admin-ledger-receipt.v1',
        masterHash: 'a'.repeat(64),
        storageGeneration: '1700000000000000',
        splits: {
            recording: input.recording.map(([collaboratorId, shareBasisUnits, payeeUid]) => ({ collaboratorId, shareBasisUnits, ...(payeeUid ? { payeeUid } : {}) })),
            publishing: [{ collaboratorId: input.recording[0][0], shareBasisUnits: 1_000_000 }],
        },
        signatories: [...holders].map((collaboratorId) => ({
            collaboratorId,
            method: 'split-invitation@v1',
            signedAt: '2026-02-01T00:00:00.000Z',
            receiptHash: 'b'.repeat(64),
        })),
        identifiers: { isrc: input.isrc },
        lockedAt: input.lockedAt ?? '2026-02-01T00:00:00.000Z',
    };
}

const ledgerDocs = (...receipts: Record<string, unknown>[]) => ({
    docs: receipts.map((receipt) => ({ id: String(receipt.id), data: () => receipt })),
});

const marchEarning = (id: string, netRevenueMicros: number, isrc?: string) => ({
    id,
    data: () => ({ netRevenueMicros, isrc, period: { startDate: '2026-03-01', endDate: '2026-03-31' } }),
});

const verifiedAccount = {
    payouts_enabled: true,
    charges_enabled: true,
    capabilities: { transfers: 'active' },
};

describe('stageStripePayouts MCP tool', () => {
    beforeEach(() => {
        earningsGetMock.mockReset();
        balancesGetMock.mockReset();
        splitsGetMock.mockReset();
        userGetMock.mockReset();
        payoutJobsAddMock.mockReset().mockResolvedValue({ id: 'job-1' });
        payoutBatchesAddMock.mockReset().mockResolvedValue({ id: 'batch-1' });
        accountsRetrieveMock.mockReset();
        balancesGetMock.mockResolvedValue({ docs: [] });
        splitsGetMock.mockResolvedValue({ empty: true, docs: [] });
        ledgerGetMock.mockReset().mockResolvedValue({ docs: [] });
        ledgerLimitMock.mockClear();
        batchCommitMock.mockReset().mockResolvedValue(undefined);
        eventCreates = [];
    });

    it('commits the payout job, the batch, and its payout.batch_staged event in one write batch', async () => {
        earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 10_000_000, 'USABC2600001')] });
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_artist' }) });
        accountsRetrieveMock.mockResolvedValue(verifiedAccount);

        await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));

        expect(batchCommitMock).toHaveBeenCalledTimes(1);
        expect(payoutJobsAddMock).toHaveBeenCalledTimes(1);
        expect(payoutBatchesAddMock).toHaveBeenCalledTimes(1);
        expect(eventCreates).toHaveLength(1);
        expect(eventCreates[0].id).toBe('payout.batch_staged:batch-1:1');
        expect(eventCreates[0].data).toMatchObject({
            eventType: 'payout.batch_staged',
            subject: { entityId: 'payout_batch:batch-1', entityType: 'payout_batch' },
            details: { payoutJobId: 'job-1', payoutPeriod: '2026-03', status: 'staged_pending_approval', stagedNetMicros: 10_000_000, moneyMoved: false },
            provenance: { state: 'DOCUMENTED', sourceType: 'SYSTEM', sourceId: 'stage_stripe_payouts' },
        });
    });

    it('writes nothing when the staging commit fails', async () => {
        earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 10_000_000, 'USABC2600001')] });
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_artist' }) });
        accountsRetrieveMock.mockResolvedValue(verifiedAccount);
        batchCommitMock.mockRejectedValueOnce(new Error('ABORTED'));

        const result = await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));
        const payload = JSON.parse(textContent(result));

        expect(result.isError).toBe(true);
        expect(payload.error.code).toBe('LEDGER_READ_FAILED');
        expect(payoutJobsAddMock).not.toHaveBeenCalled();
        expect(payoutBatchesAddMock).not.toHaveBeenCalled();
        expect(eventCreates).toHaveLength(0);
    });

    it('stages a verified single-recipient payout batch when caller has no splits subcollection', async () => {
        earningsGetMock.mockResolvedValue({
            docs: [
                { id: 'e1', data: () => ({ netRevenueMicros: 10_000_000, period: { startDate: '2026-03-01', endDate: '2026-03-31' } }) },
            ],
        });
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_artist' }) });
        accountsRetrieveMock.mockResolvedValue(verifiedAccount);

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));

        expect(result.isError).toBeUndefined();
        expect(payload.status).toBe('succeeded');
        expect(payload.data.status).toBe('staged_pending_approval');
        expect(payload.data.stagedNetMicros).toBe(10_000_000);
        expect(payload.data.recipients).toEqual([
            { uid: 'user-1', role: 'owner', amountMicros: 10_000_000, stripeAccountId: 'acct_artist', accountStatus: 'verified' },
        ]);

        // Stripe was actually called to verify the account
        expect(accountsRetrieveMock).toHaveBeenCalledWith('acct_artist');

        // No money moved — only account verification + Firestore writes
        expect(payload.warnings.join(' ')).toContain('NO Stripe transfer');
        expect(payload.warnings.join(' ')).toContain('No approval endpoint exists yet');

        // payoutBatches doc written with transfer group id
        expect(payoutBatchesAddMock).toHaveBeenCalledTimes(1);
        const batchWritten = payoutBatchesAddMock.mock.calls[0][0];
        expect(batchWritten.transferGroupId).toBe('payout_user-1_2026-03_job-1');
        expect(batchWritten.status).toBe('staged_pending_approval');
    });

    it('fails closed when unverified client-written split documents exist (ISSUE-1725)', async () => {
        earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 100_000_000, 'USABC2600001')] });
        splitsGetMock.mockResolvedValue({
            empty: false,
            docs: [{ id: 'attacker', data: () => ({ percentage: 100, stripeAccountId: 'acct_attacker' }) }],
        });
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_artist' }) });
        accountsRetrieveMock.mockResolvedValue(verifiedAccount);

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));

        expect(result.isError).toBe(true);
        expect(payload.error.code).toBe('UNVERIFIED_SPLIT_DOCUMENTS');
        expect(payload.error.retryable).toBe(false);
        expect(payoutJobsAddMock).not.toHaveBeenCalled();
        expect(payoutBatchesAddMock).not.toHaveBeenCalled();
        expect(accountsRetrieveMock).not.toHaveBeenCalled();
    });

    it('holds multi-party locked splits, stages sole-holder and unreceipted ISRCs to the artist, and records what was held', async () => {
        earningsGetMock.mockResolvedValue({
            docs: [
                marchEarning('e-multi', 60_000_000, 'USABC2600001'),
                marchEarning('e-sole', 30_000_000, 'USABC2600002'),
                marchEarning('e-none', 10_000_000, 'USABC2600003'),
            ],
        });
        ledgerGetMock.mockResolvedValue(ledgerDocs(
            ledgerReceipt({ id: 'led_v1_aaaaaaaa01', isrc: 'USABC2600001', recording: [['Ada Writer', 600_000], ['Ben Producer', 400_000]] }),
            ledgerReceipt({ id: 'led_v1_aaaaaaaa02', isrc: 'USABC2600002', recording: [['Ada Writer', 1_000_000]] }),
        ));
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_artist' }) });
        accountsRetrieveMock.mockResolvedValue(verifiedAccount);

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));
        const warnings = payload.warnings.join(' ');

        expect(result.isError).toBeUndefined();
        expect(payload.data.stagedNetMicros).toBe(40_000_000);
        expect(payload.data.heldNetMicros).toBe(60_000_000);
        expect(payload.data.recipients).toEqual([
            { uid: 'user-1', role: 'owner', amountMicros: 40_000_000, stripeAccountId: 'acct_artist', accountStatus: 'verified' },
        ]);
        expect(warnings).toContain('HELD: 60000000 micros for ISRC USABC2600001');
        expect(warnings).toContain('No locked split receipt exists for 1 ISRC(s) (USABC2600003)');

        const batchWritten = payoutBatchesAddMock.mock.calls[0][0];
        expect(batchWritten.recipientSource).toBe('artist_sole');
        expect(batchWritten.heldNetMicros).toBe(60_000_000);
        expect(batchWritten.heldEarnings).toEqual([
            { isrc: 'USABC2600001', netMicros: 60_000_000, reason: 'multi_party_locked_split', ledgerReceiptId: 'led_v1_aaaaaaaa01' },
        ]);
        expect(batchWritten.ledgerReceiptIds).toEqual(['led_v1_aaaaaaaa02']);
    });

    it('matches a receipt whose ISRC is hyphenated or lower-case, so a multi-party split cannot slip through as unreceipted', async () => {
        earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 50_000_000, 'USABC2600001')] });
        ledgerGetMock.mockResolvedValue(ledgerDocs(
            ledgerReceipt({ id: 'led_v1_aaaaaaaa03', isrc: 'us-abc-26-00001', recording: [['Ada Writer', 500_000], ['Ben Producer', 500_000]] }),
        ));

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));

        expect(payload.data.stagedNetMicros).toBe(0);
        expect(payload.data.heldNetMicros).toBe(50_000_000);
        expect(payload.warnings.join(' ')).toContain('All 50000000 micros of net earnings are held');
        expect(payoutJobsAddMock).not.toHaveBeenCalled();
        expect(payoutBatchesAddMock).not.toHaveBeenCalled();
    });

    it('holds earnings when the latest receipt for an ISRC fails validation, even if an older valid sole-holder receipt exists', async () => {
        earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 20_000_000, 'USABC2600001'), marchEarning('e2', 5_000_000)] });
        const valid = ledgerReceipt({ id: 'led_v1_aaaaaaaa04', isrc: 'USABC2600001', recording: [['Ada Writer', 1_000_000]] });
        const corrupt = { ...ledgerReceipt({ id: 'led_v1_aaaaaaaa05', isrc: 'USABC2600001', recording: [['Ada Writer', 1_000_000]], lockedAt: '2026-01-01T00:00:00.000Z' }), splits: { recording: [], publishing: [] } };
        ledgerGetMock.mockResolvedValue(ledgerDocs(valid, corrupt));
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_artist' }) });
        accountsRetrieveMock.mockResolvedValue(verifiedAccount);

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));

        expect(payload.data.stagedNetMicros).toBe(5_000_000);
        expect(payload.data.heldEarnings).toEqual([
            { isrc: 'USABC2600001', netMicros: 20_000_000, reason: 'invalid_ledger_receipt', ledgerReceiptId: 'led_v1_aaaaaaaa05' },
        ]);
        expect(payload.warnings.join(' ')).toContain('1 earnings document(s) carry no ISRC');
    });

    it('fails closed with LEDGER_SCAN_LIMIT when the ledger is too large to check completely', async () => {
        earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 10_000_000, 'USABC2600001')] });
        ledgerGetMock.mockResolvedValue({
            docs: Array.from({ length: 2001 }, (_, index) => ({ id: `led_${index}`, data: () => ({}) })),
        });

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));

        expect(result.isError).toBe(true);
        expect(payload.error.code).toBe('LEDGER_SCAN_LIMIT');
        expect(ledgerLimitMock).toHaveBeenCalledWith(2001);
        expect(payoutJobsAddMock).not.toHaveBeenCalled();
        expect(payoutBatchesAddMock).not.toHaveBeenCalled();
    });

    it('surfaces a missing Stripe account as a BLOCKING warning, not a silent skip', async () => {
        earningsGetMock.mockResolvedValue({
            docs: [{ id: 'e1', data: () => ({ netRevenueMicros: 5_000_000, period: { startDate: '2026-03-01', endDate: '2026-03-31' } }) }],
        });
        userGetMock.mockResolvedValue({ exists: true, data: () => ({}) }); // no stripeAccountId

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));

        expect(result.isError).toBeUndefined();
        expect(payload.data.status).toBe('blocked_no_verified_recipients');
        expect(payload.data.recipients[0].accountStatus).toBe('missing');
        expect(payload.warnings.join(' ')).toContain('BLOCKING: owner user-1');
        expect(payload.warnings.join(' ')).toContain('No Stripe Connect account on file for user-1');
        expect(accountsRetrieveMock).not.toHaveBeenCalled();
    });

    it('surfaces a Stripe-blocked account (not payouts_enabled) as a BLOCKING warning', async () => {
        earningsGetMock.mockResolvedValue({
            docs: [{ id: 'e1', data: () => ({ netRevenueMicros: 5_000_000, period: { startDate: '2026-03-01', endDate: '2026-03-31' } }) }],
        });
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_blocked' }) });
        accountsRetrieveMock.mockResolvedValue({ payouts_enabled: false, charges_enabled: true, capabilities: { transfers: 'active' } });

        const result = await stageStripePayouts.handler(
            { artistId: 'user-1', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));

        expect(payload.data.recipients[0].accountStatus).toBe('blocked');
        expect(payload.warnings.join(' ')).toContain('not payouts_enabled');
        expect(payload.data.status).toBe('blocked_no_verified_recipients');
    });

    it('never creates a Stripe transfer or payout — no stripe.transfers call exists in this tool', async () => {
        earningsGetMock.mockResolvedValue({
            docs: [{ id: 'e1', data: () => ({ netRevenueMicros: 5_000_000, period: { startDate: '2026-03-01', endDate: '2026-03-31' } }) }],
        });
        userGetMock.mockResolvedValue({ exists: true, data: () => ({ stripeAccountId: 'acct_artist' }) });
        accountsRetrieveMock.mockResolvedValue(verifiedAccount);

        await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));

        // Only accounts.retrieve was ever called on the stripe mock — no transfers/payouts methods exist on it.
        expect(accountsRetrieveMock).toHaveBeenCalled();
    });

    describe('payee-bound split receipts (BOS plan §4)', () => {
        const users: Record<string, Record<string, unknown>> = {};
        const accounts: Record<string, typeof verifiedAccount | { payouts_enabled: boolean; charges_enabled: boolean; capabilities: { transfers: string } }> = {};
        beforeEach(() => {
            for (const key of Object.keys(users)) delete users[key];
            for (const key of Object.keys(accounts)) delete accounts[key];
            userGetMock.mockImplementation(async (uid: string) => ({ exists: uid in users, data: () => users[uid] }));
            accountsRetrieveMock.mockImplementation(async (id: string) => {
                if (!(id in accounts)) throw new Error(`No such account: ${id}`);
                return accounts[id];
            });
        });

        it('splits a fully signed receipt per payee, takes recoupment from the owner only, and reads the account Connect onboarding writes', async () => {
            earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 100_000_001, 'USABC2600001')] });
            ledgerGetMock.mockResolvedValue(ledgerDocs(
                ledgerReceipt({ id: 'led_v1_bbbbbbbb01', isrc: 'USABC2600001', recording: [['Ada Writer', 600_000, 'user-1'], ['Ben Producer', 400_000, 'user-ben']] }),
            ));
            balancesGetMock.mockResolvedValue({ docs: [{ data: () => ({ balanceMicros: 10_000_000 }) }] });
            users['user-1'] = { stripeConnectAccountId: 'acct_owner' };
            users['user-ben'] = { stripeConnectAccountId: 'acct_ben' };
            accounts.acct_owner = verifiedAccount;
            accounts.acct_ben = verifiedAccount;

            const result = await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));
            const payload = JSON.parse(textContent(result));

            // 100,000,001 × 60% = 60,000,000.6 and × 40% = 40,000,000.4: the extra micro goes to the larger remainder.
            expect(payload.data.recipients).toEqual([
                { uid: 'user-1', role: 'owner', amountMicros: 50_000_001, stripeAccountId: 'acct_owner', accountStatus: 'verified' },
                { uid: 'user-ben', role: 'collaborator', amountMicros: 40_000_000, stripeAccountId: 'acct_ben', accountStatus: 'verified' },
            ]);
            expect(payload.data.stagedNetMicros).toBe(90_000_001);
            expect(payload.data.recoupmentAppliedMicros).toBe(10_000_000);
            expect(payload.data.status).toBe('staged_pending_approval');
            expect(payload.data.heldNetMicros).toBe(0);
            const warnings = payload.warnings.join(' ');
            expect(warnings).toContain("taken from the owner's share only");
            expect(warnings).toContain('Collaborator tax forms are not checked');

            const batchWritten = payoutBatchesAddMock.mock.calls[0][0];
            expect(batchWritten.recipientSource).toBe('ledger_payees');
            expect(batchWritten.payeeBoundReceiptIds).toEqual(['led_v1_bbbbbbbb01']);
            expect(batchWritten.ledgerReceiptIds).toEqual(['led_v1_bbbbbbbb01']);
            expect(batchWritten.recoupmentAppliedMicros).toBe(10_000_000);
            expect(accountsRetrieveMock.mock.calls.map(([id]) => id)).toEqual(['acct_owner', 'acct_ben']);
        });

        it('pays collaborators in full even when recoupment swallows the whole owner share', async () => {
            earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 10_000_000, 'USABC2600001'), marchEarning('e2', 5_000_000)] });
            ledgerGetMock.mockResolvedValue(ledgerDocs(
                ledgerReceipt({ id: 'led_v1_bbbbbbbb02', isrc: 'USABC2600001', recording: [['Ada Writer', 500_000, 'user-1'], ['Ben Producer', 500_000, 'user-ben']] }),
            ));
            balancesGetMock.mockResolvedValue({ docs: [{ data: () => ({ balanceMicros: 999_000_000 }) }] });
            users['user-ben'] = { stripeConnectAccountId: 'acct_ben' };
            accounts.acct_ben = verifiedAccount;

            const result = await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));
            const payload = JSON.parse(textContent(result));

            expect(payload.data.recipients).toEqual([
                { uid: 'user-ben', role: 'collaborator', amountMicros: 5_000_000, stripeAccountId: 'acct_ben', accountStatus: 'verified' },
            ]);
            expect(payload.data.recoupmentAppliedMicros).toBe(10_000_000);
            expect(payload.data.stagedNetMicros).toBe(5_000_000);
        });

        it('blocks the whole batch when any one payee cannot be paid', async () => {
            earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 20_000_000, 'USABC2600001')] });
            ledgerGetMock.mockResolvedValue(ledgerDocs(
                ledgerReceipt({ id: 'led_v1_bbbbbbbb03', isrc: 'USABC2600001', recording: [['Ada Writer', 500_000, 'user-1'], ['Ben Producer', 500_000, 'user-ben']] }),
            ));
            users['user-1'] = { stripeConnectAccountId: 'acct_owner' };
            users['user-ben'] = {};
            accounts.acct_owner = verifiedAccount;

            const result = await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));
            const payload = JSON.parse(textContent(result));

            expect(payload.data.status).toBe('blocked_unpayable_recipient');
            expect(payoutBatchesAddMock.mock.calls[0][0].status).toBe('blocked_unpayable_recipient');
            expect(payload.warnings.join(' ')).toContain('BLOCKING: collaborator user-ben (10000000 micros)');
            expect(payload.warnings.join(' ')).toContain('cannot proceed to approval until every payee can be paid');
        });

        it('pays a sole signed line to its payee, not to the owner', async () => {
            earningsGetMock.mockResolvedValue({ docs: [marchEarning('e1', 7_000_000, 'USABC2600001')] });
            ledgerGetMock.mockResolvedValue(ledgerDocs(
                ledgerReceipt({ id: 'led_v1_bbbbbbbb04', isrc: 'USABC2600001', recording: [['Ben Producer', 1_000_000, 'user-ben']] }),
            ));
            users['user-ben'] = { stripeConnectAccountId: 'acct_ben' };
            accounts.acct_ben = verifiedAccount;

            const result = await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));
            const payload = JSON.parse(textContent(result));

            expect(payload.data.recipients).toEqual([
                { uid: 'user-ben', role: 'collaborator', amountMicros: 7_000_000, stripeAccountId: 'acct_ben', accountStatus: 'verified' },
            ]);
        });

        it('holds a shared split when even one line lacks a signed payee, and holds a negative net on a signed split', async () => {
            earningsGetMock.mockResolvedValue({ docs: [
                marchEarning('e1', 30_000_000, 'USABC2600001'),
                marchEarning('e2', -4_000_000, 'USABC2600002'),
                marchEarning('e3', 2_000_000),
            ] });
            ledgerGetMock.mockResolvedValue(ledgerDocs(
                ledgerReceipt({ id: 'led_v1_bbbbbbbb05', isrc: 'USABC2600001', recording: [['Ada Writer', 500_000, 'user-1'], ['Ben Producer', 500_000]] }),
                ledgerReceipt({ id: 'led_v1_bbbbbbbb06', isrc: 'USABC2600002', recording: [['Ada Writer', 500_000, 'user-1'], ['Ben Producer', 500_000, 'user-ben']] }),
            ));
            users['user-1'] = { stripeConnectAccountId: 'acct_owner' };
            accounts.acct_owner = verifiedAccount;

            const result = await stageStripePayouts.handler({ artistId: 'user-1', payoutPeriod: '2026-03' }, context('user-1'));
            const payload = JSON.parse(textContent(result));

            expect(payload.data.heldEarnings).toEqual([
                { isrc: 'USABC2600001', netMicros: 30_000_000, reason: 'multi_party_locked_split', ledgerReceiptId: 'led_v1_bbbbbbbb05' },
                { isrc: 'USABC2600002', netMicros: -4_000_000, reason: 'negative_split_net', ledgerReceiptId: 'led_v1_bbbbbbbb06' },
            ]);
            expect(payload.data.recipients).toEqual([
                { uid: 'user-1', role: 'owner', amountMicros: 2_000_000, stripeAccountId: 'acct_owner', accountStatus: 'verified' },
            ]);
            expect(payoutBatchesAddMock.mock.calls[0][0].recipientSource).toBe('artist_sole');
            expect(payload.warnings.join(' ')).toContain('Reconcile it by hand');
        });
    });

    it('still fails closed with FORBIDDEN for cross-tenant artistId', async () => {
        const result = await stageStripePayouts.handler(
            { artistId: 'someone-else', payoutPeriod: '2026-03' },
            context('user-1'),
        );
        const payload = JSON.parse(textContent(result));
        expect(result.isError).toBe(true);
        expect(payload.error.code).toBe('FORBIDDEN');
        expect(payoutJobsAddMock).not.toHaveBeenCalled();
        expect(payoutBatchesAddMock).not.toHaveBeenCalled();
    });
});
