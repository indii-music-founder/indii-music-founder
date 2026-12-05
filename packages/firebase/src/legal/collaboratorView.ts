import {
    CollaboratorViewSchema,
    MAX_COLLABORATIONS,
    MAX_COLLABORATOR_PAYOUT_EVENTS,
    type CollaboratorAgreement,
    type CollaboratorAgreementStatus,
    type CollaboratorPayout,
    type CollaboratorShareLine,
    type CollaboratorView,
    type CollaboratorViewRequest,
    type CollaboratorWaitingPayout,
} from '@indii/shared';
import { signerIdFor, type AgreementRecord } from './agreements';
import { COLLABORATION_SCHEMA_VERSION, type CollaborationRecord } from './collaborations';

/**
 * Builds a collaborator's view (BOS plan §6.1) on the server, where the
 * owner-scoped records can be read:
 * - the signer's own `users/{uid}/collaborations` index says which agreements;
 * - each owner's live agreement gives the status and this signer's share
 *   lines, and is shown only while it still names this account as the signer;
 * - each owner's `payout.transfer_settled` / `payout.transfer_failed` events
 *   naming this account as payee give the payouts;
 * - each owner's `payout.batch_staged` events listing this account as a
 *   recipient give money waiting on this account's payout setup, from the
 *   latest revision of each batch that has not since paid this account.
 * Other recipients, amounts and names never leave the server.
 */

type Data = Record<string, unknown>;
const TRANSFER_EVENT_TYPES = new Set(['payout.transfer_settled', 'payout.transfer_failed']);

const isRecord = (value: unknown): value is Data => typeof value === 'object' && value !== null && !Array.isArray(value);
const isText = (value: unknown, max = 500): value is string => typeof value === 'string' && value.length > 0 && value.length <= max;

function parseCollaboration(id: string, data: Data | undefined): (CollaborationRecord & { collaborationId: string }) | null {
    if (!data || data.schemaVersion !== COLLABORATION_SCHEMA_VERSION) return null;
    const { ownerUid, agreementId, releaseId, signerId, holderName, songTitle, signedAt } = data;
    if (!isText(ownerUid, 200) || !isText(agreementId, 100) || !isText(signerId, 100) || !isText(holderName, 200)) return null;
    if (typeof songTitle !== 'string' || !isText(signedAt, 40) || id !== `${ownerUid}_${agreementId}`) return null;
    return {
        collaborationId: id,
        schemaVersion: COLLABORATION_SCHEMA_VERSION,
        ownerUid,
        agreementId,
        releaseId: typeof releaseId === 'string' ? releaseId : '',
        signerId,
        holderName,
        songTitle,
        signedAt,
    };
}

function shareLinesFor(agreement: AgreementRecord, signerId: string): CollaboratorShareLine[] {
    const lines: CollaboratorShareLine[] = [];
    for (const section of ['composition', 'recording'] as const) {
        for (const line of agreement.fields?.[section] ?? []) {
            if (signerIdFor(line.holderName) === signerId) lines.push({ section, role: line.role, shareBasisUnits: line.shareBasisUnits });
        }
    }
    return lines;
}

function toAgreement(
    entry: CollaborationRecord & { collaborationId: string },
    agreement: AgreementRecord | undefined,
    uid: string,
    withText: boolean,
): CollaboratorAgreement {
    const base = {
        collaborationId: entry.collaborationId,
        agreementId: entry.agreementId,
        songTitle: entry.songTitle,
        holderName: entry.holderName,
        signedAt: entry.signedAt,
    };
    if (!agreement || agreement.ownerUid !== entry.ownerUid || !isRecord(agreement.signers)) {
        return { ...base, status: 'unavailable', signedCount: 0, signerCount: 0, shares: [] };
    }
    const signers = Object.values(agreement.signers);
    const counts = { signedCount: signers.filter(signer => signer.status === 'signed').length, signerCount: signers.length };
    const signer = agreement.signers[entry.signerId];
    // A cancelled sheet, or one the artist restarted after cancelling (its signatures reset), no longer carries this signature.
    if (agreement.status === 'voided' || signer?.signerUid !== uid || signer.status !== 'signed') {
        return { ...base, status: 'cancelled', ...counts, shares: [] };
    }
    const status: CollaboratorAgreementStatus = agreement.status === 'executed' ? 'in_effect' : 'awaiting_others';
    return {
        ...base,
        status,
        ...counts,
        shares: shareLinesFor(agreement, entry.signerId),
        ...(withText ? { text: agreement.text, textHash: agreement.textHash } : {}),
    };
}

