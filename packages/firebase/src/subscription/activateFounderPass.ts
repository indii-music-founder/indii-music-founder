/**
 * Firebase Cloud Function: Activate Founders Pass (Manual Flow)
 *
 * Called manually by an Admin after receiving alternative payments (Cash App, Wire).
 * This function:
 *   1. Verifies the caller is an Admin
 *   2. Checks that fewer than 11 founder seats have been occupied
 *   3. Checks if targetUid is already a founder to avoid duplicates
 *   4. Sanitizes displayName input (whitelist characters, enforce length)
 *   5. Generates a SHA-256 agreement hash as the founder's receipt
 *   6. Writes the founder record to Firestore
 *   7. Sets the user's subscription tier to FOUNDER (lifetime)
 *   8. Republishes the public founder record (founders_meta/summary.founders:
 *      seat, name, joinedAt, verificationHash, agreementVersion), which anyone
 *      can read and which indii.music/founders shows and verifies
 *
 * Security:
 *   - Caller must be an Admin
 *   - Seat count is checked inside a Firestore transaction (no double-seating)
 *   - displayName is sanitized (character whitelist + length cap)
 *   - The public record carries no uid; founders/{uid} is readable only by
 *     its founder and admins
 */

import { onCall, HttpsError } from 'firebase-functions/v2/https';
import { getFirestore, FieldValue } from 'firebase-admin/firestore';
import { createHash, randomUUID } from 'crypto';
import { arcjetKey } from '../config/secrets';
import { parsePublicFounders, type PublicFounderRecord } from '@indii/shared';
import { SubscriptionTier } from '../shared/subscription/types';
import { writeFounderEntitlementGrant } from '../functions/auth/entitlements';
import { protectAuthenticatedApiRequest } from '../functions/security/arcjet';
import { validateAppCheckV2 } from '../middleware/appCheck';

// 11 seats: the builder's i-i Founder seat + 10 paid Founder buy-in seats (#2-#11).
const MAX_FOUNDER_SEATS = 11;
const RESERVED_INTERNAL_FOUNDER_SEATS = 1;
const AGREEMENT_VERSION = '1.0.0';

/** Maximum allowed length for founder display names */
const MAX_DISPLAY_NAME_LENGTH = 64;

/**
 * Regex for allowed displayName characters.
 * Permits Unicode letters, digits, spaces, hyphens, underscores, apostrophes,
 * and periods. Rejects control characters, angle brackets, backticks, etc.
 */
