import { createHash, randomBytes } from 'node:crypto';
import { HttpsError } from 'firebase-functions/v2/https';
import {
    canonicalJson,
    renderAgreement,
    resolveSplitSheetFields,
    SPLIT_SHEET_V1,
    type SplitSheetFields,
} from '@indii/shared';
import { recordDomainEventInTransaction } from '../functions/music/canonicalMusicCatalogStore';
import {
    COLLABORATION_SCHEMA_VERSION,
    collaborationPath,
    collaboratorSignoffEvent,
    collaboratorSignoffEventPath,
    type CollaborationRecord,
} from './collaborations';

/**
 * In-app agreement signing (docs/plans/deel-patterns-bos-plan-2026-11-28.md §3.3).
 *
 * Owner decisions (2026-11-29): signing happens in indii (not PandaDoc), v1 is
 * US-only, and template wording needs owner approval. A template that is not
 * approved cannot become an agreement.
 *
 * Stores:
 * - `users/{ownerUid}/agreements/{agreementId}`: owner-readable, server-written.
 * - `agreementSigningLinks/{sha256(token)}`: server-only. The raw token exists
 *   only in the link handed to the owner; one active link per signer, single
 *   use, 14-day expiry. Reissuing a link revokes the previous one.
 * - `users/{signerUid}/collaborations/{ownerUid}_{agreementId}` and, once per
 *   account, `foundingArtistEvents/{signerUid}_collaborator_signoff`: written
 *   when someone signs another artist's sheet (see ./collaborations.ts).
 *
 * A signature records: the signer's account, the name they typed (which must
 * match their name on the sheet), server time, and the text hash they were
 * shown. It proves who agreed to which exact text; it is not a statement that
 * the agreement is legally sufficient. Every transition records its domain
 * event in the same transaction.
 */

export const AGREEMENT_SCHEMA_VERSION = 'agreement.v1';
export const SIGNING_LINK_TTL_MS = 14 * 24 * 60 * 60 * 1000;

export type AgreementStatus = 'draft' | 'signature_requested' | 'partially_signed' | 'executed' | 'voided';

export interface AgreementSigner {
    signerId: string;
    holderName: string;
    status: 'pending' | 'signed';
    activeLinkHash?: string;
    signerUid?: string;
    typedName?: string;
    signedAt?: string;
    signatureHash?: string;
}

export interface AgreementRecord {
    schemaVersion: typeof AGREEMENT_SCHEMA_VERSION;
    agreementId: string;
    ownerUid: string;
    templateId: string;
    templateVersion: number;
    releaseId: string;
    contentHash: string;
    textHash: string;
    text: string;
    fields: SplitSheetFields;
    status: AgreementStatus;
    signers: Record<string, AgreementSigner>;
    /** Monotonic transition counter; event ids are `${eventType}:${agreementId}:${version}`. */
    version: number;
    createdAt: string;
    updatedAt: string;
    executedAt?: string;
    voidedAt?: string;
}

interface SigningLink {
    ownerUid: string;
    agreementId: string;
    signerId: string;
    expiresAt: string;
    createdAt: string;
    usedAt?: string;
}

/* ── Firestore port (Admin SDK shape; a test double implements the same) ── */

interface SnapshotLike {
    exists: boolean;
    data(): Record<string, unknown> | undefined;
}
interface TransactionLike {
    get(reference: never): Promise<SnapshotLike>;
    set(reference: never, data: Record<string, unknown>): unknown;
    create(reference: never, data: Record<string, unknown>): unknown;
}
export interface AgreementFirestore {
    doc(path: string): unknown;
    collection(path: string): { doc(id: string): unknown };
    runTransaction<T>(fn: (transaction: TransactionLike) => Promise<T>): Promise<T>;
}

export interface AgreementDeps {
    firestore: AgreementFirestore;
    now(): Date;
    newToken(): string;
}

/* ── helpers ──────────────────────────────────────────────────────────── */

