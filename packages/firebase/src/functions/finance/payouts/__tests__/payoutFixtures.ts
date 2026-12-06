import { createHash } from 'node:crypto';
import { createFakeFirestore } from './fakeFirestore';

/** Seeds for payout tests: an owner, one signed two-payee release with a schedule, and earnings. */

export const OWNER = 'u-owner';
export const ISRC = 'USABC2600001';
const sha = (...parts: string[]) => createHash('sha256').update(parts.join('\0')).digest('hex');

export type Fake = ReturnType<typeof createFakeFirestore>;

export function receipt(id: string, isrc: string, recording: Array<{ collaboratorId: string; shareBasisUnits: number; payeeUid?: string }>) {
    return {
        id, userId: OWNER, schemaVersion: 'admin-ledger-receipt.v1', masterHash: 'a'.repeat(64), storageGeneration: '1700000000000000',
        splits: { recording, publishing: [{ collaboratorId: recording[0]!.collaboratorId, shareBasisUnits: 1_000_000 }] },
        signatories: recording.map(line => ({ collaboratorId: line.collaboratorId, method: 'agreement@v1', signedAt: '2026-02-01T00:00:00.000Z', receiptHash: 'b'.repeat(64) })),
        identifiers: { isrc }, lockedAt: '2026-02-01T00:00:00.000Z',
    };
}

export function seedPayees(fake: Fake) {
    fake.docs.set(`users/${OWNER}`, { stripeConnectAccountId: 'acct_owner' });
    fake.docs.set('users/u-ben', { stripeConnectAccountId: 'acct_ben' });
    fake.docs.set('users/u-cy', { stripeConnectAccountId: 'acct_cy' });
}

export function seedEarning(fake: Fake, id: string, netRevenueMicros: number, opts: { isrc?: string; month?: string; recouped?: number } = {}) {
    const month = opts.month ?? '2026-03';
    fake.docs.set(`earnings/${id}`, {
        userId: OWNER, netRevenueMicros, sourceReceiptId: 'dsr-1',
        ...(opts.isrc ? { isrc: opts.isrc } : {}),
        period: { startDate: `${month}-01`, endDate: `${month}-28` },
    });
    if (opts.recouped !== undefined) {
        fake.docs.set(`royalty_report_claims/allocation_${sha(OWNER, 'dsr-1', id).slice(0, 48)}`, { recoupmentAppliedMicros: opts.recouped });
    }
}

/**
 * Ada (the owner) 60%, Ben 40%, both signed; release rel-1 has a schedule
 * naming the receipt. With `withCy`, Ada 50%, Ben 30% and Cy 20%.
 */
export function seedScheduledRelease(fake: Fake, terms: { cadence?: string; minimumPayoutMicros?: number; withCy?: boolean } = {}) {
    fake.docs.set(`users/${OWNER}/admin_ledger/led_v1_aaaaaaaa01`, receipt('led_v1_aaaaaaaa01', 'US-ABC-26-00001', terms.withCy ? [
        { collaboratorId: 'Ada', shareBasisUnits: 500_000, payeeUid: OWNER },
        { collaboratorId: 'Ben', shareBasisUnits: 300_000, payeeUid: 'u-ben' },
        { collaboratorId: 'Cy', shareBasisUnits: 200_000, payeeUid: 'u-cy' },
    ] : [
        { collaboratorId: 'Ada', shareBasisUnits: 600_000, payeeUid: OWNER },
        { collaboratorId: 'Ben', shareBasisUnits: 400_000, payeeUid: 'u-ben' },
    ]));
    fake.docs.set(`users/${OWNER}/payout_schedules/rel-1`, {
        schemaVersion: 'payout-schedule.v1', ownerUid: OWNER, releaseId: 'rel-1',
        cadence: terms.cadence ?? 'monthly', minimumPayoutMicros: terms.minimumPayoutMicros ?? 0,
        receipts: [{ masterHash: 'm1', ledgerReceiptId: 'led_v1_aaaaaaaa01', isrc: 'US-ABC-26-00001' }],
        payeeUids: terms.withCy ? ['u-ben', 'u-cy', OWNER] : ['u-ben', OWNER], createdAt: '2026-02-02T00:00:00.000Z', updatedAt: '2026-02-02T00:00:00.000Z',
    });
}