const DISPLAY_NAME_PATTERN = /^[\p{L}\p{N}\s\-_'.]+$/u;

export interface ActivateFounderPassParams {
    targetUid: string;
    /** Founder's chosen public name or handle */
    displayName: string;
}

export interface ActivateFounderPassResult {
    seat: number;
    verificationHash: string;
    joinedAt: string;
    message: string;
}

/**
 * Sanitize and validate a founder display name.
 * Throws HttpsError if the name is invalid.
 */
function sanitizeDisplayName(raw: string): string {
    const trimmed = raw.trim();

    if (trimmed.length === 0) {
        throw new HttpsError('invalid-argument', 'Display name cannot be empty.');
    }
    if (trimmed.length > MAX_DISPLAY_NAME_LENGTH) {
        throw new HttpsError(
            'invalid-argument',
            `Display name must be ${MAX_DISPLAY_NAME_LENGTH} characters or fewer.`
        );
    }
    if (!DISPLAY_NAME_PATTERN.test(trimmed)) {
        throw new HttpsError(
            'invalid-argument',
            'Display name contains invalid characters. Letters, digits, spaces, hyphens, underscores, apostrophes, and periods are allowed.'
        );
    }

    return trimmed;
}

/**
 * Generate SHA-256 agreement hash: SHA-256("{name}|{AGREEMENT_VERSION}|{joinedAt}")
 */
function generateAgreementHash(name: string, joinedAt: string): string {
    return createHash('sha256')
        .update(`${name}|${AGREEMENT_VERSION}|${joinedAt}`)
        .digest('hex');
}

export const activateFounderPass = onCall({
    secrets: [arcjetKey],
    timeoutSeconds: 120,
    memory: '512MiB',
    enforceAppCheck: false,
}, async (request): Promise<ActivateFounderPassResult> => {
    const { targetUid, displayName } = request.data as ActivateFounderPassParams;

    // Admin Guard
    if (!request.auth || request.auth.token.admin !== true) {
        throw new HttpsError('permission-denied', 'Must be an admin to activate a founder pass.');
    }

    if (request.auth.token?.email_verified === false || request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
        throw new HttpsError('unauthenticated', 'A verified signed-in admin is required.');
    }

    validateAppCheckV2(request);

    if (request.rawRequest) {
        const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
            userId: request.auth.uid,
            policy: 'admin',
            operationId: `activate-founder-pass:${randomUUID()}`,
        });
        if (!protection.allowed) {
            throw new HttpsError(
                protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                protection.message,
            );
        }
    }

    if (!targetUid || !displayName?.trim()) {
        throw new HttpsError('invalid-argument', 'targetUid and displayName are required.');
    }

    // ── Input sanitization ──────────────────────────────────────────────
    const name = sanitizeDisplayName(displayName);

    const db = getFirestore();

    const joinedAt = new Date().toISOString();
    const verificationHash = generateAgreementHash(name, joinedAt);

    // 2. Check seat count + write records in a transaction (no double-seating)
    let seat: number;
    try {
        seat = await db.runTransaction(async (tx) => {
            // === ALL READS MUST COME FIRST IN FIRESTORE TRANSACTIONS ===
            
            // 1. Count existing founders
            const foundersSnap = await tx.get(db.collection('founders'));
            const hasInternalSeatInFirestore = foundersSnap.docs.some((doc) => doc.get('seat') === 1);
            const occupiedSeatCount = foundersSnap.size + (hasInternalSeatInFirestore ? 0 : RESERVED_INTERNAL_FOUNDER_SEATS);

            if (occupiedSeatCount >= MAX_FOUNDER_SEATS) {
                throw new HttpsError('resource-exhausted', 'All 11 founder seats have been claimed.');
            }

            // 2. Check this user hasn't already activated a founder pass
            const existingRef = db.collection('founders').doc(targetUid);
            const existing = await tx.get(existingRef);
            if (existing.exists) {
                throw new HttpsError('already-exists', 'This user already has a founders pass activated.');
            }

            // 3. Read the public founders_meta/summary counter for the landing page
            const metaRef = db.collection('founders_meta').doc('summary');
            const metaSnap = await tx.get(metaRef);

            // === ALL WRITES MUST GO AFTER READS ===
            const seatNumber = occupiedSeatCount + 1;

            // Write founder record to Firestore
            tx.set(existingRef, {
                seat: seatNumber,
                name,
                joinedAt,
                verificationHash,
                agreementVersion: AGREEMENT_VERSION,
                uid: targetUid,
                createdAt: FieldValue.serverTimestamp(),
                activatedBy: request.auth?.uid,
            });

            // Update subscription tier to FOUNDER (lifetime)
            tx.set(db.collection('subscriptions').doc(targetUid), {
                tier: SubscriptionTier.FOUNDER,
                status: 'active',
                currentPeriodStart: Date.now(),
                // Lifetime — set end far in the future (year 2099)
                currentPeriodEnd: new Date('2099-01-01').getTime(),
                cancelAtPeriodEnd: false,
                updatedAt: Date.now(),
            }, { merge: true });

            // Update user profile to ensure UI download gates recognize founder status
            tx.set(db.collection('users').doc(targetUid), {
                isFounder: true,
                subscriptionTier: SubscriptionTier.FOUNDER,
                tier: SubscriptionTier.FOUNDER,
            }, { merge: true });

            // Server-owned tier receipt for cost and feature enforcement. The
            // client-readable profile fields above remain presentation data,
            // never the authority for paid access.
            writeFounderEntitlementGrant(tx, db, targetUid, existingRef.path);

            const metaCount: unknown = metaSnap.exists ? metaSnap.data()?.count : undefined;
            const currentMetaCount = typeof metaCount === 'number' ? metaCount : 0;

            // The public record is rebuilt from every founders/{uid} document
            // plus this one, so an entry written before hashes were published
            // (seat 1's backfill) gains its hash here. No uid is published.
            const added: PublicFounderRecord = {
                seat: seatNumber,
                name,
                joinedAt,
                verificationHash,
                agreementVersion: AGREEMENT_VERSION,
            };
            const publicFounders = parsePublicFounders({
                founders: [...foundersSnap.docs.map((founderDoc) => founderDoc.data()), added],
            });

            tx.set(metaRef, {
                count: Math.max(currentMetaCount + 1, seatNumber),
                founders: publicFounders,
                updatedAt: FieldValue.serverTimestamp(),
            }, { merge: true });

            return seatNumber;
        });
    } catch (err) {
        if (err instanceof HttpsError) throw err;
        throw new HttpsError('internal', `Firestore transaction failed: ${err}`);
    }

    const message = `Founder #${seat} activated. The agreement hash is published at indii.music/founders.`;

    return {
        seat,
        verificationHash,
        joinedAt,
        message,
    };
});
