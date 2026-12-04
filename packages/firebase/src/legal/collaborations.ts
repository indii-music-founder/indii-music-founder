import { Timestamp } from 'firebase-admin/firestore';

/**
 * Collaborator funnel (docs/plans/deel-patterns-bos-plan-2026-11-28.md §6.1).
 *
 * When someone signs another artist's split sheet, the signing transaction
 * also writes:
 * - `users/{signerUid}/collaborations/{ownerUid}_{agreementId}`: an index of
 *   the agreements this account signed for someone else. The signer reads it;
 *   only the server writes it. It holds pointers and the song title only: the
 *   agreement's status and share lines are read live from the owner's
 *   agreement, so nothing here can drift from what was signed.
 * - `foundingArtistEvents/{signerUid}_collaborator_signoff`: once per account,
 *   the first time it signs for someone else, with
 *   `source: 'collaborator_signoff'` and the inviting artist's uid. No names or
 *   emails.
 *
 * An owner signing their own sheet is not a collaboration and records neither.
 */

export const COLLABORATION_SCHEMA_VERSION = 'collaboration.v1';
export const COLLABORATOR_SIGNOFF_SOURCE = 'collaborator_signoff';
/** Same collection as `FOUNDING_ARTIST_EVENTS_COLLECTION` in foundingArtist/waitlist.ts (a test pins them together). */
export const COLLABORATOR_SIGNOFF_EVENTS_COLLECTION = 'foundingArtistEvents';

export interface CollaborationRecord {
    schemaVersion: typeof COLLABORATION_SCHEMA_VERSION;
    ownerUid: string;
    agreementId: string;
    releaseId: string;
    signerId: string;
    holderName: string;
    songTitle: string;
    signedAt: string;
}

export const collaborationPath = (signerUid: string, ownerUid: string, agreementId: string) =>
    `users/${signerUid}/collaborations/${ownerUid}_${agreementId}`;

export const collaboratorSignoffEventPath = (signerUid: string) =>
    `${COLLABORATOR_SIGNOFF_EVENTS_COLLECTION}/${signerUid}_${COLLABORATOR_SIGNOFF_SOURCE}`;

/** The attribution event, written only when the account has none yet. */
export function collaboratorSignoffEvent(input: { signerUid: string; ownerUid: string; agreementId: string; at: Date }) {
    return {
        uid: input.signerUid,
        type: COLLABORATOR_SIGNOFF_SOURCE,
        source: COLLABORATOR_SIGNOFF_SOURCE,
        invitedByUid: input.ownerUid,
        agreementId: input.agreementId,
        // A Timestamp like the other founding-artist events, so the collection sorts by one type.
        createdAt: Timestamp.fromDate(input.at),
    };
}