const sha256 = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex');
const agreementPath = (ownerUid: string, agreementId: string) => `users/${ownerUid}/agreements/${agreementId}`;
const linkPath = (tokenHash: string) => `agreementSigningLinks/${tokenHash}`;
const normalizeName = (name: string) => name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase();

export function defaultNewToken(): string {
    return randomBytes(32).toString('base64url');
}

export function signerIdFor(holderName: string): string {
    return `sgn_${sha256(normalizeName(holderName)).slice(0, 16)}`;
}

/** Firestore rejects `undefined`; records are plain JSON. */
function plain<T>(value: T): Record<string, unknown> {
    return JSON.parse(JSON.stringify(value)) as Record<string, unknown>;
}

function recordEvent(
    tx: TransactionLike,
    deps: AgreementDeps,
    agreement: AgreementRecord,
    eventType: 'agreement.generated' | 'agreement.signature_requested' | 'agreement.signed' | 'agreement.voided',
    nowIso: string,
    details: Record<string, string | number | boolean>,
): void {
    recordDomainEventInTransaction(tx, deps.firestore, { kind: 'user', id: agreement.ownerUid }, {
        schemaVersion: 'music-domain-event.v1',
        eventId: `${eventType}:${agreement.agreementId}:${agreement.version}`,
        eventType,
        subject: { entityId: `agreement:${agreement.agreementId}`, entityType: 'agreement' },
        relatedEntities: [],
        occurredAt: nowIso,
        recordedAt: nowIso,
        details: { templateId: agreement.templateId, templateVersion: agreement.templateVersion, status: agreement.status, ...details },
        provenance: { state: 'DOCUMENTED', sourceType: 'SYSTEM', sourceId: 'agreementSigning', evidence: [], observedAt: nowIso },
    });
}

async function readAgreement(tx: TransactionLike, deps: AgreementDeps, ownerUid: string, agreementId: string) {
    const reference = deps.firestore.doc(agreementPath(ownerUid, agreementId));
    const snapshot = await tx.get(reference as never);
    if (!snapshot.exists) throw new HttpsError('not-found', 'That agreement does not exist.');
    return { reference, agreement: snapshot.data() as unknown as AgreementRecord };
}

/** Validates a signing link for the given agreement state; returns the signer it belongs to. */
function assertLinkUsable(link: SigningLink | undefined, tokenHash: string, agreement: AgreementRecord | undefined, nowMs: number): AgreementSigner {
    if (!link || !agreement) throw new HttpsError('not-found', 'This signing link is not valid.');
    if (link.usedAt) throw new HttpsError('failed-precondition', 'This signing link has already been used.');
    if (Date.parse(link.expiresAt) <= nowMs) throw new HttpsError('failed-precondition', 'This signing link has expired. Ask for a new one.');
    if (agreement.status !== 'signature_requested' && agreement.status !== 'partially_signed') {
        throw new HttpsError('failed-precondition', agreement.status === 'voided' ? 'This agreement was cancelled.' : 'This agreement is not open for signing.');
    }
    const signer = agreement.signers[link.signerId];
    if (!signer || signer.activeLinkHash !== tokenHash) throw new HttpsError('failed-precondition', 'This signing link was replaced by a newer one.');
    if (signer.status === 'signed') throw new HttpsError('failed-precondition', 'This person has already signed.');
    return signer;
}

/* ── operations ───────────────────────────────────────────────────────── */