interface TransferEvent { batchKey: string; payout: Omit<CollaboratorPayout, 'fromSongs'>; ownerUid: string }

function parseTransferEvent(ownerUid: string, data: Data | undefined, uid: string): TransferEvent | null {
    if (!data || !TRANSFER_EVENT_TYPES.has(String(data.eventType))) return null;
    const details = data.details;
    const subject = data.subject;
    if (!isRecord(details) || !isRecord(subject) || details.payeeUid !== uid) return null;
    const { payoutPeriod, amountMicros, attempt } = details;
    if (!isText(payoutPeriod, 40) || !Number.isSafeInteger(amountMicros) || (amountMicros as number) < 0) return null;
    if (!Number.isSafeInteger(attempt) || (attempt as number) < 1 || !isText(data.occurredAt, 40) || !isText(subject.entityId, 200)) return null;
    return {
        ownerUid,
        batchKey: `${ownerUid}|${subject.entityId}`,
        payout: {
            payoutPeriod,
            amountMicros: amountMicros as number,
            attempt: attempt as number,
            state: data.eventType === 'payout.transfer_settled' ? 'sent' : 'failed',
            occurredAt: data.occurredAt,
        },
    };
}

interface StagedEvent {
    ownerUid: string;
    batchKey: string;
    revision: number;
    waiting: Omit<CollaboratorWaitingPayout, 'fromSongs'> | null;
}

/** This account's line in a `payout.batch_staged` event; null when the event is malformed or does not list it. */
function parseStagedEvent(ownerUid: string, data: Data | undefined, uid: string): StagedEvent | null {
    if (!data || data.eventType !== 'payout.batch_staged' || !isRecord(data.details) || !isRecord(data.subject)) return null;
    const { details, subject } = data;
    const { payoutPeriod, revision, recipientUids, waitingPayeeUids, waitingAmountsMicros, waitingAccountStatuses } = details;
    if (!isText(payoutPeriod, 40) || !Number.isSafeInteger(revision) || !isText(subject.entityId, 200) || !isText(data.occurredAt, 40)) return null;
    if (!Array.isArray(recipientUids) || !recipientUids.includes(uid)) return null;
    const batchKey = `${ownerUid}|${subject.entityId}`;
    const index = Array.isArray(waitingPayeeUids) ? waitingPayeeUids.indexOf(uid) : -1;
    if (index < 0) return { ownerUid, batchKey, revision: revision as number, waiting: null };
    const amountMicros = Array.isArray(waitingAmountsMicros) ? waitingAmountsMicros[index] : undefined;
    if (typeof amountMicros !== 'number' || !Number.isSafeInteger(amountMicros) || amountMicros < 0) return null;
    const status = Array.isArray(waitingAccountStatuses) ? waitingAccountStatuses[index] : undefined;
    return {
        ownerUid,
        batchKey,
        revision: revision as number,
        waiting: {
            payoutPeriod,
            amountMicros,
            reason: status === 'missing' ? 'no_payout_account' : 'payout_account_not_ready',
            stagedAt: data.occurredAt,
        },
    };
}

/** Per batch, the latest staged revision's waiting line, unless a transfer to this account has since been sent. */
function stillWaiting(staged: StagedEvent[], transfers: TransferEvent[]): Array<StagedEvent & { waiting: NonNullable<StagedEvent['waiting']> }> {
    const latest = new Map<string, StagedEvent>();
    for (const event of staged) {
        const current = latest.get(event.batchKey);
        if (!current || event.revision > current.revision) latest.set(event.batchKey, event);
    }
    const sent = new Set(transfers.filter(transfer => transfer.payout.state === 'sent').map(transfer => transfer.batchKey));
    return [...latest.values()].filter((event): event is StagedEvent & { waiting: NonNullable<StagedEvent['waiting']> } =>
        event.waiting !== null && !sent.has(event.batchKey));
}

/** One line per batch: a settled transfer is final; otherwise the latest failed attempt. */
function latestPerBatch(events: TransferEvent[]): TransferEvent[] {
    const byBatch = new Map<string, TransferEvent>();
    for (const event of events) {
        const current = byBatch.get(event.batchKey);
        const better = !current
            || (event.payout.state === 'sent' && current.payout.state !== 'sent')
            || (event.payout.state === current.payout.state && event.payout.attempt > current.payout.attempt);
        if (better) byBatch.set(event.batchKey, event);
    }
    return [...byBatch.values()];
}