/** Owner creates (or gets back) the split sheet agreement for one of their releases. */
export async function createSplitSheetAgreement(
    deps: AgreementDeps,
    ownerUid: string,
    input: { releaseId: string; effectiveDate: string },
): Promise<{ agreementId: string; created: boolean; status: AgreementStatus }> {
    const releaseSnap = await deps.firestore.runTransaction(tx => tx.get(deps.firestore.doc(`proprietaryIngestionReleases/${input.releaseId}`) as never));
    const release = releaseSnap.exists ? releaseSnap.data() ?? {} : undefined;
    if (!release || release['userId'] !== ownerUid) throw new HttpsError('not-found', 'That release does not exist.');

    const resolution = resolveSplitSheetFields((release['metadata'] ?? {}) as Record<string, unknown>, input.effectiveDate);
    if (!resolution.ok) {
        throw new HttpsError('failed-precondition', 'The release is missing split details.', { issues: resolution.issues });
    }
    const rendered = renderAgreement(SPLIT_SHEET_V1, resolution.fields);
    if (!rendered.signable) throw new HttpsError('failed-precondition', 'This template has not been approved for signing.');

    const agreementId = `agr_${rendered.contentHash.slice(0, 40)}`;
    const reference = deps.firestore.doc(agreementPath(ownerUid, agreementId));
    return deps.firestore.runTransaction(async tx => {
        const existing = await tx.get(reference as never);
        const previous = existing.exists ? existing.data() as unknown as AgreementRecord : null;
        // Same content returns the live agreement. A cancelled one is restarted as a
        // fresh draft under the same id: its version keeps counting, so event ids stay
        // unique, and every earlier link is dead because no signer keeps a link hash.
        if (previous && previous.status !== 'voided') {
            return { agreementId, created: false, status: previous.status };
        }
        const nowIso = deps.now().toISOString();
        const holders = [...new Set([...resolution.fields.composition, ...resolution.fields.recording].map(row => row.holderName))];
        const signers: Record<string, AgreementSigner> = {};
        for (const holderName of holders) {
            const signerId = signerIdFor(holderName);
            if (signers[signerId]) throw new HttpsError('failed-precondition', `"${holderName}" appears under two spellings; use one name per person.`);
            signers[signerId] = { signerId, holderName, status: 'pending' };
        }
        const record: AgreementRecord = {
            schemaVersion: AGREEMENT_SCHEMA_VERSION,
            agreementId,
            ownerUid,
            templateId: rendered.templateId,
            templateVersion: rendered.version,
            releaseId: input.releaseId,
            contentHash: rendered.contentHash,
            textHash: rendered.textHash,
            text: rendered.text,
            fields: resolution.fields,
            status: 'draft',
            signers,
            version: previous ? previous.version + 1 : 1,
            createdAt: nowIso,
            updatedAt: nowIso,
        };
        if (previous) tx.set(reference as never, plain(record));
        else tx.create(reference as never, plain(record));
        recordEvent(tx, deps, record, 'agreement.generated', nowIso, { releaseId: input.releaseId, signerCount: holders.length });
        return { agreementId, created: true, status: record.status };
    });
}

/**
 * Owner issues fresh single-use links for every person who has not signed, or, with
 * `signerIds`, only for those people: everyone else's link keeps working (ISSUE-1818, plan B1).
 */
export async function requestAgreementSignatures(
    deps: AgreementDeps,
    ownerUid: string,
    input: { agreementId: string; signerIds?: string[] },
): Promise<{ links: { signerId: string; holderName: string; token: string; expiresAt: string }[] }> {
    return deps.firestore.runTransaction(async tx => {
        const { reference, agreement } = await readAgreement(tx, deps, ownerUid, input.agreementId);
        if (agreement.status === 'executed' || agreement.status === 'voided') {
            throw new HttpsError('failed-precondition', `This agreement is already ${agreement.status}.`);
        }
        const now = deps.now();
        const nowIso = now.toISOString();
        const expiresAt = new Date(now.getTime() + SIGNING_LINK_TTL_MS).toISOString();
        const links: { signerId: string; holderName: string; token: string; expiresAt: string }[] = [];
        const only = input.signerIds ? new Set(input.signerIds) : undefined;
        if (only) {
            for (const signerId of only) {
                const signer = agreement.signers[signerId];
                if (!signer) throw new HttpsError('invalid-argument', 'That person is not on this agreement.');
                if (signer.status === 'signed') throw new HttpsError('failed-precondition', `${signer.holderName} has already signed.`);
            }
        }
        for (const signer of Object.values(agreement.signers).sort((a, b) => a.signerId.localeCompare(b.signerId))) {
            if (signer.status === 'signed') continue;
            if (only && !only.has(signer.signerId)) continue;
            const token = deps.newToken();
            const tokenHash = sha256(token);
            const link: SigningLink = { ownerUid, agreementId: agreement.agreementId, signerId: signer.signerId, expiresAt, createdAt: nowIso };
            tx.create(deps.firestore.doc(linkPath(tokenHash)) as never, plain(link));
            signer.activeLinkHash = tokenHash; // revokes any earlier link for this person
            links.push({ signerId: signer.signerId, holderName: signer.holderName, token, expiresAt });
        }
        if (agreement.status === 'draft') agreement.status = 'signature_requested';
        agreement.version += 1;
        agreement.updatedAt = nowIso;
        tx.set(reference as never, plain(agreement));
        recordEvent(tx, deps, agreement, 'agreement.signature_requested', nowIso, { linkCount: links.length });
        return { links };
    });
}