export async function buildCollaboratorView(
    firestore: FirebaseFirestore.Firestore,
    uid: string,
    request: CollaboratorViewRequest,
): Promise<CollaboratorView> {
    const indexSnap = await firestore.collection(`users/${uid}/collaborations`).limit(MAX_COLLABORATIONS + 1).get();
    let truncated = indexSnap.size > MAX_COLLABORATIONS;
    const entries = indexSnap.docs.slice(0, MAX_COLLABORATIONS)
        .map(doc => parseCollaboration(doc.id, doc.data()))
        .filter((entry): entry is NonNullable<typeof entry> => entry !== null);
    if (request.collaborationId && !entries.some(entry => entry.collaborationId === request.collaborationId)) {
        const requested = await firestore.doc(`users/${uid}/collaborations/${request.collaborationId}`).get();
        const entry = requested.exists ? parseCollaboration(requested.id, requested.data()) : null;
        if (entry) entries.push(entry);
    }

    const references = [
        firestore.doc(`users/${uid}`),
        ...entries.map(entry => firestore.doc(`users/${entry.ownerUid}/agreements/${entry.agreementId}`)),
    ];
    const [userSnap, ...agreementSnaps] = await firestore.getAll(...references);
    const agreements = entries.map((entry, index) => {
        const snap = agreementSnaps[index];
        return toAgreement(entry, snap?.exists ? snap.data() as AgreementRecord : undefined, uid, entry.collaborationId === request.collaborationId);
    });

    const owners = [...new Set(entries.map(entry => entry.ownerUid))].sort();
    const eventPages = await Promise.all(owners.map(ownerUid => {
        const events = firestore.collection(`users/${ownerUid}/musicCatalogEvents`);
        return Promise.all([
            events.where('details.payeeUid', '==', uid).limit(MAX_COLLABORATOR_PAYOUT_EVENTS + 1).get(),
            events.where('details.recipientUids', 'array-contains', uid).limit(MAX_COLLABORATOR_PAYOUT_EVENTS + 1).get(),
        ]).then(([transferPage, stagedPage]) => ({ ownerUid, transferPage, stagedPage }));
    }));
    const transfers: TransferEvent[] = [];
    const staged: StagedEvent[] = [];
    for (const { ownerUid, transferPage, stagedPage } of eventPages) {
        if (transferPage.size > MAX_COLLABORATOR_PAYOUT_EVENTS || stagedPage.size > MAX_COLLABORATOR_PAYOUT_EVENTS) truncated = true;
        for (const doc of transferPage.docs.slice(0, MAX_COLLABORATOR_PAYOUT_EVENTS)) {
            const event = parseTransferEvent(ownerUid, doc.data(), uid);
            if (event) transfers.push(event);
        }
        for (const doc of stagedPage.docs.slice(0, MAX_COLLABORATOR_PAYOUT_EVENTS)) {
            const event = parseStagedEvent(ownerUid, doc.data(), uid);
            if (event) staged.push(event);
        }
    }
    const songsByOwner = new Map<string, string[]>();
    for (const entry of entries) {
        if (!entry.songTitle) continue;
        const songs = songsByOwner.get(entry.ownerUid) ?? [];
        if (!songs.includes(entry.songTitle)) songs.push(entry.songTitle);
        songsByOwner.set(entry.ownerUid, songs);
    }
    const payouts = latestPerBatch(transfers)
        .map(event => ({ ...event.payout, fromSongs: [...(songsByOwner.get(event.ownerUid) ?? [])].sort() }))
        .sort((a, b) => (a.occurredAt < b.occurredAt ? 1 : a.occurredAt > b.occurredAt ? -1 : 0));

    const waiting = stillWaiting(staged, transfers)
        .map(event => ({ ...event.waiting, fromSongs: [...(songsByOwner.get(event.ownerUid) ?? [])].sort() }))
        .sort((a, b) => (a.stagedAt < b.stagedAt ? 1 : a.stagedAt > b.stagedAt ? -1 : 0));

    const user = userSnap?.exists ? userSnap.data() ?? {} : {};
    const linked = isText(user.stripeConnectAccountId, 200) || isText(user.stripeAccountId, 200);

    return CollaboratorViewSchema.parse({
        agreements: agreements.sort((a, b) => (a.signedAt < b.signedAt ? 1 : a.signedAt > b.signedAt ? -1 : 0)),
        payouts,
        waiting,
        payoutAccount: linked ? 'linked' : 'not_linked',
        truncated,
    });
}