/** Any signed-in person holding a valid link sees exactly what they would sign. */
export async function getAgreementForSigning(
    deps: AgreementDeps,
    input: { token: string },
): Promise<{ agreementId: string; holderName: string; text: string; textHash: string; expiresAt: string }> {
    const tokenHash = sha256(input.token);
    return deps.firestore.runTransaction(async tx => {
        const linkSnap = await tx.get(deps.firestore.doc(linkPath(tokenHash)) as never);
        const link = linkSnap.exists ? linkSnap.data() as unknown as SigningLink : undefined;
        const agreementSnap = link ? await tx.get(deps.firestore.doc(agreementPath(link.ownerUid, link.agreementId)) as never) : undefined;
        const agreement = agreementSnap?.exists ? agreementSnap.data() as unknown as AgreementRecord : undefined;
        const signer = assertLinkUsable(link, tokenHash, agreement, deps.now().getTime());
        return { agreementId: agreement!.agreementId, holderName: signer.holderName, text: agreement!.text, textHash: agreement!.textHash, expiresAt: link!.expiresAt };
    });
}

/** Records one signature; the last signature executes the agreement. */
export async function signAgreement(
    deps: AgreementDeps,
    signerUid: string,
    input: { token: string; textHash: string; typedName: string; consent: true },
): Promise<{ agreementId: string; status: AgreementStatus; collaborationId?: string }> {
    if (input.consent !== true) throw new HttpsError('invalid-argument', 'Signing requires explicit consent.');
    const tokenHash = sha256(input.token);
    return deps.firestore.runTransaction(async tx => {
        const linkReference = deps.firestore.doc(linkPath(tokenHash));
        const linkSnap = await tx.get(linkReference as never);
        const link = linkSnap.exists ? linkSnap.data() as unknown as SigningLink : undefined;
        const agreementReference = link ? deps.firestore.doc(agreementPath(link.ownerUid, link.agreementId)) : undefined;
        const agreementSnap = agreementReference ? await tx.get(agreementReference as never) : undefined;
        const agreement = agreementSnap?.exists ? agreementSnap.data() as unknown as AgreementRecord : undefined;
        const nowDate = deps.now();
        const signer = assertLinkUsable(link, tokenHash, agreement, nowDate.getTime());

        if (input.textHash !== agreement!.textHash) {
            throw new HttpsError('failed-precondition', 'The agreement text changed since you opened it. Reload and read it again.');
        }
        if (normalizeName(input.typedName) !== normalizeName(signer.holderName)) {
            throw new HttpsError('invalid-argument', `Type your name exactly as it appears on the sheet: ${signer.holderName}.`);
        }
        if (Object.values(agreement!.signers).some(other => other.signerUid === signerUid && other.signerId !== signer.signerId)) {
            throw new HttpsError('permission-denied', 'This account already signed this agreement for someone else.');
        }
        // Collaborator funnel (§6.1): the last read, before any write.
        const isCollaborator = signerUid !== agreement!.ownerUid;
        const signoffReference = isCollaborator ? deps.firestore.doc(collaboratorSignoffEventPath(signerUid)) : undefined;
        const firstSignoff = signoffReference ? !(await tx.get(signoffReference as never)).exists : false;

        const nowIso = nowDate.toISOString();
        const typedName = input.typedName.trim();
        signer.status = 'signed';
        signer.signerUid = signerUid;
        signer.typedName = typedName;
        signer.signedAt = nowIso;
        signer.signatureHash = sha256(canonicalJson({
            agreementId: agreement!.agreementId,
            textHash: agreement!.textHash,
            signerId: signer.signerId,
            signerUid,
            typedName,
            signedAt: nowIso,
        }));
        delete signer.activeLinkHash;

        const allSigned = Object.values(agreement!.signers).every(other => other.status === 'signed');
        agreement!.status = allSigned ? 'executed' : 'partially_signed';
        if (allSigned) agreement!.executedAt = nowIso;
        agreement!.version += 1;
        agreement!.updatedAt = nowIso;

        tx.set(linkReference as never, plain({ ...link!, usedAt: nowIso }));
        tx.set(agreementReference as never, plain(agreement!));
        if (isCollaborator) {
            const collaboration: CollaborationRecord = {
                schemaVersion: COLLABORATION_SCHEMA_VERSION,
                ownerUid: agreement!.ownerUid,
                agreementId: agreement!.agreementId,
                releaseId: agreement!.releaseId,
                signerId: signer.signerId,
                holderName: signer.holderName,
                songTitle: agreement!.fields.songTitle,
                signedAt: nowIso,
            };
            tx.set(deps.firestore.doc(collaborationPath(signerUid, agreement!.ownerUid, agreement!.agreementId)) as never, plain(collaboration));
            if (firstSignoff) {
                tx.set(signoffReference as never, collaboratorSignoffEvent({
                    signerUid, ownerUid: agreement!.ownerUid, agreementId: agreement!.agreementId, at: nowDate,
                }));
            }
        }
        if (allSigned) {
            recordEvent(tx, deps, agreement!, 'agreement.signed', nowIso, {
                releaseId: agreement!.releaseId,
                signerCount: Object.keys(agreement!.signers).length,
                textHash: agreement!.textHash,
            });
        }
        return {
            agreementId: agreement!.agreementId,
            status: agreement!.status,
            // Lets the signing page offer the collaborator's own view (§6.1); absent when the owner signs their own line.
            ...(isCollaborator ? { collaborationId: `${agreement!.ownerUid}_${agreement!.agreementId}` } : {}),
        };
    });
}

/** Owner cancels an agreement that is not yet executed; every outstanding link stops working. */
export async function voidAgreement(
    deps: AgreementDeps,
    ownerUid: string,
    input: { agreementId: string },
): Promise<{ agreementId: string; status: AgreementStatus }> {
    return deps.firestore.runTransaction(async tx => {
        const { reference, agreement } = await readAgreement(tx, deps, ownerUid, input.agreementId);
        if (agreement.status === 'executed') throw new HttpsError('failed-precondition', 'An executed agreement cannot be cancelled; create a new split sheet instead.');
        if (agreement.status === 'voided') return { agreementId: agreement.agreementId, status: agreement.status };
        const nowIso = deps.now().toISOString();
        for (const signer of Object.values(agreement.signers)) delete signer.activeLinkHash;
        agreement.status = 'voided';
        agreement.voidedAt = nowIso;
        agreement.version += 1;
        agreement.updatedAt = nowIso;
        tx.set(reference as never, plain(agreement));
        recordEvent(tx, deps, agreement, 'agreement.voided', nowIso, {});
        return { agreementId: agreement.agreementId, status: agreement.status };
    });
}
