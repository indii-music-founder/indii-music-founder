/**
 * Item 253: Firestore Security Rules Unit Tests
 *
 * Tests run against the Firebase Emulator (localhost:8080).
 * Requires: firebase emulators:start --only firestore
 *
 * Run via: npm run test:rules
 *
 * The suite fails closed when the emulator is unavailable. CI must start it
 * with firebase emulators:exec so a missing emulator can never look green.
 *
 * Coverage:
 *  - Unauthenticated access denial
 *  - Owner-only access for user documents / subcollections
 *  - Cross-user access denial
 *  - Anonymous user blocked from commercial operations
 *  - Organization deletion hard-blocked (allow delete: if false)
 *  - Tax profile deletion hard-blocked (allow delete: if false)
 *  - ISRC update/delete hard-blocked (immutable identifiers)
 *  - Rate-limit docId format enforcement
 *  - Finance collections (revenue, expenses) owner-only
 *  - License reads: verified users only, anonymous denied
 *  - ddexReleases: verified + org-member only, anonymous denied
 *  - Asset version graph (assetVersions): owner-only write/read
 */

import {
    toolApprovalClaimPatch, toolApprovalCompletionPatch, toolApprovalConsentPatch, toolApprovalDenyPatch,
} from '@indii/shared';
import {
    initializeTestEnvironment,
    assertFails,
    assertSucceeds,
    type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
    doc,
    getDoc,
    setDoc,
    updateDoc,
    deleteDoc,
    serverTimestamp,
    runTransaction,
    writeBatch,
    Timestamp,
    collection,
    getDocs,
    limit,
    query,
    where,
} from 'firebase/firestore';
import { readFileSync } from 'fs';
import { resolve } from 'path';
import { createConnection } from 'net';
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach } from 'vitest';

// ──────────────────────────────────────────────────────────────────────────────
// Constants
// ──────────────────────────────────────────────────────────────────────────────

const PROJECT_ID = 'indii-os-rules-test';
const ALICE_UID = 'alice-uid-001';
const BOB_UID = 'bob-uid-002';
const ANON_UID = 'anon-uid-003';
const ORG_ID = 'org-test-001';
const EMULATOR_HOST = process.env.FIRESTORE_EMULATOR_TEST_HOST ?? 'localhost';
const EMULATOR_PORT = Number(process.env.FIRESTORE_EMULATOR_TEST_PORT ?? 8080);

// Token that simulates an anonymous Firebase session
// `as const` matters: without it `sign_in_provider` widens to `string`, which is
// not assignable to the SDK's `FirebaseSignInProvider` union.
const ANON_TOKEN = { firebase: { sign_in_provider: 'anonymous' } } as const;

// ──────────────────────────────────────────────────────────────────────────────
// Emulator availability check
// ──────────────────────────────────────────────────────────────────────────────

/**
 * Probe whether the Firestore emulator is listening on localhost:8080.
 * Returns true if a TCP handshake succeeds within 2 seconds.
 */
function checkEmulatorAvailable(): Promise<boolean> {
    return new Promise((res) => {
        const socket = createConnection({ host: EMULATOR_HOST, port: EMULATOR_PORT }, () => {
            socket.destroy();
            res(true);
        });
        socket.on('error', () => {
            socket.destroy();
            res(false);
        });
        socket.setTimeout(2000, () => {
            socket.destroy();
            res(false);
        });
    });
}

// ──────────────────────────────────────────────────────────────────────────────
// Main test suite
// ──────────────────────────────────────────────────────────────────────────────

describe('Firestore Security Rules', () => {
    let testEnv: RulesTestEnvironment;
    let emulatorAvailable = false;

    // ── Helpers (safe to define even if emulator is down) ─────────────────
    const verifiedCtx = (uid: string) => testEnv.authenticatedContext(uid);
    const anonCtx = () => testEnv.authenticatedContext(ANON_UID, ANON_TOKEN);
    const unauthCtx = () => testEnv.unauthenticatedContext();
    const orgDoc = (ownerId: string, ...members: string[]) => ({
        name: 'Test Org',
        ownerId: ownerId,
        members: [ownerId, ...members],
        createdAt: Timestamp.now(),
    });

    // ── Lifecycle ────────────────────────────────────────────────────────
    beforeAll(async () => {
        emulatorAvailable = await checkEmulatorAvailable();
        if (!emulatorAvailable) {
            throw new Error(
                'Firestore Emulator is required on localhost:8080. ' +
                'Run: firebase emulators:exec --only firestore,storage "npm run test:rules"'
            );
        }

        const rules = readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8');
        testEnv = await initializeTestEnvironment({
            projectId: PROJECT_ID,
            firestore: { rules, host: EMULATOR_HOST, port: EMULATOR_PORT },
        });
    });

    afterAll(async () => {
        if (testEnv) {
            await testEnv.cleanup();
        }
    });

    afterEach(async () => {
        if (testEnv) {
            await testEnv.clearFirestore();
        }
    });

    /** Guard — call at the start of every `beforeEach` and `it` that touches emulator */
    function requireEmulator() {
        if (!emulatorAvailable) {
            // Using expect + return pattern so the test body is a no-op
            return true;
        }
        return false;
    }

    // ──────────────────────────────────────────────────────────────────────
    // 1. USER DOCUMENTS (/users/{userId})
    // ──────────────────────────────────────────────────────────────────────

    describe('users/{userId}', () => {
        const aliceUserDoc = { id: ALICE_UID, email: 'alice@test.com', role: 'artist', onboarded: true, isPublic: true };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID), aliceUserDoc);
            });
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID)));
        });

        it('unauthenticated: write denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID), aliceUserDoc));
        });

        it('owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'users', ALICE_UID)));
        });

        it('owner: write allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(doc(db, 'users', ALICE_UID), aliceUserDoc));
        });

        it('owner: cannot manufacture privileged profile fields', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID), {
                ...aliceUserDoc,
                roles: ['admin'],
            }));
            await assertFails(setDoc(doc(db, 'users', ALICE_UID), {
                ...aliceUserDoc,
                permissions: ['*'],
            }));
            await assertFails(setDoc(doc(db, 'users', ALICE_UID), {
                ...aliceUserDoc,
                role: 'admin',
            }));
            await assertFails(updateDoc(doc(db, 'users', ALICE_UID), {
                isAdmin: true,
            }));
        });

        it('owner: cannot self-assign a billing tier, founder flag, or entitlement', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(updateDoc(doc(db, 'users', ALICE_UID), {
                tier: 'founder',
            }));
            await assertFails(updateDoc(doc(db, 'users', ALICE_UID), {
                subscriptionTier: 'founder',
            }));
            await assertFails(updateDoc(doc(db, 'users', ALICE_UID), {
                isFounder: true,
            }));
        });

        it('other user: read denied even when a profile is marked public, so email stays private', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID)));
        });

        it('other user: write denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID), aliceUserDoc));
        });
    });

    // Structural authorization-policy checks only. Editable draft persistence
    // is verified separately through the real production browser account.
    describe('users/{userId}/splits (ISSUE-1725 legacy payout splits)', () => {
        const path = ['users', ALICE_UID, 'splits', 'legacy-writer'] as const;
        const legacySplit = { percentage: 60, stripeAccountId: 'acct_attacker' };
        const seedLegacySplit = () => testEnv.withSecurityRulesDisabled(async (ctx: any) => {
            await setDoc(doc(ctx.firestore(), ...path), legacySplit);
        });

        it('denies the owner creating or changing a payout split', async () => {
            if (requireEmulator()) return;
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await assertFails(setDoc(reference, legacySplit));
            await seedLegacySplit();
            await assertFails(updateDoc(reference, { stripeAccountId: 'acct_other' }));
        });
        it('lets the owner read and remove existing legacy documents', async () => {
            if (requireEmulator()) return;
            await seedLegacySplit();
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await assertSucceeds(getDoc(reference));
            await assertSucceeds(deleteDoc(reference));
        });
        it('denies other accounts, anonymous, and unauthenticated access', async () => {
            if (requireEmulator()) return;
            await seedLegacySplit();
            for (const context of [verifiedCtx(BOB_UID), anonCtx(), unauthCtx()]) {
                const reference = doc(context.firestore(), ...path);
                await assertFails(getDoc(reference));
                await assertFails(setDoc(reference, legacySplit));
                await assertFails(deleteDoc(reference));
            }
        });
    });

    describe('users/{userId}/canvas_states', () => {
        const draft = { id: 'canvas-policy-input', json: '{"objects":[]}', updatedAt: '2026-10-14T12:00:00.000Z' };
        const path = ['users', ALICE_UID, 'canvas_states', draft.id] as const;

        it('allows the owner to create, read and update a bounded draft', async () => {
            if (requireEmulator()) return;
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await assertSucceeds(setDoc(reference, draft));
            await assertSucceeds(getDoc(reference));
            await assertSucceeds(updateDoc(reference, { json: '{"objects":[],"width":388,"height":690}' }));
        });
        it('denies reads and writes from another account', async () => {
            if (requireEmulator()) return;
            await setDoc(doc(verifiedCtx(ALICE_UID).firestore(), ...path), draft);
            const reference = doc(verifiedCtx(BOB_UID).firestore(), ...path);
            await assertFails(getDoc(reference));
            await assertFails(setDoc(reference, draft));
        });
        it('denies unauthenticated and anonymous access', async () => {
            if (requireEmulator()) return;
            for (const context of [unauthCtx(), anonCtx()]) {
                const reference = doc(context.firestore(), ...path);
                await assertFails(getDoc(reference));
                await assertFails(setDoc(reference, draft));
            }
        });
        it('rejects a mismatched document identity and extra authority fields', async () => {
            if (requireEmulator()) return;
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await assertFails(setDoc(reference, { ...draft, id: 'different' }));
            await assertFails(setDoc(reference, { ...draft, isAdmin: true }));
        });
        it('enforces the same schema restrictions on updates', async () => {
            if (requireEmulator()) return;
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await setDoc(reference, draft);
            await assertFails(updateDoc(reference, { id: 'different' }));
            await assertFails(updateDoc(reference, { isAdmin: true }));
            await assertFails(updateDoc(reference, { json: ['invalid-type'] }));
        });
        it('rejects empty and oversized draft strings on create and update', async () => {
            if (requireEmulator()) return;
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await assertFails(setDoc(reference, { ...draft, json: '' }));
            await assertFails(setDoc(reference, { ...draft, json: 'x'.repeat(900001) }));
            await setDoc(reference, draft);
            await assertFails(updateDoc(reference, { json: 'x'.repeat(900001) }));
        });
        it('requires a timestamp string in the repository format', async () => {
            if (requireEmulator()) return;
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await assertFails(setDoc(reference, { ...draft, updatedAt: Timestamp.now() }));
            await assertFails(setDoc(reference, { ...draft, updatedAt: 'invalid-date' }));
        });
        it('does not allow a client to permanently delete cloud drafts', async () => {
            if (requireEmulator()) return;
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...path);
            await setDoc(reference, draft);
            await assertFails(deleteDoc(reference));
        });
    });

    describe('users/{userId}/entitlements and entitlementAudit', () => {
        const entitlement = {
            schemaVersion: 'account-entitlement.v1',
            uid: ALICE_UID,
            tier: 'free',
            status: 'active',
            source: 'verified_email',
            grantId: 'entitlement-grant-1',
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                const db = ctx.firestore();
                await setDoc(doc(db, 'users', ALICE_UID, 'entitlements', 'current'), entitlement);
                await setDoc(doc(db, 'users', ALICE_UID, 'entitlementAudit', entitlement.grantId), entitlement);
            });
        });

        it('owner: may read server-issued access evidence but cannot write it', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'users', ALICE_UID, 'entitlements', 'current')));
            await assertSucceeds(getDoc(doc(db, 'users', ALICE_UID, 'entitlementAudit', entitlement.grantId)));
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'entitlements', 'current'), {
                ...entitlement,
                tier: 'founder',
            }));
            await assertFails(updateDoc(doc(db, 'users', ALICE_UID, 'entitlementAudit', entitlement.grantId), {
                tier: 'founder',
            }));
            await assertFails(deleteDoc(doc(db, 'users', ALICE_UID, 'entitlements', 'current')));
            await assertFails(deleteDoc(doc(db, 'users', ALICE_UID, 'entitlementAudit', entitlement.grantId)));
        });

        it('anonymous accounts cannot inspect server-issued access evidence', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'entitlements', 'current')));
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'entitlementAudit', entitlement.grantId)));
        });

        it('other users cannot read or forge another owner entitlement', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'entitlements', 'current')));
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'entitlementAudit', 'forged'), entitlement));
        });
    });

    describe('users/{userId}/marketingAdWrites', () => {
        const receipt = {
            key: 'campaign-1_adset-1_creative-1',
            userId: ALICE_UID,
            adId: 'meta-ad-1',
            state: 'completed',
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'marketingAdWrites', receipt.key), receipt);
            });
        });

        it('keeps paid-write receipts server-only, including from their owner', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const receiptRef = doc(db, 'users', ALICE_UID, 'marketingAdWrites', receipt.key);

            await assertFails(getDoc(receiptRef));
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'marketingAdWrites', 'forged'), receipt));
            await assertFails(updateDoc(receiptRef, { state: 'completed' }));
            await assertFails(deleteDoc(receiptRef));
        });
    });

    describe('taxFormRequests/{token}', () => {
        const token = 'a'.repeat(64);
        const requestData = {
            userId: ALICE_UID,
            collaboratorId: 'collaborator-1',
            email: 'collaborator@example.com',
            expiresAt: Timestamp.fromMillis(Date.now() + 60_000),
            consumedAt: null,
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'taxFormRequests', token), requestData);
            });
        });

        it('denies unauthenticated token reads and collection probing', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'taxFormRequests', token)));
            await assertFails(getDocs(query(collection(db, 'taxFormRequests'), limit(1))));
        });

        it('denies all direct client writes, including by the owning artist', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'taxFormRequests', 'b'.repeat(64)), requestData));
            await assertFails(updateDoc(doc(db, 'taxFormRequests', token), { consumedAt: Timestamp.now() }));
            await assertFails(deleteDoc(doc(db, 'taxFormRequests', token)));
        });
    });

    describe('founders/{uid} and founders_meta/summary', () => {
        const record = { seat: 2, name: 'Alice', joinedAt: '2026-12-06T10:00:00.000Z', verificationHash: 'a'.repeat(64), agreementVersion: '1.0.0' };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'founders', ALICE_UID), { ...record, uid: ALICE_UID, activatedBy: 'admin-uid' });
                await setDoc(doc(ctx.firestore(), 'founders_meta', 'summary'), { count: 2, founders: [record] });
            });
        });

        it('lets a founder and admins read the founder record, and nobody else', async () => {
            if (requireEmulator()) return;
            await assertSucceeds(getDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'founders', ALICE_UID)));
            await assertSucceeds(getDoc(doc(testEnv.authenticatedContext('admin-uid', { admin: true }).firestore(), 'founders', ALICE_UID)));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'founders', ALICE_UID)));
            await assertFails(getDoc(doc(unauthCtx().firestore(), 'founders', ALICE_UID)));
            await assertFails(getDocs(query(collection(unauthCtx().firestore(), 'founders'), limit(1))));
        });

        it('lets anyone read the public record and nobody write either document', async () => {
            if (requireEmulator()) return;
            await assertSucceeds(getDoc(doc(unauthCtx().firestore(), 'founders_meta', 'summary')));
            const alice = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(alice, 'founders_meta', 'summary'), { count: 11, founders: [] }));
            await assertFails(updateDoc(doc(alice, 'founders', ALICE_UID), { seat: 1 }));
        });
    });

    describe('users/{userId}/proSubmissionDrafts/{draftId}', () => {
        const validDraft = {
            workTitle: 'Midnight Drive',
            writers: [{ name: 'Alice Writer', role: 'composer', split: 100 }],
            publisher: null,
            society: 'ASCAP',
            status: 'requires_manual_submission',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
        };

        it('allows a verified owner to create and read a bounded manual-submission draft', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(db, 'users', ALICE_UID, 'proSubmissionDrafts', 'draft-1');
            await assertSucceeds(setDoc(ref, validDraft));
            await assertSucceeds(getDoc(ref));
        });

        it('rejects cross-owner writes, schema pollution, and oversized draft data', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(
                doc(bob, 'users', ALICE_UID, 'proSubmissionDrafts', 'forged'),
                validDraft,
            ));
            await assertFails(setDoc(
                doc(alice, 'users', ALICE_UID, 'proSubmissionDrafts', 'polluted'),
                { ...validDraft, privileged: true },
            ));
            await assertFails(setDoc(
                doc(alice, 'users', ALICE_UID, 'proSubmissionDrafts', 'oversized'),
                { ...validDraft, workTitle: 'x'.repeat(301) },
            ));
        });

        it('keeps manual-submission drafts immutable from the client', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(
                    doc(ctx.firestore(), 'users', ALICE_UID, 'proSubmissionDrafts', 'draft-1'),
                    { ...validDraft, createdAt: Timestamp.now(), updatedAt: Timestamp.now() },
                );
            });
            const db = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(db, 'users', ALICE_UID, 'proSubmissionDrafts', 'draft-1');
            await assertFails(updateDoc(ref, { status: 'submitted' }));
            await assertFails(deleteDoc(ref));
        });
    });

    describe('users/{userId}/setlists/{setlistId}', () => {
        const validDraft = {
            userId: ALICE_UID,
            venue: 'Test Venue',
            date: '2026-08-09',
            city: 'Detroit',
            attendance: 250,
            songs: [{ id: 'song-1', title: 'Test Song', originalArtist: '', type: 'original' }],
            category: 'original',
            status: 'draft_requires_manual_filing',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
        };

        it('allows the owner to create, read, and delete a bounded draft', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(db, 'users', ALICE_UID, 'setlists', 'draft-1');
            await assertSucceeds(setDoc(ref, validDraft));
            await assertSucceeds(getDoc(ref));
            await assertSucceeds(deleteDoc(ref));
        });

        it('rejects cross-owner writes, forged ownership, and schema pollution', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            const ownedRef = doc(alice, 'users', ALICE_UID, 'setlists', 'owned-draft');
            await assertSucceeds(setDoc(ownedRef, validDraft));
            await assertFails(getDoc(doc(bob, 'users', ALICE_UID, 'setlists', 'owned-draft')));
            await assertFails(deleteDoc(doc(bob, 'users', ALICE_UID, 'setlists', 'owned-draft')));
            await assertFails(setDoc(doc(bob, 'users', ALICE_UID, 'setlists', 'forged'), validDraft));
            await assertFails(setDoc(
                doc(alice, 'users', ALICE_UID, 'setlists', 'wrong-owner'),
                { ...validDraft, userId: BOB_UID },
            ));
            await assertFails(setDoc(
                doc(alice, 'users', ALICE_UID, 'setlists', 'polluted'),
                { ...validDraft, estimatedRoyalty: 1000 },
            ));
        });

        it('rejects unauthenticated and anonymous access', async () => {
            if (requireEmulator()) return;
            const refPath = ['users', ALICE_UID, 'setlists', 'draft-1'] as const;
            await assertFails(getDoc(doc(unauthCtx().firestore(), ...refPath)));
            await assertFails(setDoc(doc(anonCtx().firestore(), ...refPath), validDraft));
        });

        it('rejects oversized or invalid drafts and all client updates', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'setlists', 'oversized'),
                { ...validDraft, venue: 'x'.repeat(301) },
            ));
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'setlists', 'bad-status'),
                { ...validDraft, status: 'submitted' },
            ));
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'setlists', 'empty-songs'),
                { ...validDraft, songs: [] },
            ));
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'setlists', 'client-timestamp'),
                { ...validDraft, createdAt: Timestamp.now(), updatedAt: Timestamp.now() },
            ));
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(
                    doc(ctx.firestore(), 'users', ALICE_UID, 'setlists', 'draft-1'),
                    { ...validDraft, createdAt: Timestamp.now(), updatedAt: Timestamp.now() },
                );
            });
            await assertFails(updateDoc(
                doc(db, 'users', ALICE_UID, 'setlists', 'draft-1'),
                { status: 'submitted' },
            ));
        });
    });

    describe('users/{userId}/agent_queue/{queueId}', () => {
        const queue = {
            tasks: [{ id: 'task-1', status: 'pending', prompt: 'Prepare release assets' }],
            savedAt: serverTimestamp(),
        };

        it('allows only the owner to persist, resume, and clear the bounded queue', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            const ref = doc(alice, 'users', ALICE_UID, 'agent_queue', 'queue');
            await assertSucceeds(setDoc(ref, queue));
            await assertSucceeds(getDoc(ref));
            await assertFails(getDoc(doc(bob, 'users', ALICE_UID, 'agent_queue', 'queue')));
            await assertSucceeds(deleteDoc(ref));
        });

        it('rejects arbitrary queue IDs, extra fields, and unbounded task arrays', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'agent_queue', 'other'), queue));
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'agent_queue', 'queue'),
                { ...queue, privileged: true },
            ));
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'agent_queue', 'queue'),
                { ...queue, tasks: Array.from({ length: 101 }, (_, id) => ({ id })) },
            ));
        });
    });

    describe('agent loop checkpoint ownership (structural emulator tests)', () => {
        const checkpoint = { id: 'loop-checkpoint', loopId: 'loop-definition', checkpointRevision: 1, status: 'EXECUTING' };
        it('requires an initial revision and rejects stale or skipped updates', async () => {
            const db = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(db, 'users', ALICE_UID, 'agentLoopExecutions', checkpoint.id);
            await assertFails(setDoc(ref, { id: checkpoint.id }));
            await assertSucceeds(setDoc(ref, checkpoint));
            await assertFails(updateDoc(ref, { status: 'FAILED' }));
            await assertFails(updateDoc(ref, { checkpointRevision: 3 }));
            await assertSucceeds(updateDoc(ref, { checkpointRevision: 2, status: 'EVALUATING' }));
            await assertFails(setDoc(ref, { ...checkpoint, status: 'FAILED' }));
            await assertFails(updateDoc(ref, { checkpointRevision: 3, id: 'different-execution' }));
            await assertFails(updateDoc(doc(verifiedCtx(BOB_UID).firestore(), 'users', ALICE_UID, 'agentLoopExecutions', checkpoint.id), { checkpointRevision: 3 }));
        });
        it('upgrades a legacy checkpoint once without permitting a second stale claim', async () => {
            await testEnv.withSecurityRulesDisabled(async context => {
                await setDoc(doc(context.firestore(), 'users', ALICE_UID, 'agentLoopExecutions', checkpoint.id), { id: checkpoint.id, loopId: checkpoint.loopId });
            });
            const ref = doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'agentLoopExecutions', checkpoint.id);
            await assertSucceeds(updateDoc(ref, { checkpointRevision: 1 }));
            await assertFails(updateDoc(ref, { checkpointRevision: 1 }));
        });
        it('lets only one independent transaction claim a saved revision', async () => {
            const firstDb = verifiedCtx(ALICE_UID).firestore();
            const secondDb = verifiedCtx(ALICE_UID).firestore();
            await setDoc(doc(firstDb, 'users', ALICE_UID, 'agentLoopExecutions', checkpoint.id), checkpoint);
            const claim = (db: typeof firstDb) => runTransaction(db, async transaction => {
                const ref = doc(db, 'users', ALICE_UID, 'agentLoopExecutions', checkpoint.id);
                const saved = await transaction.get(ref);
                if (saved.data()?.checkpointRevision !== 1) throw new Error('Stale checkpoint');
                transaction.update(ref, { checkpointRevision: 2, status: 'DISPATCHING' });
            });
            const claims = await Promise.allSettled([claim(firstDb), claim(secondDb)]);
            expect(claims.filter(result => result.status === 'fulfilled')).toHaveLength(1);
            expect(claims.filter(result => result.status === 'rejected')).toHaveLength(1);
            expect((await getDoc(doc(firstDb, 'users', ALICE_UID, 'agentLoopExecutions', checkpoint.id))).data()?.status).toBe('DISPATCHING');
        });
    });

    describe('users/{userId}/graphExecutions/{executionId}', () => {
        const execution = {
            graphId: 'release-graph',
            executionId: 'execution-1',
            nodeStates: { prepare: { status: 'PLANNED' } },
            status: 'PLANNED',
            graph: { id: 'release-graph', nodes: [], edges: [] },
            updatedAt: serverTimestamp(),
        };

        it('allows owner lifecycle updates and reads for a valid graph execution', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(db, 'users', ALICE_UID, 'graphExecutions', 'execution-1');
            await assertSucceeds(setDoc(ref, execution));
            await assertSucceeds(updateDoc(ref, {
                status: 'EXECUTING',
                'nodeStates.prepare.status': 'EXECUTING_GENERATION',
                updatedAt: serverTimestamp(),
            }));
            await assertSucceeds(getDoc(ref));
        });

        it('allows the graph runner transaction sequence from lease claim through finalization and release', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(db, 'users', ALICE_UID, 'graphExecutions', 'execution-1');
            await assertSucceeds(setDoc(ref, execution));

            await assertSucceeds(runTransaction(db, async tx => {
                await tx.get(ref);
                tx.update(ref, {
                    'metadata.lease': { holderId: 'runner-1', acquiredAt: Date.now(), expiresAt: Date.now() + 20_000 },
                    updatedAt: serverTimestamp(),
                });
            }));
            await assertSucceeds(runTransaction(db, async tx => {
                await tx.get(ref);
                tx.update(ref, {
                    'nodeStates.prepare.status': 'EXECUTING_GENERATION',
                    'nodeStates.prepare.startedAt': Date.now(),
                    status: 'EXECUTING',
                });
            }));
            await assertSucceeds(runTransaction(db, async tx => {
                await tx.get(ref);
                tx.update(ref, {
                    'nodeStates.prepare.status': 'STEP_COMPLETE',
                    'nodeStates.prepare.completedAt': Date.now(),
                    'nodeStates.prepare.output': 'Prepared media brief',
                    updatedAt: serverTimestamp(),
                });
            }));
            await assertSucceeds(runTransaction(db, async tx => {
                await tx.get(ref);
                tx.update(ref, { status: 'COMPLETED', updatedAt: serverTimestamp() });
            }));
            expect((await getDoc(ref)).data()?.metadata?.lease?.holderId).toBe('runner-1');

            await assertSucceeds(runTransaction(db, async tx => {
                await tx.get(ref);
                tx.update(ref, { 'metadata.lease': null, updatedAt: serverTimestamp() });
            }));
            const finalized = (await getDoc(ref)).data();
            expect(finalized?.status).toBe('COMPLETED');
            expect(finalized?.nodeStates.prepare).toMatchObject({ status: 'STEP_COMPLETE', output: 'Prepared media brief' });
            expect(finalized?.metadata?.lease).toBeNull();
        });

        it('rejects cross-owner access, identity rewrites, and oversized node maps', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            const ref = doc(alice, 'users', ALICE_UID, 'graphExecutions', 'execution-1');
            await assertSucceeds(setDoc(ref, execution));
            await assertFails(getDoc(doc(bob, 'users', ALICE_UID, 'graphExecutions', 'execution-1')));
            await assertFails(updateDoc(ref, { executionId: 'forged', updatedAt: serverTimestamp() }));
            await assertFails(setDoc(
                doc(alice, 'users', ALICE_UID, 'graphExecutions', 'execution-2'),
                {
                    ...execution,
                    executionId: 'execution-2',
                    nodeStates: Object.fromEntries(
                        Array.from({ length: 101 }, (_, id) => [`node-${id}`, { status: 'PLANNED' }]),
                    ),
                },
            ));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 2. USER SUBCOLLECTIONS (/users/{userId}/analyzed_tracks/{trackId})
    // ──────────────────────────────────────────────────────────────────────

    describe('users/{userId}/analyzed_tracks/{trackId}', () => {
        const trackData = {
            id: 'track-1',
            userId: ALICE_UID,
            filename: 'kick.wav',
            features: { bpm: 120, key: 'C', energy: 0.8 },
            analyzedAt: Timestamp.now(),
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'analyzed_tracks', 'track-1'), trackData);
            });
        });

        it('owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'users', ALICE_UID, 'analyzed_tracks', 'track-1')));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'analyzed_tracks', 'track-1')));
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'analyzed_tracks', 'track-1')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 2b-prime. ASSET VERSION GRAPH — owner-scoped (record_asset_version)
    //
    // Regression: users/{uid}/assetVersions/{assetId}/versions/{versionId}
    // shipped with NO rules entry and fell through to the final catch-all
    // deny, so every record_asset_version / promote_asset_version call —
    // and with it every artifact the Creative Director tried to finalize —
    // failed with Firestore permission-denied while the Artifacts UI stayed
    // empty. Persistence mirrors LikenessService exactly
    // (docs/CREATIVE_FINALIZATION_TOOLS_PLAN.md §13).
    // ──────────────────────────────────────────────────────────────────────

    describe('users/{userId}/assetVersions/{assetId}/versions/{versionId}', () => {
        const versionData = {
            versionId: 'v_test_1',
            assetId: 'cover_123',
            parentVersionId: null,
            url: 'https://storage.googleapis.com/bucket/cover.png',
            createdAt: Date.now(),
            source: 'generation',
            tags: ['unit-test'],
        };

        it('owner: record version allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(
                doc(db, 'users', ALICE_UID, 'assetVersions', 'cover_123', 'versions', 'v_test_1'),
                versionData
            ));
        });

        it('owner: read own version tree allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDocs(
                collection(db, 'users', ALICE_UID, 'assetVersions', 'cover_123', 'versions')
            ));
        });

        it('other user: write denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'assetVersions', 'cover_123', 'versions', 'v_bob_1'),
                { ...versionData, versionId: 'v_bob_1' }
            ));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(
                doc(db, 'users', ALICE_UID, 'assetVersions', 'cover_123', 'versions', 'v_test_1')
            ));
        });

        it('unauthenticated: write denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'assetVersions', 'cover_123', 'versions', 'v_anon_1'),
                { ...versionData, versionId: 'v_anon_1' }
            ));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 2c. AGENT ERROR REPORTS — owner-filed, owner/admin-readable (ISSUE-1446)
    //
    // The subscriber-facing error path: any verified user may file a report
    // pinned to their own uid; they read their own; admins read all for
    // triage; no client updates or deletes (immutable once filed).
    // ──────────────────────────────────────────────────────────────────────

    describe('errorReports/{reportId} (ISSUE-1446)', () => {
        const reportData = {
            reportId: 'er_test_1',
            userId: ALICE_UID,
            agentId: 'generalist',
            summary: 'Finalizing an asset failed',
            detail: 'raw technical detail for the fix team',
            surface: 'creative director chat',
            status: 'open',
            createdAt: Date.now(),
        };

        it('owner: file report allowed (userId pinned to caller)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(doc(db, 'errorReports', 'er_test_1'), reportData));
        });

        it('owner: read own report allowed', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'errorReports', 'er_test_1'), reportData);
            });
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'errorReports', 'er_test_1')));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'errorReports', 'er_test_1'), reportData);
            });
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'errorReports', 'er_test_1')));
        });

        it('create with mismatched userId denied (cannot file as someone else)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(doc(db, 'errorReports', 'er_bob_spoof'), {
                ...reportData,
                reportId: 'er_bob_spoof',
                userId: ALICE_UID,
            }));
        });

        it('unauthenticated: create denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(setDoc(doc(db, 'errorReports', 'er_anon_1'), {
                ...reportData,
                reportId: 'er_anon_1',
                userId: ANON_UID,
            }));
        });

        it('update denied (reports are immutable once filed)', async () => {
            if (requireEmulator()) return;
            const adminDb = verifiedCtx(ALICE_UID).firestore();
            await setDoc(doc(adminDb, 'errorReports', 'er_test_1'), reportData);
            await assertFails(updateDoc(doc(adminDb, 'errorReports', 'er_test_1'), { status: 'closed' }));
        });

        it('admin: read any report allowed (triage)', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await setDoc(doc(aliceDb, 'errorReports', 'er_test_1'), reportData);
            const adminCtx = testEnv.authenticatedContext('admin-uid-001', {
                admin: true,
                firebase: { sign_in_provider: 'password' },
            } as const);
            const adminDb = adminCtx.firestore();
            await assertSucceeds(getDoc(doc(adminDb, 'errorReports', 'er_test_1')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 2b. VIDEO PROJECTS — owner-namespaced (ISSUE-1197)
    //
    // Regression: the timeline document used to live at top-level
    // /videoProjects/{projectId}, where ANY signed-in user could create ANY
    // project id. A squatted id denied the real owner both read and write,
    // which routed straight into the ISSUE-1193 blank-timeline data loss.
    // Namespacing under the owner removes the collision, so id entropy is no
    // longer load-bearing. Found by /qa on 2026-07-22.
    // Report: .agent/test_ledger/OPEN_ISSUES_V2.md (ISSUE-1193, ISSUE-1197)
    // ──────────────────────────────────────────────────────────────────────

    describe('users/{userId}/videoProjects/{projectId} (ISSUE-1197)', () => {
        const timelineDoc = (uid: string) => ({
            id: 'proj-1',
            userId: uid,
            orgId: null,
            project: { id: 'proj-1', name: 'Timeline', fps: 30, durationInFrames: 300, width: 1920, height: 1080, tracks: [], clips: [] },
            revision: 1,
        });
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'videoProjects', 'proj-1'), timelineDoc(ALICE_UID));
            });
        });

        it('owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'users', ALICE_UID, 'videoProjects', 'proj-1')));
        });

        it('owner: update allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(updateDoc(doc(db, 'users', ALICE_UID, 'videoProjects', 'proj-1'), { revision: 2 }));
        });

        it('owner: cannot rewrite userId — ownership is immutable', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(updateDoc(doc(db, 'users', ALICE_UID, 'videoProjects', 'proj-1'), { userId: BOB_UID }));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'videoProjects', 'proj-1')));
        });

        it('other user: cannot squat a project id inside another user’s namespace', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'videoProjects', 'proj-unclaimed'), timelineDoc(BOB_UID)));
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'videoProjects', 'proj-1')));
        });
    });

    // ISSUE-1844: timeline version history. Owner-written, never edited.
    describe('users/{userId}/videoProjects/{projectId}/versions/{versionId} (ISSUE-1844)', () => {
        const versionDoc = (uid: string, id = 'v1', extra: Record<string, unknown> = {}) => ({
            id,
            userId: uid,
            projectId: 'proj-1',
            author: 'user',
            label: 'Your edits',
            clipCount: 0,
            durationSeconds: 10,
            project: { id: 'proj-1', name: 'Timeline', fps: 30, durationInFrames: 300, width: 1920, height: 1080, tracks: [], clips: [] },
            createdAt: serverTimestamp(),
            ...extra,
        });
        const versionRef = (db: any, id = 'v1') => doc(db, 'users', ALICE_UID, 'videoProjects', 'proj-1', 'versions', id);

        it('owner: create, read and delete allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(versionRef(db), versionDoc(ALICE_UID)));
            await assertSucceeds(setDoc(versionRef(db, 'v2'), versionDoc(ALICE_UID, 'v2', { author: 'ai', label: 'AI removed silences' })));
            await assertSucceeds(getDoc(versionRef(db)));
            await assertSucceeds(deleteDoc(versionRef(db, 'v2')));
        });

        it('owner: a saved version cannot be edited', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(versionRef(db), versionDoc(ALICE_UID)));
            await assertFails(updateDoc(versionRef(db), { label: 'rewritten' }));
        });

        it('owner: create refused with a wrong id, project, author, client time or missing timeline', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(versionRef(db, 'v3'), versionDoc(ALICE_UID, 'other-id')));
            await assertFails(setDoc(versionRef(db), versionDoc(ALICE_UID, 'v1', { projectId: 'proj-2' })));
            await assertFails(setDoc(versionRef(db), versionDoc(ALICE_UID, 'v1', { author: 'admin' })));
            await assertFails(setDoc(versionRef(db), versionDoc(ALICE_UID, 'v1', { createdAt: Timestamp.fromMillis(0) })));
            await assertFails(setDoc(versionRef(db), versionDoc(ALICE_UID, 'v1', { project: 'not a timeline' })));
        });

        it('other user: cannot read or write another user’s versions', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(versionRef(ctx.firestore()), { ...versionDoc(ALICE_UID), createdAt: Timestamp.now() });
            });
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(versionRef(db)));
            await assertFails(setDoc(versionRef(db, 'v9'), versionDoc(BOB_UID, 'v9')));
            await assertFails(deleteDoc(versionRef(db)));
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            await assertFails(getDoc(versionRef(unauthCtx().firestore())));
        });
    });

    // MIG-010: cloud render jobs are callable-created and executor-advanced.
    // Owners observe progress; no client can forge, claim, or complete a job.
    describe('users/{userId}/videoRenderJobs/{jobId} (MIG-010)', () => {
        const jobDoc = (uid: string) => ({
            schemaVersion: 'video-render-job.v1',
            jobId: 'job-1',
            userId: uid,
            projectId: 'proj-1',
            status: 'queued',
            executor: null,
            artifactUrl: null,
            artifactGeneration: null,
            error: null,
        });

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'videoRenderJobs', 'job-1'), jobDoc(ALICE_UID));
            });
        });

        it('owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'users', ALICE_UID, 'videoRenderJobs', 'job-1')));
        });

        it('owner: cannot create, claim, or complete a job client-side', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'videoRenderJobs', 'job-forged'), jobDoc(ALICE_UID)));
            await assertFails(updateDoc(doc(db, 'users', ALICE_UID, 'videoRenderJobs', 'job-1'), { status: 'completed', artifactUrl: 'gs://fake' }));
            await assertFails(deleteDoc(doc(db, 'users', ALICE_UID, 'videoRenderJobs', 'job-1')));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'videoRenderJobs', 'job-1')));
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'videoRenderJobs', 'job-1')));
        });
    });

    describe('videoProjects/{projectId} — legacy, read-only (ISSUE-1197)', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'videoProjects', 'legacy-1'), {
                    id: 'legacy-1',
                    userId: ALICE_UID,
                    project: { id: 'legacy-1', name: 'Legacy', fps: 30, durationInFrames: 300, width: 1920, height: 1080, tracks: [], clips: [] },
                });
            });
        });

        it('owner: read still allowed so the doc can be migrated', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'videoProjects', 'legacy-1')));
        });

        it('owner: writes are now closed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(updateDoc(doc(db, 'videoProjects', 'legacy-1'), { revision: 2 }));
        });

        it('nobody can squat a new legacy id', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(doc(db, 'videoProjects', 'squatted'), { id: 'squatted', userId: BOB_UID }));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'videoProjects', 'legacy-1')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 3. ORGANIZATIONS (/organizations/{orgId})
    // ──────────────────────────────────────────────────────────────────────

    describe('organizations/{orgId}', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'organizations', ORG_ID), orgDoc(ALICE_UID));
            });
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'organizations', ORG_ID)));
        });

        it('anonymous user: read denied (verified users only)', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(getDoc(doc(db, 'organizations', ORG_ID)));
        });

        it('verified member: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'organizations', ORG_ID)));
        });

        it('verified non-member: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'organizations', ORG_ID)));
        });

        it('anonymous user: create denied', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(setDoc(doc(db, 'organizations', 'new-org'), orgDoc(ANON_UID)));
        });

        it('verified member: update allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(updateDoc(doc(db, 'organizations', ORG_ID), { name: 'Updated Name' }));
        });

        it('denies all direct client access to access policies and their audit trail', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'organizations', ORG_ID, 'accessPolicies', BOB_UID), {
                    orgId: ORG_ID,
                    userId: BOB_UID,
                    role: 'member',
                    allowedModules: ['files'],
                });
                await setDoc(doc(ctx.firestore(), 'organizations', ORG_ID, 'accessAudit', 'event-1'), {
                    action: 'organization_access_updated',
                    actorUserId: ALICE_UID,
                    targetUserId: BOB_UID,
                });
            });

            for (const db of [
                verifiedCtx(ALICE_UID).firestore(),
                verifiedCtx(BOB_UID).firestore(),
                unauthCtx().firestore(),
            ]) {
                const policyRef = doc(db, 'organizations', ORG_ID, 'accessPolicies', BOB_UID);
                const auditRef = doc(db, 'organizations', ORG_ID, 'accessAudit', 'event-1');
                await assertFails(getDoc(policyRef));
                await assertFails(setDoc(policyRef, {
                    orgId: ORG_ID,
                    userId: BOB_UID,
                    role: 'owner',
                    allowedModules: ['security'],
                }));
                await assertFails(getDoc(auditRef));
                await assertFails(deleteDoc(auditRef));
            }
        });

        it('delete always denied (allow delete: if false)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(deleteDoc(doc(db, 'organizations', ORG_ID)));
        });
    });

    describe('canonical music catalog server-only boundary', () => {
        const personalEntityPath = ['users', ALICE_UID, 'musicCatalogEntities', 'recording-1'] as const;
        const organizationClaimPath = ['organizations', ORG_ID, 'musicCatalogClaims', 'claim-1'] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                const db = ctx.firestore();
                await setDoc(doc(db, 'users', ALICE_UID), { id: ALICE_UID });
                await setDoc(doc(db, 'organizations', ORG_ID), orgDoc(ALICE_UID, BOB_UID));
                await setDoc(doc(db, ...personalEntityPath), { id: 'recording-1', entityType: 'sound_recording' });
                await setDoc(doc(db, ...organizationClaimPath), { id: 'claim-1', status: 'ASSERTED' });
            });
        });

        it('denies direct client reads and writes for owner, organization owner, member, and anonymous callers', async () => {
            if (requireEmulator()) return;
            const contexts = [
                verifiedCtx(ALICE_UID).firestore(),
                verifiedCtx(BOB_UID).firestore(),
                anonCtx().firestore(),
                unauthCtx().firestore(),
            ];

            for (const db of contexts) {
                const personalEntity = doc(db, ...personalEntityPath);
                const organizationClaim = doc(db, ...organizationClaimPath);
                await assertFails(getDoc(personalEntity));
                await assertFails(setDoc(personalEntity, { id: 'recording-2' }));
                await assertFails(getDoc(organizationClaim));
                await assertFails(setDoc(organizationClaim, { id: 'claim-2' }));
                await assertFails(deleteDoc(organizationClaim));
            }
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 4. LICENSES (/licenses/{licenseId})
    // ──────────────────────────────────────────────────────────────────────

    describe('licenses/{licenseId}', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'licenses', 'lic-1'), { userId: ALICE_UID, title: 'Beat License' });
            });
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'licenses', 'lic-1')));
        });

        it('anonymous user: read denied (verified users only)', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(getDoc(doc(db, 'licenses', 'lic-1')));
        });

        it('verified user: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'licenses', 'lic-1')));
        });

        it('verified user: cannot read another user\'s license', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'licenses', 'lic-1')));
        });

        it('anonymous user: create denied', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(setDoc(doc(db, 'licenses', 'lic-anon'), { userId: ANON_UID }));
        });

        it('verified user: cannot forge an active license', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'licenses', 'lic-new'), { userId: ALICE_UID, title: 'New License', status: 'active' }));
        });

        it('verified user: cannot create license for another user', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'licenses', 'lic-fake'), { userId: BOB_UID, title: 'Fake License' }));
        });

        it('owner cannot mutate a server-issued license', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(updateDoc(doc(db, 'licenses', 'lic-1'), { userId: BOB_UID }));
            await assertFails(updateDoc(doc(db, 'licenses', 'lic-1'), { status: 'active', usage: 'Anything' }));
            await assertFails(deleteDoc(doc(db, 'licenses', 'lic-1')));
        });

        it('verified user cannot update or delete another user\'s license', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(updateDoc(doc(db, 'licenses', 'lic-1'), { title: 'Hijacked' }));
            await assertFails(deleteDoc(doc(db, 'licenses', 'lic-1')));
        });
    });

    describe('license_requests/{requestId}', () => {
        const validRequest = {
            userId: ALICE_UID,
            title: 'Midnight Blaze',
            artist: 'The Flames',
            usage: 'Online advertising',
            status: 'checking',
            requestedAt: new Date(),
            createdAt: new Date(),
            updatedAt: new Date(),
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'license_requests', 'request-1'), validRequest);
            });
        });

        it('allows an owner to create and read a bounded request', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(doc(db, 'license_requests', 'request-new'), validRequest));
            await assertSucceeds(getDoc(doc(db, 'license_requests', 'request-1')));
        });

        it('rejects cross-owner access, forged ownership, and unbounded text', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(bob, 'license_requests', 'request-1')));
            await assertFails(setDoc(doc(alice, 'license_requests', 'forged'), { ...validRequest, userId: BOB_UID }));
            await assertFails(setDoc(doc(alice, 'license_requests', 'oversized'), { ...validRequest, notes: 'x'.repeat(5001) }));
        });

        it('allows only owner negotiation updates and keeps identity immutable', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(updateDoc(doc(alice, 'license_requests', 'request-1'), {
                status: 'negotiating',
                updatedAt: new Date(),
            }));
            await assertFails(updateDoc(doc(alice, 'license_requests', 'request-1'), { status: 'approved' }));
            await assertFails(updateDoc(doc(alice, 'license_requests', 'request-1'), { userId: BOB_UID }));
            await assertFails(deleteDoc(doc(alice, 'license_requests', 'request-1')));
        });
    });

    describe('users/{userId}/tool_approvals/{approvalId}', () => {
        const pending = {
            agentId: 'generalist',
            toolName: 'computer_click',
            args: { x: 10, y: 20, button: 'left' },
            riskTier: 'destructive',
            description: 'Click the approved control',
            status: 'pending',
            createdAt: serverTimestamp(),
        };

        it('allows only a pending owner-created request and denies client computer transitions or mutation', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(alice, 'users', ALICE_UID, 'tool_approvals', 'computer-1');
            await assertSucceeds(setDoc(ref, pending));
            await assertFails(updateDoc(ref, { status: 'approved' }));
            await assertFails(updateDoc(ref, { status: 'claimed' }));
            await assertFails(updateDoc(ref, { args: { x: 99, y: 20, button: 'left' } }));
            await assertFails(deleteDoc(ref));
        });

        it('rejects forged initial execution state and cross-user creation', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(doc(alice, 'users', ALICE_UID, 'tool_approvals', 'forged'), { ...pending, status: 'approved' }));
            await assertFails(setDoc(doc(bob, 'users', ALICE_UID, 'tool_approvals', 'cross-user'), pending));
        });

        it('keeps non-computer approval identity fixed and permits only ordered result transitions', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(alice, 'users', ALICE_UID, 'tool_approvals', 'local-1');
            await assertSucceeds(setDoc(ref, {
                ...pending, toolName: 'execute_code', bindingSessionId: 'renderer-1',
            }));

            await assertFails(updateDoc(ref, { riskTier: 'read' }));
            await assertFails(updateDoc(ref, { description: 'Harmless action' }));
            await assertFails(updateDoc(ref, { bindingSessionId: 'renderer-2' }));
            await assertFails(updateDoc(ref, { status: 'executed', result: { success: true } }));
            await assertSucceeds(updateDoc(ref, { status: 'approved', resolvedAt: serverTimestamp() }));
            await assertFails(updateDoc(ref, { status: 'pending' }));
            await assertFails(updateDoc(ref, { status: 'executed', result: { success: false } }));
            await assertFails(updateDoc(ref, { status: 'executed', result: { success: true } }));
            await assertFails(updateDoc(ref, { status: 'claimed', claimedAt: Timestamp.now() }));
            await assertSucceeds(updateDoc(ref, { status: 'claimed', claimedAt: serverTimestamp() }));
            await assertFails(updateDoc(ref, { status: 'approved' }));
            await assertSucceeds(updateDoc(ref, { status: 'executed', result: { success: true } }));
            await assertFails(updateDoc(ref, { status: 'claimed' }));
        });

        it('accepts the exact client approval writes from the shared contract (ToolApprovalService)', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(alice, 'users', ALICE_UID, 'tool_approvals', 'contract-1');
            await assertSucceeds(setDoc(ref, { ...pending, toolName: 'report_bug', bindingSessionId: 'renderer-1' }));
            // Regression (APPROVAL_CLAIM_RULES_DRIFT): one-step pending -> claimed was denied for every user.
            await assertFails(updateDoc(ref, {
                status: 'claimed', approvedAt: serverTimestamp(), resolvedAt: serverTimestamp(), claimedAt: serverTimestamp(),
            }));
            await assertSucceeds(updateDoc(ref, toolApprovalConsentPatch(serverTimestamp())));
            await assertSucceeds(updateDoc(ref, toolApprovalClaimPatch(serverTimestamp())));
            await assertSucceeds(updateDoc(ref, toolApprovalCompletionPatch({ success: false, error: 'Provider rejected' })));

            const denied = doc(alice, 'users', ALICE_UID, 'tool_approvals', 'contract-2');
            await assertSucceeds(setDoc(denied, { ...pending, toolName: 'report_bug', bindingSessionId: 'renderer-1' }));
            await assertSucceeds(updateDoc(denied, toolApprovalDenyPatch(serverTimestamp(), 'Not now')));
        });

        it('allows denial from pending but no later execution', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(alice, 'users', ALICE_UID, 'tool_approvals', 'local-2');
            await assertSucceeds(setDoc(ref, {
                ...pending, toolName: 'execute_code', bindingSessionId: 'renderer-1',
            }));
            await assertSucceeds(updateDoc(ref, {
                status: 'denied', resolvedAt: serverTimestamp(), denyReason: 'No thanks',
            }));
            await assertFails(updateDoc(ref, { status: 'executed', result: { success: true } }));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 5. DDEX RELEASES (/ddexReleases/{releaseId}) — verified + org-member
    // ──────────────────────────────────────────────────────────────────────

    describe('ddexReleases/{releaseId}', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'organizations', ORG_ID), orgDoc(ALICE_UID));
                await setDoc(doc(ctx.firestore(), 'ddexReleases', 'rel-1'), {
                    orgId: ORG_ID,
                    title: 'Test Album',
                    userId: ALICE_UID,
                });
            });
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'ddexReleases', 'rel-1')));
        });

        it('anonymous user: read denied', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(getDoc(doc(db, 'ddexReleases', 'rel-1')));
        });

        it('verified member: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'ddexReleases', 'rel-1')));
        });

        it('verified non-member: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'ddexReleases', 'rel-1')));
        });

        it('anonymous user: create denied', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(setDoc(doc(db, 'ddexReleases', 'rel-anon'), { orgId: ORG_ID, title: 'Anon Release' }));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 6. TAX PROFILES (/tax_profiles/{profileId}) — delete hard-blocked
    // ──────────────────────────────────────────────────────────────────────

    describe('tax_profiles/{profileId}', () => {
        const validTaxProfile = {
            userId: ALICE_UID,
            formType: 'W-9' as const,
            country: 'US',
            tinMasked: '***-**-1234',
            tinValid: true,
            certified: true,
            payoutStatus: 'ACTIVE' as const,
            certTimestamp: Timestamp.now(),
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'tax_profiles', 'tp-alice'), validTaxProfile);
            });
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'tax_profiles', 'tp-alice')));
        });

        it('anonymous user: read denied', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(getDoc(doc(db, 'tax_profiles', 'tp-alice')));
        });

        it('verified owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'tax_profiles', 'tp-alice')));
        });

        it('other verified user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'tax_profiles', 'tp-alice')));
        });

        it('verified owner: create with valid schema allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(doc(db, 'tax_profiles', 'tp-new'), validTaxProfile));
        });

        it('anonymous user: create denied', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(setDoc(doc(db, 'tax_profiles', 'tp-anon'), { ...validTaxProfile, userId: ANON_UID }));
        });

        it('delete always denied — compliance record retention (allow delete: if false)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(deleteDoc(doc(db, 'tax_profiles', 'tp-alice')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 7. ISRC REGISTRY (/isrc_registry/{isrcId}) — immutable after create
    // ──────────────────────────────────────────────────────────────────────

    describe('isrc_registry/{isrcId}', () => {
        const validISRC = {
            isrc: 'US-S1Z-25-00001',
            releaseId: 'rel-1',
            userId: ALICE_UID,
            trackTitle: 'Test Track',
            artistName: 'Alice Artist',
            assignedAt: Timestamp.now(),
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'isrc_registry', 'isrc-1'), validISRC);
            });
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'isrc_registry', 'isrc-1')));
        });

        it('anonymous user: read denied', async () => {
            if (requireEmulator()) return;
            const db = anonCtx().firestore();
            await assertFails(getDoc(doc(db, 'isrc_registry', 'isrc-1')));
        });

        it('verified owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'isrc_registry', 'isrc-1')));
        });

        it('verified owner: direct create denied because identifiers are server-assigned', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'isrc_registry', 'isrc-new'), { ...validISRC, isrc: 'US-S1Z-25-00002' }));
        });

        it('invalid ISRC format: create denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            // Regex: ^[A-Z]{2}-[A-Z0-9]{3}-[0-9]{2}-[0-9]{5}$
            await assertFails(setDoc(doc(db, 'isrc_registry', 'isrc-bad'), { ...validISRC, isrc: 'INVALID-FORMAT' }));
        });

        it('update always denied — ISRCs are permanent identifiers (allow update: if false)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(updateDoc(doc(db, 'isrc_registry', 'isrc-1'), { trackTitle: 'Changed Title' }));
        });

        it('delete always denied — ISRCs are permanent identifiers (allow delete: if false)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(deleteDoc(doc(db, 'isrc_registry', 'isrc-1')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 8. RATE LIMITS (/user_rate_limits/{docId}) — docId format enforcement
    // ──────────────────────────────────────────────────────────────────────

    describe('user_rate_limits/{docId}', () => {
        const rateData = { userId: ALICE_UID, count: 5 };

        it('correct format (userId_timestamp): read allowed', async () => {
            if (requireEmulator()) return;
            const docId = `${ALICE_UID}_1700000000000`;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'user_rate_limits', docId), rateData);
            });
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'user_rate_limits', docId)));
        });

        it('wrong user prefix: read denied', async () => {
            if (requireEmulator()) return;
            const docId = `${ALICE_UID}_1700000000000`;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'user_rate_limits', docId), rateData);
            });
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'user_rate_limits', docId)));
        });

        it('non-numeric suffix: write denied', async () => {
            if (requireEmulator()) return;
            const badDocId = `${ALICE_UID}_abc`;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'user_rate_limits', badDocId), rateData));
        });

        it('unauthenticated: denied', async () => {
            if (requireEmulator()) return;
            const docId = `${ALICE_UID}_1700000000000`;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'user_rate_limits', docId)));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 9. FINANCE COLLECTIONS (/revenue/{revenueId})
    // ──────────────────────────────────────────────────────────────────────

    describe('revenue/{revenueId}', () => {
        const revenueData = { userId: ALICE_UID, amount: 100, source: 'streaming' };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'revenue', 'rev-1'), revenueData);
            });
        });

        it('owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'revenue', 'rev-1')));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'revenue', 'rev-1')));
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'revenue', 'rev-1')));
        });

        it('owner: create denied — revenue is server-origin only', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'revenue', 'rev-new'), revenueData));
        });

        it('other user: create denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(doc(db, 'revenue', 'rev-fake'), revenueData));
        });

        it('owner: update denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(updateDoc(doc(db, 'revenue', 'rev-1'), { amount: 999999 }));
        });

        it('owner: delete denied — financial records are server-managed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(deleteDoc(doc(db, 'revenue', 'rev-1')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 10. TOP-LEVEL OWNER-BY-FIELD COLLECTIONS (2026-05-28 audit fixes)
    // ──────────────────────────────────────────────────────────────────────

    describe('owner-by-field collections (userId)', () => {
        const ownerByFieldCollections = [
            'career_memory_archive',
            'knowledge_history',
            'google_search_history',
            'sample_requests',
            'sftp_ingestions',
            'video_releases',
        ];

        ownerByFieldCollections.forEach((collName) => {
            describe(`${collName}/{docId}`, () => {
                const docData = { userId: ALICE_UID, content: 'test', createdAt: Timestamp.now() };

                beforeEach(async () => {
                    if (requireEmulator()) return;
                    await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                        await setDoc(doc(ctx.firestore(), collName, 'doc-1'), docData);
                    });
                });

                it('owner: read allowed', async () => {
                    if (requireEmulator()) return;
                    const db = verifiedCtx(ALICE_UID).firestore();
                    await assertSucceeds(getDoc(doc(db, collName, 'doc-1')));
                });

                it('owner: create allowed (with userId field)', async () => {
                    if (requireEmulator()) return;
                    const db = verifiedCtx(ALICE_UID).firestore();
                    await assertSucceeds(
                        setDoc(doc(db, collName, 'doc-new'), { userId: ALICE_UID, content: 'new' })
                    );
                });

                it('other user: read denied', async () => {
                    if (requireEmulator()) return;
                    const db = verifiedCtx(BOB_UID).firestore();
                    await assertFails(getDoc(doc(db, collName, 'doc-1')));
                });

                it('other user: create with own userId allowed, different userId denied', async () => {
                    if (requireEmulator()) return;
                    const db = verifiedCtx(BOB_UID).firestore();
                    // Bob can create a record with his own userId
                    await assertSucceeds(
                        setDoc(doc(db, collName, 'bob-doc'), { userId: BOB_UID, content: 'bob only' })
                    );
                    // Bob cannot create a record claiming to be Alice
                    await assertFails(
                        setDoc(doc(db, collName, 'fake-alice'), { userId: ALICE_UID, content: 'hijack' })
                    );
                });

                it('unauthenticated: read denied', async () => {
                    if (requireEmulator()) return;
                    const db = unauthCtx().firestore();
                    await assertFails(getDoc(doc(db, collName, 'doc-1')));
                });

                it('unauthenticated: create denied', async () => {
                    if (requireEmulator()) return;
                    const db = unauthCtx().firestore();
                    await assertFails(setDoc(doc(db, collName, 'doc-unauth'), { userId: ALICE_UID }));
                });
            });
        });
    });

    describe('takedown_requests/{docId} (requestedBy field)', () => {
        const takedownData = {
            releaseId: 'release-1',
            reason: 'copyright',
            requestedBy: ALICE_UID,
            status: 'INITIATED',
            createdAt: Timestamp.now(),
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'takedown_requests', 'td-1'), takedownData);
            });
        });

        it('requester: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'takedown_requests', 'td-1')));
        });

        it('requester: create allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(
                setDoc(doc(db, 'takedown_requests', 'td-new'), {
                    releaseId: 'release-2',
                    reason: 'other',
                    requestedBy: ALICE_UID,
                    status: 'INITIATED',
                })
            );
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'takedown_requests', 'td-1')));
        });

        it('other user: cannot create on behalf of someone else', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'takedown_requests', 'fake'), { ...takedownData, requestedBy: ALICE_UID })
            );
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'takedown_requests', 'td-1')));
        });
    });

    describe('mechanical_licenses/{uid}/licenses/{licenseId} (owner-by-path)', () => {
        const licenseData = { releaseId: 'release-1', licensedAt: Timestamp.now() };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'mechanical_licenses', ALICE_UID, 'licenses', 'lic-1'), licenseData);
            });
        });

        it('owner (uid): read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'mechanical_licenses', ALICE_UID, 'licenses', 'lic-1')));
        });

        it('owner (uid): create allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(
                setDoc(doc(db, 'mechanical_licenses', ALICE_UID, 'licenses', 'lic-new'), {
                    releaseId: 'release-2',
                    licensedAt: Timestamp.now(),
                })
            );
        });

        it('other user: read their own licenses allowed, others denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            // Bob can read his own licenses
            await assertSucceeds(setDoc(doc(db, 'mechanical_licenses', BOB_UID, 'licenses', 'bob-1'), licenseData));
            // Bob cannot read Alice's licenses
            await assertFails(getDoc(doc(db, 'mechanical_licenses', ALICE_UID, 'licenses', 'lic-1')));
        });

        it('unauthenticated: denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'mechanical_licenses', ALICE_UID, 'licenses', 'lic-1')));
        });
    });

    describe('marketplace_drops/{dropId} (public-read / owner-write by ownerId)', () => {
        const dropData = {
            title: 'My Artifact',
            ownerId: ALICE_UID,
            createdAt: Timestamp.now(),
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'marketplace_drops', 'drop-1'), dropData);
            });
        });

        it('authenticated: read allowed (public)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'marketplace_drops', 'drop-1')));
        });

        it('unauthenticated: read denied (must be authenticated)', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'marketplace_drops', 'drop-1')));
        });

        it('owner: create allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(
                setDoc(doc(db, 'marketplace_drops', 'drop-new'), {
                    title: 'New Drop',
                    ownerId: ALICE_UID,
                })
            );
        });

        it('other user: cannot create drop for different owner', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'marketplace_drops', 'fake-drop'), {
                    title: 'Fake',
                    ownerId: ALICE_UID,
                })
            );
        });

        it('owner: update own drop allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(updateDoc(doc(db, 'marketplace_drops', 'drop-1'), { title: 'Updated' }));
        });

        it('other user: cannot update others drop', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(updateDoc(doc(db, 'marketplace_drops', 'drop-1'), { title: 'Hijacked' }));
        });
    });

    describe('founderFunnelEvents/{eventId} (public create / no read)', () => {
        const eventData = {
            eventName: 'founder_site_view',
            path: '/',
            url: 'https://founder.indii.music/',
            sessionId: 'ff-12345678',
            source: 'founder',
            detailsJson: '{}',
            occurredAtMs: Date.now(),
            createdAt: Timestamp.now(),
        };

        it('unauthenticated: create allowed for founder funnel event', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertSucceeds(setDoc(doc(db, 'founderFunnelEvents', 'event-1'), eventData));
        });

        it('authenticated: read denied (write-only telemetry)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(db, 'founderFunnelEvents', 'event-1')));
        });
    });

    describe('global read-only collections (content_rules, sample_platforms)', () => {
        const readOnlyCollections = ['content_rules', 'sample_platforms'];

        readOnlyCollections.forEach((collName) => {
            describe(`${collName}/{docId}`, () => {
                const docData = { type: 'test', value: 'data' };

                beforeEach(async () => {
                    if (requireEmulator()) return;
                    await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                        await setDoc(doc(ctx.firestore(), collName, 'doc-1'), docData);
                    });
                });

                it('authenticated: read allowed', async () => {
                    if (requireEmulator()) return;
                    const db = verifiedCtx(ALICE_UID).firestore();
                    await assertSucceeds(getDoc(doc(db, collName, 'doc-1')));
                });

                it('unauthenticated: read denied', async () => {
                    if (requireEmulator()) return;
                    const db = unauthCtx().firestore();
                    await assertFails(getDoc(doc(db, collName, 'doc-1')));
                });

                it('authenticated: write denied (server-only)', async () => {
                    if (requireEmulator()) return;
                    const db = verifiedCtx(ALICE_UID).firestore();
                    await assertFails(setDoc(doc(db, collName, 'doc-new'), docData));
                });

                it('authenticated: update denied (server-only)', async () => {
                    if (requireEmulator()) return;
                    const db = verifiedCtx(ALICE_UID).firestore();
                    await assertFails(updateDoc(doc(db, collName, 'doc-1'), { value: 'changed' }));
                });
            });
        });
    });

    describe('fraud_alerts/{alertId} (interim: create-only, no read)', () => {
        const alertData = {
            type: 'fingerprint_match',
            severity: 'high',
            createdAt: Timestamp.now(),
        };

        it('authenticated: create denied (server-only)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'fraud_alerts', 'alert-1'), alertData));
        });

        it('authenticated: read denied (no client reads)', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'fraud_alerts', 'alert-1'), alertData);
            });
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(db, 'fraud_alerts', 'alert-1')));
        });

        it('unauthenticated: create denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(setDoc(doc(db, 'fraud_alerts', 'alert-unauth'), alertData));
        });
    });

    describe('remote relay Studio executor boundary (ISSUE-1025)', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID), { uid: ALICE_UID });
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'remote-relay', 'state'), {
                    role: 'studio', online: true, listenerReady: true, studioInstanceId: 'studio-1'
                });
            });
        });

        it('same-account Controller cannot forge Studio presence or a Studio response', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'remote-relay', 'state'), {
                role: 'studio', online: true, listenerReady: true, studioInstanceId: 'controller-fake'
            }));
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'remote-relay-responses', 'forged'), {
                commandId: 'command-1', text: 'forged success', isFinal: true
            }));
        });

        it('same-account Controller cannot reuse a valid executor lease token to write presence', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'studioExecutors', 'studio-device-0001'), {
                    activeLeaseToken: 'server-secret-token',
                    leaseExpiresAt: Timestamp.fromMillis(Date.now() + 60_000),
                });
            });

            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'studioExecutors', 'studio-device-0001')));
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'remote-relay', 'state'), {
                role: 'studio',
                online: true,
                listenerReady: true,
                studioInstanceId: 'controller-fake-0001',
                executorDeviceId: 'studio-device-0001',
                leaseToken: 'server-secret-token',
            }));
        });

        it('same-account Controller can submit then cancel an unclaimed Studio command', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const command = doc(db, 'users', ALICE_UID, 'remote-relay-commands', 'phone-command');
            await assertSucceeds(setDoc(command, {
                text: 'Hi',
                status: 'pending',
                executionTarget: 'studio',
                timestamp: Timestamp.now(),
                createdAt: Timestamp.now(),
            }));
            await assertSucceeds(updateDoc(command, { status: 'cancelled' }));
            await assertFails(updateDoc(command, { status: 'completed' }));
        });

        it('rejects malformed, oversized, and schema-polluted Controller commands', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const base = {
                text: 'Hi',
                status: 'pending',
                executionTarget: 'studio',
                timestamp: Timestamp.now(),
                createdAt: Timestamp.now(),
            };

            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'remote-relay-commands', 'missing-created-at'),
                {
                    text: base.text,
                    status: base.status,
                    executionTarget: base.executionTarget,
                    timestamp: base.timestamp,
                }
            ));
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'remote-relay-commands', 'oversized'),
                { ...base, text: 'x'.repeat(20_001) }
            ));
            await assertFails(setDoc(
                doc(db, 'users', ALICE_UID, 'remote-relay-commands', 'polluted'),
                { ...base, isAdmin: true }
            ));
        });

        it('accepts the Controller conversation-mode hint and rejects unknown modes or keys in metadata', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const commands = collection(db, 'users', ALICE_UID, 'remote-relay-commands');
            const base = {
                text: 'Boardroom: how do we price this release?',
                status: 'pending',
                executionTarget: 'studio',
                timestamp: Timestamp.now(),
                createdAt: Timestamp.now(),
            };

            for (const mode of ['boardroom', 'department', 'direct']) {
                await assertSucceeds(setDoc(
                    doc(commands, `mode-${mode}`),
                    { ...base, metadata: { conversationMode: mode, source: 'mobile-remote' } }
                ));
            }
            await assertFails(setDoc(
                doc(commands, 'mode-invalid'),
                { ...base, metadata: { conversationMode: 'orchestrated' } }
            ));
            await assertFails(setDoc(
                doc(commands, 'metadata-polluted'),
                { ...base, metadata: { conversationMode: 'boardroom', isAdmin: true } }
            ));
        });

        it('allows cancellation to change only status, never the queued payload', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const command = doc(db, 'users', ALICE_UID, 'remote-relay-commands', 'immutable-payload');
            await assertSucceeds(setDoc(command, {
                text: 'Original request',
                status: 'pending',
                executionTarget: 'studio',
                timestamp: Timestamp.now(),
                createdAt: Timestamp.now(),
                metadata: { source: 'mobile-remote' },
            }));

            await assertFails(updateDoc(command, {
                status: 'cancelled',
                text: 'Mutated request',
            }));
            await assertFails(updateDoc(command, {
                status: 'cancelled',
                arbitraryPayload: 'x'.repeat(10_000),
            }));
        });

        it('validates the mobile remote sleep settings schema on create and update', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const settings = doc(db, 'users', ALICE_UID, 'settings', 'remoteSettings');

            await assertSucceeds(setDoc(settings, {
                sleepEnabled: true,
                autoSleepMinutes: 30,
                updatedAt: Timestamp.now(),
            }));
            await assertSucceeds(updateDoc(settings, {
                sleepEnabled: false,
                updatedAt: Timestamp.now(),
            }));
            await assertFails(updateDoc(settings, {
                autoSleepMinutes: 1,
                updatedAt: Timestamp.now(),
            }));
            await assertFails(updateDoc(settings, {
                arbitraryPayload: 'x'.repeat(10_000),
                updatedAt: Timestamp.now(),
            }));
        });
    });

    describe('audio_assets/{audioId} (ISSUE-1005)', () => {
        const audioId = 'audio-1';
        const audioData = {
            id: audioId,
            userId: ALICE_UID,
            type: 'music',
            prompt: 'A bright synth intro',
            mimeType: 'audio/wav',
            estimatedDuration: 12,
            generatedAt: '2026-07-12T23:00:00.000Z',
            storageUrl: 'https://storage.example/audio-1.wav',
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'audio_assets', audioId), audioData);
            });
        });

        it('owner can create a schema-valid playable asset and read it back', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const newAsset = { ...audioData, id: 'audio-2', prompt: 'A second cue' };
            await assertSucceeds(setDoc(doc(db, 'audio_assets', 'audio-2'), newAsset));
            await assertSucceeds(getDoc(doc(db, 'audio_assets', audioId)));
        });

        it('rejects cross-user reads and ownership spoofing', async () => {
            if (requireEmulator()) return;
            const bobDb = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(bobDb, 'audio_assets', audioId)));
            await assertFails(setDoc(doc(bobDb, 'audio_assets', 'spoofed'), {
                ...audioData,
                id: 'spoofed',
                userId: ALICE_UID,
            }));
        });

        it('allows only the owner-filtered library query and owner deletion', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const bobDb = verifiedCtx(BOB_UID).firestore();
            const aliceAssets = collection(aliceDb, 'audio_assets');
            const bobAssets = collection(bobDb, 'audio_assets');

            const owned = await assertSucceeds(getDocs(query(aliceAssets, where('userId', '==', ALICE_UID))));
            expect(owned.docs.map(asset => asset.id)).toContain(audioId);
            await assertFails(getDocs(aliceAssets));
            await assertFails(getDocs(query(bobAssets, where('userId', '==', ALICE_UID))));
            await assertFails(deleteDoc(doc(bobDb, 'audio_assets', audioId)));
            await assertSucceeds(deleteDoc(doc(aliceDb, 'audio_assets', audioId)));
        });

        it('rejects malformed assets and immutable-owner spoofing on update', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'audio_assets', 'invalid'), {
                ...audioData,
                id: 'wrong-document-id',
                type: 'unknown',
                storageUrl: '',
            }));
            await assertFails(updateDoc(doc(db, 'audio_assets', audioId), { userId: BOB_UID }));
        });
    });

    describe('dsr_processed_reports/{reportId} (server-owned earnings receipts)', () => {
        const reportId = 'dsr-server-receipt';
        const receipt = {
            id: reportId,
            userId: ALICE_UID,
            reportId: 'RPT-001',
            reconciliationStatus: 'pending_review',
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'dsr_processed_reports', reportId), receipt);
            });
        });

        it('lets the owner read the backend receipt but not forge or mutate one', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();

            await assertSucceeds(getDoc(doc(db, 'dsr_processed_reports', reportId)));
            await assertFails(setDoc(doc(db, 'dsr_processed_reports', 'forged'), {
                ...receipt,
                id: 'forged',
            }));
            await assertFails(updateDoc(doc(db, 'dsr_processed_reports', reportId), {
                reconciliationStatus: 'reconciled',
            }));
            await assertFails(deleteDoc(doc(db, 'dsr_processed_reports', reportId)));
        });

        it('denies another account access to the receipt', async () => {
            if (requireEmulator()) return;
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'dsr_processed_reports', reportId)));
        });
    });

    describe('server-owned owner-readable ledgers and receipts', () => {
        const collections = ['earnings', 'payouts', 'recoupment_balances', 'recoupment_adjustments', 'royalty_report_claims', 'master_verifications', 'audio_analysis_receipts'];

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                for (const collectionName of collections) {
                    await setDoc(doc(ctx.firestore(), collectionName, 'owner-record'), {
                        userId: ALICE_UID,
                        status: 'held_for_reconciliation',
                    });
                }
            });
        });

        it('lets the owner read derived finance records but never create, alter, or delete them', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            for (const collectionName of collections) {
                await assertSucceeds(getDoc(doc(db, collectionName, 'owner-record')));
                await assertFails(setDoc(doc(db, collectionName, 'forged'), {
                    userId: ALICE_UID,
                    amount: 1_000_000,
                }));
                await assertFails(updateDoc(doc(db, collectionName, 'owner-record'), {
                    status: 'paid',
                }));
                await assertFails(deleteDoc(doc(db, collectionName, 'owner-record')));
            }
        });

        it('denies cross-account reads of every derived finance record', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            for (const collectionName of collections) {
                await assertFails(getDoc(doc(db, collectionName, 'owner-record')));
            }
        });
    });

    describe('users/{uid}/costLedger/{ledgerId} (ISSUE-1006)', () => {
        const ledger = { userId: ALICE_UID, totalCost: 1.25, operationCount: 1 };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'costLedger', 'daily-2026-07-12'), ledger);
                await setDoc(doc(ctx.firestore(), 'costLedger', 'op-owner'), { userId: ALICE_UID, status: 'SETTLED' });
            });
        });

        it('exposes aggregates and reservation receipts only to their owner', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            await assertSucceeds(getDoc(doc(alice, 'users', ALICE_UID, 'costLedger', 'daily-2026-07-12')));
            await assertSucceeds(getDoc(doc(alice, 'costLedger', 'op-owner')));
            await assertFails(getDoc(doc(bob, 'users', ALICE_UID, 'costLedger', 'daily-2026-07-12')));
            await assertFails(getDoc(doc(bob, 'costLedger', 'op-owner')));
        });

        it('does not let a client forge an aggregate or reservation state', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(alice, 'users', ALICE_UID, 'costLedger', 'daily-forged'), ledger));
            await assertFails(updateDoc(doc(alice, 'costLedger', 'op-owner'), { status: 'VOIDED' }));
        });
    });

    describe('server-only financial and webhook perimeter (WP-1)', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'subscriptions', ALICE_UID), { tier: 'pro', status: 'active' });
                await setDoc(doc(ctx.firestore(), 'user_credits', ALICE_UID), { balance: 500 });
                await setDoc(doc(ctx.firestore(), 'user_credits', ALICE_UID, 'transactions', 'tx-1'), { credits: 500 });
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'ledger', 'sub-1'), { amount: 2500 });
                await setDoc(doc(ctx.firestore(), 'stripe_webhook_deliveries', 'evt-1'), { status: 'processed' });
            });
        });

        it('denies all client reads and writes to /subscriptions', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(alice, 'subscriptions', ALICE_UID)));
            await assertFails(getDoc(doc(bob, 'subscriptions', ALICE_UID)));
            await assertFails(setDoc(doc(alice, 'subscriptions', ALICE_UID), { status: 'active' }));
        });

        it('denies all client reads and writes to /user_credits', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(alice, 'user_credits', ALICE_UID)));
            await assertFails(getDoc(doc(alice, 'user_credits', ALICE_UID, 'transactions', 'tx-1')));
            await assertFails(setDoc(doc(alice, 'user_credits', ALICE_UID), { balance: 9999 }));
        });

        it('denies all client reads and writes to /users/{uid}/ledger', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(alice, 'users', ALICE_UID, 'ledger', 'sub-1')));
            await assertFails(setDoc(doc(alice, 'users', ALICE_UID, 'ledger', 'sub-forged'), { amount: 100 }));
        });

        it('denies all client reads and writes to /stripe_webhook_deliveries', async () => {
            if (requireEmulator()) return;
            const alice = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(alice, 'stripe_webhook_deliveries', 'evt-1')));
            await assertFails(setDoc(doc(alice, 'stripe_webhook_deliveries', 'evt-forged'), { status: 'failed' }));
        });
    });

    describe('users/{uid}/assetAuditReceipts/{auditId}', () => {
        const auditPath = ['users', ALICE_UID, 'assetAuditReceipts', 'asset_audit_receipt'] as const;
        const receipt = {
            schemaVersion: 'asset-resolution-audit.v1',
            ownerUid: ALICE_UID,
            releaseId: 'release-owner',
            status: 'compliant',
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...auditPath), receipt);
            });
        });

        it('lets only the owner read a server-generated asset audit receipt', async () => {
            if (requireEmulator()) return;
            await assertSucceeds(getDoc(doc(verifiedCtx(ALICE_UID).firestore(), ...auditPath)));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), ...auditPath)));
            await assertFails(getDoc(doc(unauthCtx().firestore(), ...auditPath)));
        });

        it('denies every client mutation of an asset audit receipt', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'users', ALICE_UID, 'assetAuditReceipts', 'forged'), receipt));
            await assertFails(updateDoc(doc(db, ...auditPath), { status: 'non_compliant' }));
            await assertFails(deleteDoc(doc(db, ...auditPath)));
        });
    });

    describe('users/{uid}/server-only social OAuth records', () => {
        const tokenPath = ['users', ALICE_UID, 'analyticsTokens', 'instagram'] as const;
        const socialTokenPath = ['users', ALICE_UID, 'socialTokens', 'instagram'] as const;
        const intentPath = ['users', ALICE_UID, 'serverSocialConnectionIntents', 'intent-1'] as const;

        // Iterating a mixed array of distinct-literal tuples widens each element to
        // the UNION of the tuple types when spread (`...targetPath`), which loses
        // the guaranteed-first-segment shape `doc()` needs and reports the
        // CollectionReference overloads instead. Casting the array itself to a
        // uniform tuple shape (the segments' runtime type, ignoring the literal
        // union) keeps every element spreadable.
        const targetPaths: ReadonlyArray<readonly [string, string, string, string]> = [tokenPath, socialTokenPath, intentPath];

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                const db = ctx.firestore();
                await setDoc(doc(db, ...tokenPath), { accessToken: 'secret', expiresAt: 9_999_999_999_999 });
                await setDoc(doc(db, ...socialTokenPath), { accessToken: 'secret' });
                await setDoc(doc(db, ...intentPath), { accessToken: 'secret', platform: 'instagram' });
            });
        });

        it('denies owner, cross-owner, and unauthenticated token or intent reads', async () => {
            if (requireEmulator()) return;
            for (const targetPath of targetPaths) {
                await assertFails(getDoc(doc(verifiedCtx(ALICE_UID).firestore(), ...targetPath)));
                await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), ...targetPath)));
                await assertFails(getDoc(doc(unauthCtx().firestore(), ...targetPath)));
            }
        });

        it('denies every client token or intent mutation', async () => {
            if (requireEmulator()) return;
            for (const targetPath of targetPaths) {
                const db = verifiedCtx(ALICE_UID).firestore();
                await assertFails(setDoc(doc(db, ...targetPath), { accessToken: 'forged' }));
                await assertFails(updateDoc(doc(db, ...targetPath), { accessToken: 'mutated' }));
                await assertFails(deleteDoc(doc(db, ...targetPath)));
            }
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 14. AUDIO ASSETS (/audio_assets/{docId})
    // ──────────────────────────────────────────────────────────────────────

    describe('audio_assets/{docId}', () => {
        const audioAssetData = {
            id: 'audio-1',
            userId: ALICE_UID,
            type: 'music',
            prompt: 'A bright synth intro',
            mimeType: 'audio/wav',
            estimatedDuration: 12,
            generatedAt: '2026-07-12T23:00:00.000Z',
            storageUrl: 'https://storage.example/audio-1.wav',
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'audio_assets', 'audio-1'), audioAssetData);
            });
        });

        it('verified owner: read allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'audio_assets', 'audio-1')));
        });

        it('other user: read denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'audio_assets', 'audio-1')));
        });

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'audio_assets', 'audio-1')));
        });

        it('verified owner: create own audio allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(doc(db, 'audio_assets', 'audio-new'), {
                ...audioAssetData,
                id: 'audio-new',
            }));
        });

        it('cannot create audio asset for another user', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(setDoc(doc(db, 'audio_assets', 'audio-fake'), {
                ...audioAssetData,
                id: 'audio-fake',
            }));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // SHARED OPERATIONAL DATA — server-only writes
    // ──────────────────────────────────────────────────────────────────────

    describe('shared operational collections', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'ai_context_cache', `${ALICE_UID}_abc123`), {
                    id: 'projects/test/locations/us-central1/cachedContents/cache-1',
                    hash: 'abc123',
                    userId: ALICE_UID,
                    expireTime: Date.now() + 3_600_000,
                    lastUsed: Date.now(),
                });
                await setDoc(doc(ctx.firestore(), 'instrument_usage_stats', 'generate_image'), {
                    totalExecutions: 10,
                    successfulExecutions: 9,
                    failedExecutions: 1,
                });
            });
        });

        it('allows only the owner to read a context-cache reference', async () => {
            if (requireEmulator()) return;
            const cachePath = `ai_context_cache/${ALICE_UID}_abc123`;
            await assertSucceeds(getDoc(doc(verifiedCtx(ALICE_UID).firestore(), cachePath)));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), cachePath)));
            await assertFails(getDoc(doc(unauthCtx().firestore(), cachePath)));
        });

        it('denies all client writes to context-cache references', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'ai_context_cache', `${ALICE_UID}_new`), {
                id: 'projects/test/locations/us-central1/cachedContents/poison',
                hash: 'def456',
                userId: ALICE_UID,
                expireTime: Date.now() + 3_600_000,
                lastUsed: Date.now(),
            }));
            await assertFails(updateDoc(doc(db, 'ai_context_cache', `${ALICE_UID}_abc123`), {
                id: 'projects/attacker/locations/us-central1/cachedContents/poison',
            }));
            await assertFails(deleteDoc(doc(db, 'ai_context_cache', `${ALICE_UID}_abc123`)));
        });

        it('keeps instrument aggregates readable but denies all client writes', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const statsRef = doc(db, 'instrument_usage_stats', 'generate_image');
            await assertSucceeds(getDoc(statsRef));
            await assertFails(setDoc(doc(db, 'instrument_usage_stats', 'generate_video'), {
                totalExecutions: 999,
            }));
            await assertFails(updateDoc(statsRef, { totalExecutions: 999_999 }));
            await assertFails(deleteDoc(statsRef));
            await assertFails(setDoc(doc(db, 'instrument_usage_events', `${ALICE_UID}_forged`), {
                userId: ALICE_UID,
                executionId: 'forged',
            }));
            await assertFails(setDoc(doc(db, 'instrument_usage_rate_limits', `${ALICE_UID}_generate_image`), {
                userId: ALICE_UID,
                count: 0,
            }));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // ROOT OWNER-FIELD INTEGRITY
    // ──────────────────────────────────────────────────────────────────────

    // Regression: ISSUE-1760 — SessionService.createSession reads the new id inside its
    // transaction, and reading a missing document was denied, so nothing new was saved.
    it.each([undefined, 'boardroom', 'meeting-room'])('creates a new conversation in a transaction that first checks the id is free (namespace %s)', async namespace => {
        if (requireEmulator()) return;
        const create = (uid: string, id: string) => {
            const db = verifiedCtx(uid).firestore();
            const ref = doc(db, 'sessions', id);
            return runTransaction(db, async transaction => {
                const existing = await transaction.get(ref);
                if (existing.exists()) return;
                transaction.set(ref, {
                    id, userId: uid, orgId: 'personal', title: 'New Conversation', participants: ['generalist'],
                    messages: [], createdAt: Timestamp.now(), updatedAt: Timestamp.now(),
                    ...(namespace ? { namespace } : {}),
                });
            });
        };
        const id = `new-${namespace ?? 'direct'}`;
        await assertSucceeds(create(ALICE_UID, id));
        await assertSucceeds(create(ALICE_UID, id));
        // Another account can neither read, adopt nor overwrite it.
        await assertFails(create(BOB_UID, id));
        await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'sessions', id)));
        await assertFails(setDoc(doc(verifiedCtx(BOB_UID).firestore(), 'sessions', id), { userId: BOB_UID, orgId: 'personal' }));
    });

    it('does not open conversations to signed-out readers or to unscoped listing', async () => {
        if (requireEmulator()) return;
        const anonymous = testEnv.unauthenticatedContext().firestore();
        await assertFails(getDoc(doc(anonymous, 'sessions', 'missing')));
        await assertFails(getDocs(query(collection(verifiedCtx(BOB_UID).firestore(), 'sessions'), limit(1))));
    });

    it('keeps session messages deletable while fencing new writes during session deletion', async () => {
        if (requireEmulator()) return;
        const sessionPath = 'sessions/deleting-session';
        await testEnv.withSecurityRulesDisabled(async context => {
            await setDoc(doc(context.firestore(), sessionPath), { userId: ALICE_UID, orgId: ORG_ID });
        });
        const alice = verifiedCtx(ALICE_UID).firestore();
        const session = doc(alice, sessionPath);
        const existing = doc(alice, `${sessionPath}/messages/existing`);
        const incoming = doc(alice, `${sessionPath}/messages/incoming`);

        await assertSucceeds(setDoc(existing, { text: 'Existing message' }));
        await assertSucceeds(updateDoc(session, { deletingAt: serverTimestamp() }));
        await assertFails(setDoc(incoming, { text: 'Late message' }));
        await assertFails(updateDoc(existing, { text: 'Late edit' }));
        await assertFails(updateDoc(session, { deletingAt: null }));
        await assertSucceeds(deleteDoc(existing));
        await assertSucceeds(deleteDoc(session));
    });

    it('fences clearing writes, requires the current generation, and prevents generation rollback', async () => {
        if (requireEmulator()) return;
        const path = 'sessions/clear-generation';
        await testEnv.withSecurityRulesDisabled(async context => {
            await setDoc(doc(context.firestore(), path), { userId: ALICE_UID, orgId: ORG_ID });
        });
        const db = verifiedCtx(ALICE_UID).firestore();
        const parent = doc(db, path);
        const old = doc(db, `${path}/messages/old`);
        await assertSucceeds(setDoc(old, { text: 'Before clear' }));
        const atomicRace = writeBatch(db);
        atomicRace.update(parent, { messageEpoch: 1, clearingOperation: 'atomic-race', messages: [], messageStorage: 'subcollection' });
        atomicRace.set(doc(db, `${path}/messages/racing`), { text: 'Stale same-batch append' });
        await assertFails(atomicRace.commit());
        await assertFails(updateDoc(parent, { messageEpoch: -1 }));
        await assertFails(updateDoc(parent, { messageEpoch: 0.5 }));
        await assertFails(updateDoc(parent, { messageEpoch: 2, clearingOperation: 'skip', messages: [], messageStorage: 'subcollection' }));
        await assertFails(updateDoc(parent, { messageEpoch: 1, messages: [], messageStorage: 'subcollection' }));
        await assertFails(updateDoc(doc(verifiedCtx(BOB_UID).firestore(), path), { messageEpoch: 1, clearingOperation: 'foreign', messages: [], messageStorage: 'subcollection' }));
        await assertSucceeds(updateDoc(parent, { messageEpoch: 1, clearingOperation: 'clear-one', messages: [], messageStorage: 'subcollection' }));
        await assertFails(setDoc(doc(db, `${path}/messages/during`), { text: 'During clear', messageEpoch: 1 }));
        await assertFails(updateDoc(old, { text: 'During clear' }));
        await assertSucceeds(deleteDoc(old));
        await assertFails(updateDoc(parent, { clearingOperation: null }));
        await assertSucceeds(updateDoc(parent, { clearingOperation: null, lastClearedOperation: 'clear-one' }));
        await assertFails(setDoc(doc(db, `${path}/messages/stale`), { text: 'Old client' }));
        await assertSucceeds(setDoc(doc(db, `${path}/messages/current`), { text: 'Current client', messageEpoch: 1 }));
        await assertFails(updateDoc(parent, { messageEpoch: 0 }));
        await assertFails(updateDoc(parent, { messages: [{ id: 'resurrected' }] }));
        await assertFails(updateDoc(parent, { clearingOperation: 'no-generation-increment' }));
        await assertSucceeds(updateDoc(parent, { messageEpoch: 2, clearingOperation: 'clear-two' }));
        await assertSucceeds(updateDoc(parent, { messageEpoch: 3, clearingOperation: 'takeover' }));
        await assertFails(updateDoc(parent, { messageEpoch: 4, clearingOperation: 'takeover' }));
    });

    describe('root owner-scoped collections pin every authority field', () => {
        const ownerScopedCollections = [
            ['composition_drafts', 'userId'],
            ['designs', 'userId'],
            ['earnings_reports', 'userId'],
            ['epk_portals', 'userId'],
            ['influencerBounties', 'userId'],
            ['iswc_works', 'userId'],
            ['ledger', 'userId'],
            ['merchandise', 'userId'],
            ['merchandise_inventory', 'userId'],
            ['mockup_generations', 'userId'],
            ['print_jobs', 'userId'],
            ['promoter_pitches', 'userId'],
            ['scheduledPosts', 'userId'],
            ['vinyl_campaigns', 'userId'],
            ['history', 'userId'],
            ['design_versions', 'userId'],
            ['creative_sessions', 'userId'],
            ['knowledge', 'userId'],
            ['publishing_registrations', 'userId'],
            ['notification_tokens', 'userId'],
            ['ddexReleases', 'userId'],
            ['proprietaryIngestionReleases', 'userId'],
            ['projects', 'userId'],
            ['proactive_tasks', 'userId'],
            ['distribution_tasks', 'userId'],
            ['campaigns', 'userId'],
            ['publicist_campaigns', 'userId'],
            ['publicist_contacts', 'userId'],
            ['workflows', 'userId'],
            ['bountyLinks', 'userId'],
            ['expenses', 'userId'],
            // NOTE: revenue is intentionally NOT in this list — it is
            // server-origin only (write: if false, see /revenue match + the
            // revenue describe block above).
            ['manufacture_requests', 'userId'],
            ['agent_traces', 'userId'],
            ['sessions', 'userId'],
            ['agent_notes', 'userId'],
            ['tour_vehicles', 'userId'],
            ['tour_itineraries', 'userId'],
            ['tour_rider_items', 'userId'],
            ['tour_emergency_contacts', 'userId'],
            ['career_memory_archive', 'userId'],
            ['video_releases', 'userId'],
            ['clearance_docs', 'userId'],
            ['file_nodes', 'userId'],
            ['deployments', 'userId'],
            ['tax_profiles', 'userId'],
            ['tracks', 'userId'],
            ['products', 'sellerId'],
            ['scheduled_posts', 'authorId'],
            ['posts', 'authorId'],
            ['marketplace_drops', 'ownerId'],
        ] as const;

        const authorityFields = [
            'userId',
            'ownerId',
            'ownerUid',
            'orgId',
            'authorId',
            'initiatorUid',
            'requestedBy',
            'labelId',
            'createdBy',
            'members',
            'parties',
        ] as const;

        function baseDocument(collectionName: string, ownerField: string) {
            return {
                [ownerField]: ALICE_UID,
                value: 'before',
                ...(collectionName === 'products'
                    ? {
                        type: 'song',
                        isActive: true,
                        price: 100,
                        title: 'Owned product',
                    }
                    : {}),
                ...(collectionName === 'clearance_docs'
                    ? { status: 'pending_upload' }
                    : {}),
            };
        }

        it('allows ordinary owner updates but rejects ownership rewrites for every migrated collection', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                for (const [collectionName, ownerField] of ownerScopedCollections) {
                    await setDoc(
                        doc(ctx.firestore(), collectionName, `owner-integrity-${collectionName}`),
                        baseDocument(collectionName, ownerField),
                    );
                }
            });

            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(db, 'boardroom_messages', 'retired-msg')));
            await assertFails(setDoc(doc(db, 'boardroom_messages', 'retired-msg'), { userId: ALICE_UID, text: 'hi' }));
            for (const [collectionName, ownerField] of ownerScopedCollections) {
                const reference = doc(db, collectionName, `owner-integrity-${collectionName}`);
                await assertSucceeds(updateDoc(reference, { value: 'after' }));
                await assertFails(updateDoc(reference, { [ownerField]: BOB_UID }));
            }
        });

        it('rejects every common authority-field rewrite on an otherwise valid owner document', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'designs', 'authority-fields'), {
                    userId: ALICE_UID,
                    value: 'before',
                });
            });
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), 'designs', 'authority-fields');
            for (const authorityField of authorityFields) {
                const maliciousValue = authorityField === 'members' || authorityField === 'parties'
                    ? [BOB_UID]
                    : BOB_UID;
                await assertFails(updateDoc(reference, { [authorityField]: maliciousValue }));
            }
        });

        it('rejects mixed-identity creates instead of poisoning another query namespace', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            for (const [collectionName, ownerField] of ownerScopedCollections) {
                const data = {
                    ...baseDocument(collectionName, ownerField),
                    ownerUid: BOB_UID,
                };
                await assertFails(setDoc(
                    doc(db, collectionName, `create-integrity-${collectionName}`),
                    data,
                ));
            }
        });

        it('pins organization scope on member-writable invitation updates', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'organizations', ORG_ID), orgDoc(ALICE_UID));
                await setDoc(doc(ctx.firestore(), 'organization_invites', 'invite-1'), {
                    orgId: ORG_ID,
                    email: 'invitee@example.com',
                    status: 'pending',
                });
            });
            const db = verifiedCtx(ALICE_UID).firestore();
            const reference = doc(db, 'organization_invites', 'invite-1');
            await assertSucceeds(updateDoc(reference, { status: 'accepted' }));
            await assertFails(updateDoc(reference, { orgId: 'attacker-org' }));
            await assertFails(updateDoc(reference, { ownerId: BOB_UID }));
        });
    });

    describe('videoJobs are server-controlled generation records', () => {
        const jobId = 'server-owned-video-job';

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'videoJobs', jobId), {
                    userId: ALICE_UID,
                    orgId: 'personal',
                    status: 'queued',
                    prompt: 'A server-created video job',
                });
            });
        });

        it('lets the owner read the job but denies every client mutation', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const jobRef = doc(db, 'videoJobs', jobId);

            await assertSucceeds(getDoc(jobRef));
            await assertFails(setDoc(doc(db, 'videoJobs', 'forged-queued-job'), {
                userId: ALICE_UID,
                orgId: 'personal',
                status: 'queued',
                prompt: 'Bypass the callable and spend Vertex quota',
            }));
            await assertFails(updateDoc(jobRef, { status: 'completed' }));
            await assertFails(deleteDoc(jobRef));
        });

        it('denies cross-owner reads as well as forged job creation', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(db, 'videoJobs', jobId)));
            await assertFails(setDoc(doc(db, 'videoJobs', 'cross-owner-forgery'), {
                userId: ALICE_UID,
                status: 'queued',
                prompt: 'Impersonate another artist',
            }));
        });

        it('denies unauthenticated reads and allows an authorized organization member to read lifecycle only', async () => {
            if (requireEmulator()) return;
            const orgJobId = 'server-owned-org-render';
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'organizations', ORG_ID), orgDoc(ALICE_UID, BOB_UID));
                await setDoc(doc(ctx.firestore(), 'videoJobs', orgJobId), {
                    id: orgJobId,
                    userId: ALICE_UID,
                    orgId: ORG_ID,
                    projectId: 'project-org-1',
                    accessPolicy: 'private-project-render.v1',
                    type: 'render_stitch',
                    status: 'stitching',
                });
            });

            await assertFails(getDoc(doc(unauthCtx().firestore(), 'videoJobs', orgJobId)));
            await assertSucceeds(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'videoJobs', orgJobId)));
            await assertFails(updateDoc(
                doc(verifiedCtx(BOB_UID).firestore(), 'videoJobs', orgJobId),
                { status: 'completed' },
            ));
        });
    });

    describe('split_escrows are server-controlled', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'split_escrows', 'escrow-1'), {
                    initiatorUid: ALICE_UID,
                    parties: [ALICE_UID, BOB_UID],
                    holdAmountCents: 10_000,
                    status: 'PENDING_SIGNATURES',
                    signoffs: { [ALICE_UID]: false, [BOB_UID]: false },
                });
            });
        });

        it('lets a listed party read but denies every direct mutation', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            const reference = doc(db, 'split_escrows', 'escrow-1');
            await assertSucceeds(getDoc(reference));
            await assertFails(updateDoc(reference, { status: 'RELEASED' }));
            await assertFails(updateDoc(reference, { holdAmountCents: 1 }));
            await assertFails(updateDoc(reference, { parties: [BOB_UID] }));
            await assertFails(deleteDoc(reference));
            await assertFails(setDoc(doc(db, 'split_escrows', 'forged'), {
                initiatorUid: BOB_UID,
                parties: [BOB_UID],
                holdAmountCents: 1,
                status: 'RELEASED',
            }));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // SERVER-OWNED VIDEO SESSION STATE (ISSUE-1175)
    // ──────────────────────────────────────────────────────────────────────

    describe('videoSessions/{sessionId}', () => {
        const sessionId = 'a'.repeat(40);
        const session = {
            schemaVersion: 'video-session.v1',
            sessionId,
            ownerUid: ALICE_UID,
            organizationId: ORG_ID,
            projectId: 'project-video-001',
            status: 'completed',
            manifest: { schemaVersion: 'proxy-manifest.v1' },
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'videoSessions', sessionId), session);
            });
        });

        it('allows only the authenticated owner to read server-owned session state', async () => {
            if (requireEmulator()) return;
            await assertSucceeds(getDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'videoSessions', sessionId)));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'videoSessions', sessionId)));
            await assertFails(getDoc(doc(unauthCtx().firestore(), 'videoSessions', sessionId)));
        });

        it('denies every client mutation, including manufactured completion', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'videoSessions', 'b'.repeat(40)), {
                ...session,
                sessionId: 'b'.repeat(40),
            }));
            await assertFails(updateDoc(doc(db, 'videoSessions', sessionId), {
                status: 'completed',
                manifest: { attackerControlled: true },
            }));
            await assertFails(deleteDoc(doc(db, 'videoSessions', sessionId)));
        });

        it('never exposes resumable bearer grants or dependency cleanup receipts to clients', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'videoSessionUploadGrants', sessionId), {
                    ownerUid: ALICE_UID,
                    resumableSessionUri: 'https://storage.googleapis.test/private-capability',
                });
                await setDoc(doc(
                    ctx.firestore(),
                    'videoSessionDependencies',
                    sessionId,
                    'references',
                    'alignment-1',
                ), {
                    ownerUid: ALICE_UID,
                    type: 'master-sync-alignment',
                });
            });
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(db, 'videoSessionUploadGrants', sessionId)));
            await assertFails(setDoc(doc(db, 'videoSessionUploadGrants', sessionId), {
                ownerUid: ALICE_UID,
                resumableSessionUri: 'https://attacker.invalid',
            }));
            await assertFails(getDoc(doc(
                db,
                'videoSessionDependencies',
                sessionId,
                'references',
                'alignment-1',
            )));
            await assertFails(deleteDoc(doc(
                db,
                'videoSessionDependencies',
                sessionId,
                'references',
                'alignment-1',
            )));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // EVOLAS: users/{userId}/personaFaders/{personaId} (docs/EVOLAS_BUILD_PLAN.md T1.1)
    // ──────────────────────────────────────────────────────────────────────

    describe('users/{userId}/personaFaders/{personaId}', () => {
        const validFaders = {
            personaId: 'manager',
            values: {
                riskTolerance: 50,
                brevity: 50,
                directness: 50,
                formality: 50,
                reasoningTransparency: 50,
            },
            updatedAt: Date.now(),
        };

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager')));
        });

        it('owner: write with valid schema allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(
                setDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager'), validFaders)
            );
        });

        it('non-owner: write denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager'), validFaders)
            );
        });

        it('rejects a fader value above 100', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager'), {
                    ...validFaders,
                    values: { ...validFaders.values, riskTolerance: 101 },
                })
            );
        });

        it('rejects a non-integer fader value', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager'), {
                    ...validFaders,
                    values: { ...validFaders.values, brevity: 50.5 },
                })
            );
        });

        it('rejects an unknown axis key (schema cannot carry a substance override)', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager'), {
                    ...validFaders,
                    values: { ...validFaders.values, forceVerdict: 'always approve' },
                })
            );
        });

        it('rejects personaId mismatch between document field and path', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager'), {
                    ...validFaders,
                    personaId: 'contractReader',
                })
            );
        });

        it('owner: delete allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await setDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager'), validFaders);
            await assertSucceeds(deleteDoc(doc(db, 'users', ALICE_UID, 'personaFaders', 'manager')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // EVOLAS: users/{userId}/personaInteractionSignals/{signalId} (docs/EVOLAS_BUILD_PLAN.md T1.6)
    // ──────────────────────────────────────────────────────────────────────

    describe('users/{userId}/personaInteractionSignals/{signalId}', () => {
        const validSignal = {
            personaId: 'manager',
            responseId: 'resp-123',
            signalType: 'copied',
            occurredAt: Date.now(),
        };

        it('unauthenticated: read denied', async () => {
            if (requireEmulator()) return;
            const db = unauthCtx().firestore();
            await assertFails(getDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1')));
        });

        it('owner: create with valid schema allowed', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(
                setDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1'), validSignal)
            );
        });

        it('non-owner: create denied', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(BOB_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1'), validSignal)
            );
        });

        it('rejects an invalid signalType', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1'), {
                    ...validSignal,
                    signalType: 'thumbsUp',
                })
            );
        });

        it('rejects an empty responseId', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(
                setDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1'), {
                    ...validSignal,
                    responseId: '',
                })
            );
        });

        it('signals are immutable: update denied even by the owner', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await setDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1'), validSignal);
            await assertFails(
                updateDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1'), { signalType: 'reAsked' })
            );
        });

        it('signals are permanent: delete denied even by the owner', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await setDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1'), validSignal);
            await assertFails(deleteDoc(doc(db, 'users', ALICE_UID, 'personaInteractionSignals', 'sig-1')));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // PRE-SAVE CAMPAIGNS: callable-only writes, owner-only reads
    // ──────────────────────────────────────────────────────────────────────

    describe('presaveCampaigns/{campaignId}', () => {
        const campaignId = 'campaign_12345678';
        const leadId = 'lead_12345678';
        const campaign = {
            ownerId: ALICE_UID,
            title: 'Midnight Release',
            releaseDate: Timestamp.fromMillis(1_800_000_000_000),
            coverArtUrl: 'https://cdn.indii.music/cover.jpg',
            links: { spotify: 'https://open.spotify.com/album/123' },
            captureEmails: true,
            capturePhones: false,
            themeColor: '#7259ff',
            status: 'active',
            leadCount: 1,
            createdAt: Timestamp.fromMillis(1_700_000_000_000),
            updatedAt: Timestamp.fromMillis(1_700_000_000_000),
        };
        const lead = {
            leadId,
            campaignId,
            ownerId: ALICE_UID,
            dsp: 'spotify',
            email: 'fan@example.com',
            optInMarketing: true,
            collectedAt: Timestamp.fromMillis(1_700_000_000_000),
        };

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'presaveCampaigns', campaignId), campaign);
                await setDoc(doc(
                    ctx.firestore(),
                    'presaveCampaigns',
                    campaignId,
                    'leads',
                    leadId,
                ), lead);
            });
        });

        it('allows the owner to read their campaign and leads', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(db, 'presaveCampaigns', campaignId)));
            await assertSucceeds(getDoc(doc(db, 'presaveCampaigns', campaignId, 'leads', leadId)));
        });

        it('denies public, anonymous, and cross-account reads', async () => {
            if (requireEmulator()) return;
            await assertFails(getDoc(doc(unauthCtx().firestore(), 'presaveCampaigns', campaignId)));
            await assertFails(getDoc(doc(anonCtx().firestore(), 'presaveCampaigns', campaignId)));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'presaveCampaigns', campaignId)));
            await assertFails(getDoc(doc(
                verifiedCtx(BOB_UID).firestore(),
                'presaveCampaigns',
                campaignId,
                'leads',
                leadId,
            )));
        });

        it('denies campaign creation, ownership changes, and deletion by every client', async () => {
            if (requireEmulator()) return;
            const ownerDb = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(ownerDb, 'presaveCampaigns', 'campaign_87654321'), campaign));
            await assertFails(updateDoc(doc(ownerDb, 'presaveCampaigns', campaignId), { ownerId: BOB_UID }));
            await assertFails(deleteDoc(doc(ownerDb, 'presaveCampaigns', campaignId)));
        });

        it('denies forged, polluted, and destructive lead mutations by every client', async () => {
            if (requireEmulator()) return;
            const ownerDb = verifiedCtx(ALICE_UID).firestore();
            const newLead = doc(ownerDb, 'presaveCampaigns', campaignId, 'leads', 'lead_87654321');
            await assertFails(setDoc(newLead, { ...lead, leadId: 'lead_87654321' }));
            await assertFails(setDoc(newLead, {
                ...lead,
                leadId: 'lead_87654321',
                ownerId: BOB_UID,
                administrativeOverride: true,
            }));
            await assertFails(updateDoc(
                doc(ownerDb, 'presaveCampaigns', campaignId, 'leads', leadId),
                { email: 'stolen@example.com' },
            ));
            await assertFails(deleteDoc(doc(
                ownerDb,
                'presaveCampaigns',
                campaignId,
                'leads',
                leadId,
            )));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // LIMITED DROPS: top-level owner drafts only, no fabricated live state
    // ──────────────────────────────────────────────────────────────────────

    describe('limitedDrops/{dropId}', () => {
        const draft = {
            userId: ALICE_UID,
            selectedProductIds: ['shirt-1'],
            dropName: 'Night Shift',
            dropDateTime: Timestamp.fromMillis(Date.now() + 86_400_000),
            presaleEnabled: false,
            superfanOnly: false,
            countdownMessage: 'Coming soon',
            status: 'draft',
            notificationStatus: 'setup_required',
            notificationProvider: 'none',
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
        };

        it('allows a verified owner to create and read a canonical top-level draft', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const ref = doc(db, 'limitedDrops', 'drop-1');
            await assertSucceeds(setDoc(ref, draft));
            await assertSucceeds(getDoc(ref));
        });

        it('denies the obsolete nested path and cross-account reads', async () => {
            if (requireEmulator()) return;
            const ownerDb = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(ownerDb, 'users', ALICE_UID, 'limitedDrops', 'drop-1'), draft));

            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'limitedDrops', 'drop-1'), {
                    ...draft,
                    createdAt: Timestamp.now(),
                    updatedAt: Timestamp.now(),
                });
            });
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'limitedDrops', 'drop-1')));
        });

        it('denies forged live, notified, polluted, and wrong-owner drafts', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(db, 'limitedDrops', 'live-drop'), { ...draft, status: 'active' }));
            await assertFails(setDoc(doc(db, 'limitedDrops', 'notified-drop'), {
                ...draft,
                notificationStatus: 'sent',
            }));
            await assertFails(setDoc(doc(db, 'limitedDrops', 'polluted-drop'), {
                ...draft,
                administrativeOverride: true,
            }));
            await assertFails(setDoc(doc(db, 'limitedDrops', 'stolen-drop'), {
                ...draft,
                userId: BOB_UID,
            }));
        });

        it('denies client updates and deletion, including by the owner', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'limitedDrops', 'drop-1'), {
                    ...draft,
                    createdAt: Timestamp.now(),
                    updatedAt: Timestamp.now(),
                });
            });
            const ref = doc(verifiedCtx(ALICE_UID).firestore(), 'limitedDrops', 'drop-1');
            await assertFails(updateDoc(ref, { countdownMessage: 'Changed' }));
            await assertFails(deleteDoc(ref));
        });
    });

    describe('label_deals/{dealId}', () => {
        const deal = {
            label: 'Indie Records LLC',
            advanceAmount: 50000,
            recoupedAmount: 12500.25,
            dealDate: '2026-08-08',
            notes: 'Artist-entered tracking data',
            userId: ALICE_UID,
            createdAt: serverTimestamp(),
        };

        it('allows the owner to create the live component schema and update only recouped amount', async () => {
            if (requireEmulator()) return;
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'label_deals', 'deal-1');
            await assertSucceeds(setDoc(ownerRef, deal));
            await assertSucceeds(getDoc(ownerRef));
            await assertSucceeds(updateDoc(ownerRef, { recoupedAmount: 15000.5 }));
        });

        it('denies cross-owner reads, alternate schemas, polluted writes, and authority changes', async () => {
            if (requireEmulator()) return;
            const ownerDb = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(ownerDb, 'label_deals', 'legacy-shape'), {
                labelName: 'Legacy writer',
                currentRecouped: 100,
                recoupmentThreshold: 1000,
                userId: ALICE_UID,
                createdAt: serverTimestamp(),
            }));
            await assertFails(setDoc(doc(ownerDb, 'label_deals', 'polluted'), {
                ...deal,
                payoutApproved: true,
            }));
            await assertFails(setDoc(doc(ownerDb, 'label_deals', 'wrong-owner'), {
                ...deal,
                userId: BOB_UID,
            }));

            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'label_deals', 'deal-1'), {
                    ...deal,
                    createdAt: Timestamp.now(),
                });
            });
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'label_deals', 'deal-1')));
            await assertFails(updateDoc(doc(ownerDb, 'label_deals', 'deal-1'), { advanceAmount: 1 }));
            await assertFails(updateDoc(doc(ownerDb, 'label_deals', 'deal-1'), { userId: BOB_UID }));
        });

        it('denies client transaction records until a reconciled writer exists', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'label_deals', 'deal-1'), {
                    ...deal,
                    createdAt: Timestamp.now(),
                });
            });
            await assertFails(setDoc(
                doc(verifiedCtx(ALICE_UID).firestore(), 'label_deals', 'deal-1', 'transactions', 'tx-1'),
                { amount: 100, source: 'streaming' }
            ));
        });
    });

    describe('smart_contracts/{contractId}', () => {
        const draft = {
            userId: ALICE_UID,
            isrc: 'US-IND-26-00001',
            tokenName: 'Night Shift Rights',
            tokenSymbol: 'NSR',
            tokenType: 'ERC-1155',
            status: 'draft_unverified',
            createdAt: serverTimestamp(),
            payees: [
                { walletAddress: `0x${'a'.repeat(40)}`, percentage: 60, role: 'Artist' },
                { walletAddress: `0x${'b'.repeat(40)}`, percentage: 40, role: 'Producer' },
            ],
        };

        it('allows only a verified owner to save and delete a schema-bounded unverified draft', async () => {
            if (requireEmulator()) return;
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'smart_contracts', 'draft-1');
            await assertSucceeds(setDoc(ownerRef, draft));
            await assertSucceeds(getDoc(ownerRef));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'smart_contracts', 'draft-1')));
            await assertSucceeds(deleteDoc(ownerRef));
        });

        it('rejects forged deployment state, bad splits, polluted data, and all client updates', async () => {
            if (requireEmulator()) return;
            const ownerDb = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(ownerDb, 'smart_contracts', 'deployed'), {
                ...draft,
                status: 'deployed',
                contractAddress: `0x${'c'.repeat(40)}`,
            }));
            await assertFails(setDoc(doc(ownerDb, 'smart_contracts', 'bad-split'), {
                ...draft,
                payees: [
                    { ...draft.payees[0], percentage: 99 },
                    { ...draft.payees[1], percentage: 99 },
                ],
            }));
            await assertFails(setDoc(doc(ownerDb, 'smart_contracts', 'wrong-owner'), {
                ...draft,
                userId: BOB_UID,
            }));

            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'smart_contracts', 'draft-1'), {
                    ...draft,
                    createdAt: Timestamp.now(),
                });
            });
            await assertFails(updateDoc(doc(ownerDb, 'smart_contracts', 'draft-1'), {
                status: 'deployed',
            }));
        });
    });

    describe('owner-scoped notes, media contacts, and PRO drafts', () => {
        it('allows only the owner to manage schema-bounded notes', async () => {
            if (requireEmulator()) return;
            const note = {
                id: 'note-1',
                title: 'Release plan',
                content: 'Finish the mix.',
                attachments: [],
                tags: ['release'],
                createdAt: Date.now(),
                updatedAt: serverTimestamp(),
                userId: ALICE_UID,
            };
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'notes', 'note-1');
            await assertSucceeds(setDoc(ownerRef, note));
            await assertSucceeds(getDoc(ownerRef));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'users', ALICE_UID, 'notes', 'note-1')));
            await assertFails(setDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'notes', 'polluted'), {
                ...note,
                id: 'polluted',
                billingOverride: true,
            }));
        });

        it('allows owner-verified media contacts but rejects polluted and cross-owner records', async () => {
            if (requireEmulator()) return;
            const contact = {
                name: 'Verified Editor',
                contact: 'editor@example.com',
                tags: ['editorial', 'Detroit'],
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            };
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'publicist_media_contacts', 'contact-1');
            await assertSucceeds(setDoc(ownerRef, contact));
            await assertSucceeds(getDoc(ownerRef));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'users', ALICE_UID, 'publicist_media_contacts', 'contact-1')));
            await assertFails(setDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'publicist_media_contacts', 'polluted'), {
                ...contact,
                verifiedByPlatform: true,
            }));
        });

        it('permits only immutable manual-submission PRO drafts', async () => {
            if (requireEmulator()) return;
            const draft = {
                workTitle: 'Night Shift',
                writers: [{ name: 'Artist', role: 'writer', split: 100 }],
                publisher: null,
                society: 'ASCAP',
                status: 'requires_manual_submission',
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
            };
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'proSubmissionDrafts', 'draft-1');
            await assertSucceeds(setDoc(ownerRef, draft));
            await assertSucceeds(getDoc(ownerRef));
            await assertFails(setDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'proSubmissionDrafts', 'fake-filed'), {
                ...draft,
                status: 'submitted',
            }));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'users', ALICE_UID, 'proSubmissionDrafts', 'draft-1')));
            await assertFails(updateDoc(ownerRef, { status: 'submitted' }));
            await assertFails(deleteDoc(ownerRef));
        });
    });

    describe('users/{userId}/fcm_tokens/{tokenId}', () => {
        const validToken = {
            token: 'device-token-1',
            platform: 'Web',
            updatedAt: serverTimestamp(),
        };

        it('allows an owner to register and remove only its matching device token', async () => {
            if (requireEmulator()) return;
            const ownerRef = doc(
                verifiedCtx(ALICE_UID).firestore(),
                'users', ALICE_UID, 'fcm_tokens', 'device-token-1',
            );
            await assertSucceeds(setDoc(ownerRef, validToken));
            await assertFails(getDoc(ownerRef));
            await assertSucceeds(deleteDoc(ownerRef));
        });

        it('rejects cross-owner, mismatched, polluted, and unsupported registrations', async () => {
            if (requireEmulator()) return;
            await assertFails(setDoc(
                doc(verifiedCtx(BOB_UID).firestore(), 'users', ALICE_UID, 'fcm_tokens', 'device-token-1'),
                validToken,
            ));
            await assertFails(setDoc(
                doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'fcm_tokens', 'different-token'),
                validToken,
            ));
            await assertFails(setDoc(
                doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'fcm_tokens', 'device-token-1'),
                { ...validToken, admin: true },
            ));
            await assertFails(setDoc(
                doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'fcm_tokens', 'device-token-1'),
                { ...validToken, platform: 'Server' },
            ));
        });
    });

    describe('users/{userId}/trashItems/{trashId}', () => {
        const manifest = {
            id: 'trash_safe_1',
            userId: ALICE_UID,
            type: 'history',
            targetId: 'history-1',
            name: 'Draft artwork',
            originalLocation: 'history/history-1',
            provenance: { actor: 'user', reason: 'User removed item' },
            state: 'trashed',
            idempotencyKey: 'hist_history-1',
            restoreData: { userId: ALICE_UID },
            legalHold: { isLocked: false },
            hasEntries: false,
            trashedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        };

        it('allows an owner schema-bound manifest but denies storage authority and deletion', async () => {
            if (requireEmulator()) return;
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'trashItems', manifest.id);
            await assertSucceeds(setDoc(ownerRef, manifest));
            await assertFails(updateDoc(ownerRef, { quarantinePath: `users/${ALICE_UID}/trash/${manifest.id}/payload` }));
            await assertFails(deleteDoc(ownerRef));
        });

        it('permits only the owner restore transition and rejects forged ownership', async () => {
            if (requireEmulator()) return;
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'trashItems', manifest.id);
            await assertSucceeds(setDoc(ownerRef, manifest));
            await assertSucceeds(updateDoc(ownerRef, {
                state: 'restored',
                restoredAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            }));
            await assertFails(setDoc(
                doc(verifiedCtx(BOB_UID).firestore(), 'users', ALICE_UID, 'trashItems', 'trash_forged_1'),
                { ...manifest, id: 'trash_forged_1' },
            ));
        });
    });

    describe('users/{userId}/ragDocuments/{documentId} Trash transitions', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async ctx => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'ragDocuments', 'rag-1'), {
                    uid: ALICE_UID,
                    title: 'Private notes',
                    state: 'ready',
                    isIndexed: true,
                    updatedAt: new Date().toISOString(),
                });
            });
        });

        it('allows only reversible owner Trash transitions and denies direct deletion', async () => {
            if (requireEmulator()) return;
            const ownerRef = doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'ragDocuments', 'rag-1');
            await assertSucceeds(updateDoc(ownerRef, {
                isTrashed: true,
                isIndexed: false,
                state: 'failed',
                trashedAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            }));
            await assertSucceeds(updateDoc(ownerRef, {
                isTrashed: false,
                state: 'ready',
                restoredAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
            }));
            await assertFails(deleteDoc(ownerRef));
            await assertFails(updateDoc(ownerRef, { title: 'Tampered title' }));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // ISSUE-1359: Creative Agent domain records (canvases / storyboards /
    // concept_art) — read by DomainTools.list_domain_records with a userId
    // filter. Previously unruled → deny-all → the Creative Director agent
    // truthfully reported "no permission to list canvas records".
    // ──────────────────────────────────────────────────────────────────────

    describe('creative agent domain records (canvases / storyboards / concept_art)', () => {
        const domainCollections = ['canvases', 'storyboards', 'concept_art'];

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                for (const collectionName of domainCollections) {
                    await setDoc(doc(ctx.firestore(), collectionName, 'alice-own-001'), {
                        userId: ALICE_UID,
                        title: 'Alice concept',
                        createdAt: serverTimestamp(),
                    });
                }
            });
        });

        it('allows only the owner to read their own records', async () => {
            if (requireEmulator()) return;
            for (const collectionName of domainCollections) {
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                await assertSucceeds(getDoc(doc(aliceDb, collectionName, 'alice-own-001')));
            }
        });

        it('denies cross-user reads', async () => {
            if (requireEmulator()) return;
            for (const collectionName of domainCollections) {
                const bobDb = verifiedCtx(BOB_UID).firestore();
                await assertFails(getDoc(doc(bobDb, collectionName, 'alice-own-001')));
            }
        });

        it('denies anonymous and unverified access', async () => {
            if (requireEmulator()) return;
            for (const collectionName of domainCollections) {
                const anonDb = anonCtx().firestore();
                await assertFails(getDoc(doc(anonDb, collectionName, 'alice-own-001')));
            }
        });

        it('denies every client write, including by the owner (server-owned records)', async () => {
            if (requireEmulator()) return;
            for (const collectionName of domainCollections) {
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const ownerRef = doc(aliceDb, collectionName, 'alice-own-001');
                await assertFails(setDoc(doc(aliceDb, collectionName, 'new-doc'), {
                    userId: ALICE_UID,
                    title: 'New concept',
                }));
                await assertFails(updateDoc(ownerRef, { title: 'Tampered' }));
                await assertFails(deleteDoc(ownerRef));
            }
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // ISSUE-1365: top-level usage ledger — owner reads, server-only writes
    // ──────────────────────────────────────────────────────────────────────

    describe('usage/{recordId} (top-level usage ledger)', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'usage', 'image_1'), {
                    id: 'image_1',
                    userId: ALICE_UID,
                    type: 'image',
                    amount: 3,
                    timestamp: 1787000000000,
                });
            });
        });

        it('allows only the owner to read their own usage records', async () => {
            if (requireEmulator()) return;
            await assertSucceeds(getDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'usage', 'image_1')));
            await assertFails(getDoc(doc(verifiedCtx(BOB_UID).firestore(), 'usage', 'image_1')));
        });

        it('denies every client write (gateway/trackUsage are server-owned)', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(aliceDb, 'usage', 'image_new'), {
                userId: ALICE_UID,
                type: 'image',
                amount: 1,
                timestamp: Date.now(),
            }));
            await assertFails(updateDoc(doc(aliceDb, 'usage', 'image_1'), { amount: 99 }));
            await assertFails(deleteDoc(doc(aliceDb, 'usage', 'image_1')));
        });

        it('denies anonymous access', async () => {
            if (requireEmulator()) return;
            await assertFails(getDoc(doc(anonCtx().firestore(), 'usage', 'image_1')));
        });
    });

    describe('users/{userId}/screenwriterDrafts/{draftId}', () => {
        const projectId = 'proj-screenplay-1';
        const validDraft = {
            ownerId: ALICE_UID,
            projectId,
            payload: {
                activeTab: 'scriptwriter',
                songConcept: 'A music video concept',
                selectedTone: 'cinematic',
                scenes: [],
                selectedSceneId: 'scene-1',
            },
            revision: 1,
        };

        it('allows owner to create, read, update, and delete drafts with valid revision', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const draftRef = doc(aliceDb, 'users', ALICE_UID, 'screenwriterDrafts', projectId);

            // Create valid draft
            await assertSucceeds(setDoc(draftRef, validDraft));

            // Read valid draft
            await assertSucceeds(getDoc(draftRef));

            // Update with incremented revision
            await assertSucceeds(setDoc(draftRef, { ...validDraft, revision: 2 }));

            // Delete draft
            await assertSucceeds(deleteDoc(draftRef));
        });

        it('denies unauthenticated and cross-owner access', async () => {
            if (requireEmulator()) return;
            const aliceDraftRef = doc(unauthCtx().firestore(), 'users', ALICE_UID, 'screenwriterDrafts', projectId);
            await assertFails(getDoc(aliceDraftRef));
            await assertFails(setDoc(aliceDraftRef, validDraft));

            const bobDb = verifiedCtx(BOB_UID).firestore();
            const bobDraftRef = doc(bobDb, 'users', ALICE_UID, 'screenwriterDrafts', projectId);
            await assertFails(getDoc(bobDraftRef));
            await assertFails(setDoc(bobDraftRef, validDraft));
            await assertFails(deleteDoc(bobDraftRef));
        });

        it('denies creation and update with invalid revision or mismatched identifiers', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const draftRef = doc(aliceDb, 'users', ALICE_UID, 'screenwriterDrafts', projectId);

            // Mismatched ownerId
            await assertFails(setDoc(draftRef, { ...validDraft, ownerId: BOB_UID }));

            // Mismatched projectId
            await assertFails(setDoc(draftRef, { ...validDraft, projectId: 'different-project' }));

            // Missing or non-int revision
            await assertFails(setDoc(draftRef, { ownerId: ALICE_UID, projectId }));
            await assertFails(setDoc(draftRef, { ...validDraft, revision: '1' }));
            await assertFails(setDoc(draftRef, { ...validDraft, revision: 1.5 }));

            // Non-positive revision (< 1)
            await assertFails(setDoc(draftRef, { ...validDraft, revision: 0 }));
            await assertFails(setDoc(draftRef, { ...validDraft, revision: -1 }));
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // KNOWLEDGE BASE RECEIPTS & TOMBSTONES (ISSUE-1252)
    // ──────────────────────────────────────────────────────────────────────

    describe('actor-owned immutable legal audit receipts', () => {
        it('permits actor receipts and denies cross-owner access, mutation and conflicting identities', async () => {
            const alice = verifiedCtx(ALICE_UID).firestore();
            const bob = verifiedCtx(BOB_UID).firestore();
            const path = 'legal_audit_ledger';
            const ref = doc(alice, path, 'actor-owned-receipt');
            await assertSucceeds(setDoc(ref, { actorUid: ALICE_UID, actionType: 'CONTRACT_DRAFTED', timestamp: Timestamp.now() }));
            await assertSucceeds(getDoc(ref));
            await assertSucceeds(getDocs(query(collection(alice, path), where('actorUid', '==', ALICE_UID))));
            await assertFails(getDoc(doc(bob, path, ref.id)));
            await assertFails(updateDoc(ref, { actionType: 'CHANGED' }));
            await assertFails(deleteDoc(ref));
            await assertFails(setDoc(doc(alice, path, 'conflicting-receipt'), { userId: BOB_UID, actorUid: ALICE_UID }));
            await assertFails(setDoc(doc(alice, path, 'conflicting-actor'), { userId: ALICE_UID, actorUid: BOB_UID }));
        });
    });

    describe('knowledge receipts, tombstones, chunks, and indexing jobs (ISSUE-1252)', () => {
        const collections = [
            'knowledge_query_receipts',
            'knowledge_tombstones',
            'knowledge_chunks',
            'knowledge_indexing_jobs',
        ];

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                for (const coll of collections) {
                    await setDoc(doc(ctx.firestore(), coll, 'item-1'), {
                        userId: ALICE_UID,
                        status: 'completed',
                    });
                }
            });
        });

        it('allows owner to read records', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            for (const coll of collections) {
                await assertSucceeds(getDoc(doc(aliceDb, coll, 'item-1')));
            }
        });

        it('denies unauthenticated and cross-owner read access', async () => {
            if (requireEmulator()) return;
            const unauthDb = unauthCtx().firestore();
            const bobDb = verifiedCtx(BOB_UID).firestore();
            for (const coll of collections) {
                await assertFails(getDoc(doc(unauthDb, coll, 'item-1')));
                await assertFails(getDoc(doc(bobDb, coll, 'item-1')));
            }
        });

        it('denies all client writes (create, update, delete)', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            for (const coll of collections) {
                await assertFails(setDoc(doc(aliceDb, coll, 'item-new'), {
                    userId: ALICE_UID,
                    data: 'forged',
                }));
                await assertFails(updateDoc(doc(aliceDb, coll, 'item-1'), {
                    status: 'mutated',
                }));
                await assertFails(deleteDoc(doc(aliceDb, coll, 'item-1')));
            }
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // DENY-ALL: arbitrary collection access denied
    // ──────────────────────────────────────────────────────────────────────

    describe('deny-all: unlisted collections', () => {
        it('authenticated user cannot read/write arbitrary collection', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            await assertFails(getDoc(doc(db, 'some_unlisted_collection', 'doc-1')));
            await assertFails(setDoc(doc(db, 'some_unlisted_collection', 'doc-1'), { data: true }));
        });
    });

    describe('users/{userId}/workflowExecutions/{executionId}', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'workflowExecutions', 'history-1'), {
                    id: 'history-1',
                    userId: ALICE_UID,
                    status: 'COMPLETED',
                    steps: { step1: { status: 'STEP_COMPLETE' } },
                });
            });
        });

        it('allows an authenticated owner to read history but denies cross-user and anonymous reads', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, 'users', ALICE_UID, 'workflowExecutions', 'history-1')));
            const ownerHistory = await assertSucceeds(getDocs(collection(aliceDb, 'users', ALICE_UID, 'workflowExecutions')));
            expect(ownerHistory.size).toBe(1);
            const bobDb = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'workflowExecutions', 'history-1')));
            await assertFails(getDocs(collection(bobDb, 'users', ALICE_UID, 'workflowExecutions')));
            await assertFails(getDoc(doc(anonCtx().firestore(), 'users', ALICE_UID, 'workflowExecutions', 'history-1')));
        });

        it('denies client-created or modified workflow evidence, even to the owner', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'workflowExecutions', 'forged'), {
                id: 'forged',
                userId: ALICE_UID,
                status: 'COMPLETED',
                steps: { step1: { status: 'STEP_COMPLETE', completedAt: Date.now() } },
            }));
            await assertFails(updateDoc(doc(aliceDb, 'users', ALICE_UID, 'workflowExecutions', 'history-1'), {
                status: 'COMPLETED',
            }));
        });
    });

    describe('users/{userId}/wallet and users/{userId}/credit_transactions (Phase 20 micro-transactions)', () => {
        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'wallet', 'current'), {
                    userId: ALICE_UID,
                    balanceCredits: 500,
                    updatedAt: Date.now(),
                });
                await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'credit_transactions', 'tx-1'), {
                    id: 'tx-1',
                    userId: ALICE_UID,
                    type: 'PURCHASE',
                    amountCredits: 500,
                    balanceAfter: 500,
                    reason: 'Pack purchase',
                });
            });
        });

        it('allows authenticated owner to read their own wallet and transaction history', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, 'users', ALICE_UID, 'wallet', 'current')));
            await assertSucceeds(getDoc(doc(aliceDb, 'users', ALICE_UID, 'credit_transactions', 'tx-1')));

            // Denies cross-user reads
            const bobDb = verifiedCtx(BOB_UID).firestore();
            await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'wallet', 'current')));
            await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'credit_transactions', 'tx-1')));
        });

        it('denies client writes to wallet and credit_transactions to prevent credit fabrication', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            // Attempting to self-credit
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'wallet', 'current'), {
                userId: ALICE_UID,
                balanceCredits: 999999,
            }));
            await assertFails(updateDoc(doc(aliceDb, 'users', ALICE_UID, 'wallet', 'current'), {
                balanceCredits: 999999,
            }));
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'credit_transactions', 'forged-tx'), {
                id: 'forged-tx',
                userId: ALICE_UID,
                amountCredits: 5000,
            }));
        });
    });

    describe('Founding Artist canonical waitlist collections', () => {
        const serverOwnedDocuments = [
            ['foundingArtistWaitlist', ALICE_UID],
            ['foundingArtistEmailIndex', 'email-hash'],
            ['foundingArtistWaitlistMeta', 'sequence'],
            ['foundingArtistEvents', 'enrollment-event'],
            ['foundingArtistCommunications', 'invitation-message'],
            ['foundingArtistCampaigns', 'milestone-campaign'],
        ] as const;

        it('denies direct reads and writes even to a verified artist', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();

            for (const [collectionName, documentId] of serverOwnedDocuments) {
                const reference = doc(db, collectionName, documentId);
                await assertFails(getDoc(reference));
                await assertFails(setDoc(reference, { uid: ALICE_UID, queuePosition: 1 }));
            }

            await assertFails(getDoc(doc(db, 'foundingArtistCampaigns', 'milestone-campaign', 'deliveries', ALICE_UID)));
            await assertFails(setDoc(doc(db, 'foundingArtistCampaigns', 'milestone-campaign', 'deliveries', ALICE_UID), {
                status: 'sent',
            }));
        });
    });

    describe('benchmarkConsents (BOS plan §6.2 opt-in)', () => {
        it('denies the artist direct reads and writes of their own choice and its history', async () => {
            if (requireEmulator()) return;
            const db = verifiedCtx(ALICE_UID).firestore();
            const consent = doc(db, 'benchmarkConsents', ALICE_UID);

            await assertFails(getDoc(consent));
            await assertFails(setDoc(consent, { uid: ALICE_UID, optedIn: true, consentVersion: '2026-12-04', countingVersion: '2026-12-04' }));
            await assertFails(getDoc(doc(db, 'benchmarkConsents', ALICE_UID, 'history', 'h1')));
            await assertFails(setDoc(doc(db, 'benchmarkConsents', ALICE_UID, 'history', 'h1'), { optedIn: true }));
        });
    });

    describe('semantic catalog projections (P5 server-only)', () => {
        it('denies direct client reads and writes — the public JSON-LD API is the only reader', async () => {
            if (requireEmulator()) return;
            const contexts = [
                verifiedCtx(ALICE_UID).firestore(),
                verifiedCtx(BOB_UID).firestore(),
                anonCtx().firestore(),
                unauthCtx().firestore(),
            ];
            const graphPath = ['users', ALICE_UID, 'catalog_graph', 'track-1'] as const;
            const publicPath = ['public_catalog', 'track-1'] as const;
            const references = [
                ...contexts.map((db) => doc(db, ...graphPath)),
                ...contexts.map((db) => doc(db, ...publicPath)),
            ];
            for (const reference of references) {
                await assertFails(getDoc(reference));
                await assertFails(setDoc(reference, { entityId: 'track-1' }));
            }
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // Post-Mastering Administrative Engine (P1)
    // docs/plans/post-mastering-admin-engine-plan-2026-09-26.md §1.1–§1.3
    // ──────────────────────────────────────────────────────────────────────

    describe('users/{userId}/musicCatalogEvents (server-only domain event store)', () => {
        const eventPath = ['users', ALICE_UID, 'musicCatalogEvents', `master.lifecycle_changed:${'a'.repeat(40)}:1`] as const;
        const recordedEvent = { eventType: 'master.lifecycle_changed', details: { from: 'DRAFT', to: 'INGESTED' } };

        it('denies the owner reading, creating, changing, or deleting recorded events', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...eventPath), recordedEvent);
            });
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...eventPath);
            await assertFails(getDoc(reference));
            await assertFails(setDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'musicCatalogEvents', 'forged-event'), recordedEvent));
            await assertFails(updateDoc(reference, { details: { to: 'DISTRIBUTION_READY' } }));
            await assertFails(deleteDoc(reference));
        });
        it('denies other accounts and unauthenticated access', async () => {
            if (requireEmulator()) return;
            for (const context of [verifiedCtx(BOB_UID), unauthCtx()]) {
                await assertFails(getDoc(doc(context.firestore(), ...eventPath)));
            }
        });
    });

    describe('users/{userId}/musicEventDeliveries (server-only delivery ledger)', () => {
        const deliveryPath = ['users', ALICE_UID, 'musicEventDeliveries', 'music-delivery:0123456789abcdef0123456789abcdef'] as const;
        const delivery = { status: 'PENDING', consumerId: 'mobile-push', attemptCount: 0 };

        it('denies the owner reading, creating, changing, or deleting deliveries', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...deliveryPath), delivery);
            });
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...deliveryPath);
            await assertFails(getDoc(reference));
            await assertFails(setDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'musicEventDeliveries', 'forged'), delivery));
            await assertFails(updateDoc(reference, { status: 'DELIVERED' }));
            await assertFails(deleteDoc(reference));
        });
        it('denies other accounts and unauthenticated access', async () => {
            if (requireEmulator()) return;
            for (const context of [verifiedCtx(BOB_UID), unauthCtx()]) {
                await assertFails(getDoc(doc(context.firestore(), ...deliveryPath)));
            }
        });
    });

    describe('users/{userId}/push_receipts (server-only push idempotency receipts)', () => {
        const receiptPath = ['users', ALICE_UID, 'push_receipts', 'music-delivery:0123456789abcdef0123456789abcdef'] as const;

        it('denies the owner and others any client access (default deny)', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...receiptPath), { consumerId: 'master-milestone-push' });
            });
            for (const context of [verifiedCtx(ALICE_UID), verifiedCtx(BOB_UID), unauthCtx()]) {
                const reference = doc(context.firestore(), ...receiptPath);
                await assertFails(getDoc(reference));
                await assertFails(deleteDoc(reference));
            }
            await assertFails(setDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'push_receipts', 'forged'), { consumerId: 'x' }));
        });
    });

    describe('users/{userId}/agreements and agreementSigningLinks (BOS plan §3.3)', () => {
        const agreementPath = ['users', ALICE_UID, 'agreements', `agr_${'a'.repeat(40)}`] as const;
        const linkPath = ['agreementSigningLinks', 'b'.repeat(64)] as const;
        const seed = () => testEnv.withSecurityRulesDisabled(async (ctx: any) => {
            await setDoc(doc(ctx.firestore(), ...agreementPath), { status: 'signature_requested', ownerUid: ALICE_UID });
            await setDoc(doc(ctx.firestore(), ...linkPath), { ownerUid: ALICE_UID, signerId: 'sgn_x' });
        });

        it('lets the owner read their agreements but never write them', async () => {
            if (requireEmulator()) return;
            await seed();
            const reference = doc(verifiedCtx(ALICE_UID).firestore(), ...agreementPath);
            await assertSucceeds(getDoc(reference));
            await assertFails(updateDoc(reference, { status: 'executed' }));
            await assertFails(setDoc(doc(verifiedCtx(ALICE_UID).firestore(), 'users', ALICE_UID, 'agreements', 'forged'), { status: 'executed' }));
            await assertFails(deleteDoc(reference));
        });
        it('denies other accounts and unauthenticated access to agreements', async () => {
            if (requireEmulator()) return;
            await seed();
            for (const context of [verifiedCtx(BOB_UID), unauthCtx()]) {
                await assertFails(getDoc(doc(context.firestore(), ...agreementPath)));
            }
        });
        it('lets the owner list a release\'s agreements (the release page query) and no one else', async () => {
            if (requireEmulator()) return;
            await seed();
            const releaseQuery = (context: any, uid: string) =>
                query(collection(context.firestore(), 'users', uid, 'agreements'), where('releaseId', '==', 'rel-1'));
            await assertSucceeds(getDocs(releaseQuery(verifiedCtx(ALICE_UID), ALICE_UID)));
            await assertFails(getDocs(releaseQuery(verifiedCtx(BOB_UID), ALICE_UID)));
            await assertFails(getDocs(releaseQuery(unauthCtx(), ALICE_UID)));
        });
        it('never exposes signing links to any client, including the owner', async () => {
            if (requireEmulator()) return;
            await seed();
            for (const context of [verifiedCtx(ALICE_UID), verifiedCtx(BOB_UID), unauthCtx()]) {
                const reference = doc(context.firestore(), ...linkPath);
                await assertFails(getDoc(reference));
                await assertFails(setDoc(reference, { ownerUid: ALICE_UID }));
            }
        });
    });

    describe('users/{userId}/collaborations (BOS plan §6.1 collaborator index)', () => {
        const collaborationPath = ['users', BOB_UID, 'collaborations', `${ALICE_UID}_agr_${'a'.repeat(40)}`] as const;
        const signoffPath = ['foundingArtistEvents', `${BOB_UID}_collaborator_signoff`] as const;
        const seed = () => testEnv.withSecurityRulesDisabled(async (ctx: any) => {
            await setDoc(doc(ctx.firestore(), ...collaborationPath), { schemaVersion: 'collaboration.v1', ownerUid: ALICE_UID, agreementId: `agr_${'a'.repeat(40)}` });
            await setDoc(doc(ctx.firestore(), ...signoffPath), { uid: BOB_UID, type: 'collaborator_signoff', source: 'collaborator_signoff', invitedByUid: ALICE_UID });
        });

        it('lets the collaborator read and list their own index but never write it', async () => {
            if (requireEmulator()) return;
            await seed();
            const bob = verifiedCtx(BOB_UID).firestore();
            await assertSucceeds(getDoc(doc(bob, ...collaborationPath)));
            await assertSucceeds(getDocs(collection(bob, 'users', BOB_UID, 'collaborations')));
            await assertFails(updateDoc(doc(bob, ...collaborationPath), { ownerUid: BOB_UID }));
            await assertFails(setDoc(doc(bob, 'users', BOB_UID, 'collaborations', 'forged'), { ownerUid: ALICE_UID }));
            await assertFails(deleteDoc(doc(bob, ...collaborationPath)));
        });
        it('hides the index from everyone else, including the inviting artist, and the signoff event from every client', async () => {
            if (requireEmulator()) return;
            await seed();
            for (const context of [verifiedCtx(ALICE_UID), unauthCtx()]) {
                await assertFails(getDoc(doc(context.firestore(), ...collaborationPath)));
                await assertFails(getDocs(collection(context.firestore(), 'users', BOB_UID, 'collaborations')));
            }
            for (const context of [verifiedCtx(BOB_UID), verifiedCtx(ALICE_UID), unauthCtx()]) {
                await assertFails(getDoc(doc(context.firestore(), ...signoffPath)));
                await assertFails(setDoc(doc(context.firestore(), ...signoffPath), { uid: BOB_UID }));
            }
        });
    });

    describe('users/{userId}/master_admin/{docId} (P1 server-owned lifecycle)', () => {
        const masterAdminPath = ['users', ALICE_UID, 'master_admin', 'a'.repeat(40)] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...masterAdminPath), {
                    id: 'a'.repeat(40),
                    userId: ALICE_UID,
                    schemaVersion: 'master-admin-state.v1',
                    lifecycle: 'INGESTED',
                });
            });
        });

        it('owner can read but never write — lifecycle is server-owned', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const reference = doc(aliceDb, ...masterAdminPath);
            await assertSucceeds(getDoc(reference));
            await assertFails(setDoc(reference, { lifecycle: 'DISTRIBUTION_READY' }));
            await assertFails(updateDoc(reference, { lifecycle: 'DISTRIBUTION_READY' }));
            await assertFails(deleteDoc(reference));
        });

        it('other users, anonymous, and unauthenticated callers are denied reads and writes', async () => {
            if (requireEmulator()) return;
            const contexts = [verifiedCtx(BOB_UID).firestore(), anonCtx().firestore(), unauthCtx().firestore()];
            for (const db of contexts) {
                const reference = doc(db, ...masterAdminPath);
                await assertFails(getDoc(reference));
                await assertFails(setDoc(reference, { lifecycle: 'INGESTED' }));
            }
        });
    });

    describe('users/{userId}/admin_ledger/{receiptId} (P1 immutable receipts)', () => {
        const ledgerPath = ['users', ALICE_UID, 'admin_ledger', `led_v1_${'c'.repeat(40)}`] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...ledgerPath), {
                    id: `led_v1_${'c'.repeat(40)}`,
                    userId: ALICE_UID,
                    schemaVersion: 'admin-ledger-receipt.v1',
                    masterHash: 'a'.repeat(40),
                });
            });
        });

        it('owner can read but can never create, update, or delete — receipts are immutable', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const reference = doc(aliceDb, ...ledgerPath);
            await assertSucceeds(getDoc(reference));
            await assertFails(setDoc(reference, { forged: true }));
            await assertFails(updateDoc(reference, { forged: true }));
            await assertFails(deleteDoc(reference));
        });

        it('other users and unauthenticated callers are denied', async () => {
            if (requireEmulator()) return;
            for (const db of [verifiedCtx(BOB_UID).firestore(), unauthCtx().firestore()]) {
                await assertFails(getDoc(doc(db, ...ledgerPath)));
                await assertFails(setDoc(doc(db, ...ledgerPath), { forged: true }));
            }
        });
    });

    describe('users/{userId}/budget_plans/{releaseId} (BOS P3 server-saved budget plans)', () => {
        const planPath = ['users', ALICE_UID, 'budget_plans', 'release-1'] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...planPath), { schemaVersion: 'budget-plan.v1', ownerUid: ALICE_UID, releaseId: 'release-1', revision: 1 });
            });
        });

        it('owner can read but cannot create, change, or delete a plan', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, ...planPath)));
            await assertFails(updateDoc(doc(aliceDb, ...planPath), { revision: 2 }));
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'budget_plans', 'release-2'), { schemaVersion: 'budget-plan.v1', revision: 1 }));
            await assertFails(deleteDoc(doc(aliceDb, ...planPath)));
        });

        it('other users and signed-out callers cannot read or write it', async () => {
            if (requireEmulator()) return;
            for (const db of [verifiedCtx(BOB_UID).firestore(), unauthCtx().firestore()]) {
                await assertFails(getDoc(doc(db, ...planPath)));
                await assertFails(setDoc(doc(db, ...planPath), { revision: 9 }));
            }
        });
    });

    describe('users/{userId}/payout_schedules/{releaseId} (BOS P1 server-owned schedules)', () => {
        const schedulePath = ['users', ALICE_UID, 'payout_schedules', 'release-1'] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...schedulePath), {
                    schemaVersion: 'payout-schedule.v1',
                    ownerUid: ALICE_UID,
                    releaseId: 'release-1',
                    cadence: 'monthly',
                    minimumPayoutMicros: 0,
                    payeeUids: [ALICE_UID, BOB_UID],
                });
            });
        });

        it('owner can read but cannot create, change, or delete a schedule', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, ...schedulePath)));
            await assertFails(updateDoc(doc(aliceDb, ...schedulePath), { payeeUids: [ALICE_UID] }));
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'payout_schedules', 'release-2'), { cadence: 'monthly', payeeUids: [ALICE_UID] }));
            await assertFails(deleteDoc(doc(aliceDb, ...schedulePath)));
        });

        it('a payee named on the schedule, other users, and signed-out callers cannot read or write it', async () => {
            if (requireEmulator()) return;
            for (const db of [verifiedCtx(BOB_UID).firestore(), unauthCtx().firestore()]) {
                await assertFails(getDoc(doc(db, ...schedulePath)));
                await assertFails(setDoc(doc(db, ...schedulePath), { payeeUids: [BOB_UID] }));
            }
        });
    });

    describe('users/{userId}/payout_carry/{carryId} (BOS P1 carried balances)', () => {
        const carryPath = ['users', ALICE_UID, 'payout_carry', 'pc_1'] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...carryPath), { bucketId: 'release:r1', payeeUid: BOB_UID, amountMicros: 4_000_000 });
            });
        });

        it('owner can read but never write a carried balance', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, ...carryPath)));
            await assertSucceeds(getDocs(collection(aliceDb, 'users', ALICE_UID, 'payout_carry')));
            await assertFails(updateDoc(doc(aliceDb, ...carryPath), { amountMicros: 0 }));
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'payout_carry', 'pc_2'), { bucketId: 'owner_sole', payeeUid: ALICE_UID, amountMicros: 1 }));
            await assertFails(deleteDoc(doc(aliceDb, ...carryPath)));
        });

        it('the payee and other users cannot read or write it', async () => {
            if (requireEmulator()) return;
            for (const db of [verifiedCtx(BOB_UID).firestore(), unauthCtx().firestore()]) {
                await assertFails(getDoc(doc(db, ...carryPath)));
                await assertFails(setDoc(doc(db, ...carryPath), { amountMicros: 99_000_000 }));
            }
        });
    });

    describe('users/{userId}/payout_stage_requests/{requestId} (BOS P1 staging requests)', () => {
        const requestPath = ['users', ALICE_UID, 'payout_stage_requests', 'psr_1'] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...requestPath), { artistId: ALICE_UID, payoutPeriod: '2026-03', trigger: 'statement', status: 'staged' });
            });
        });

        it('owner can read a request but no client can create, change or delete one', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, ...requestPath)));
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'payout_stage_requests', 'psr_2'), { artistId: ALICE_UID, payoutPeriod: '2026-03', trigger: 'mcp', actorUid: ALICE_UID }));
            await assertFails(updateDoc(doc(aliceDb, ...requestPath), { status: 'queued' }));
            await assertFails(deleteDoc(doc(aliceDb, ...requestPath)));
            for (const db of [verifiedCtx(BOB_UID).firestore(), unauthCtx().firestore()]) {
                await assertFails(getDoc(doc(db, ...requestPath)));
            }
        });
    });

    describe('payoutBatches/{batchId} (BOS P1 staged batches)', () => {
        const batchPath = ['payoutBatches', 'batch-1'] as const;

        beforeEach(async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...batchPath), {
                    artistId: ALICE_UID,
                    initiatorUid: ALICE_UID,
                    status: 'staged_pending_approval',
                    recipients: [{ uid: BOB_UID, role: 'collaborator', amountMicros: 1_000_000 }],
                });
            });
        });

        it('the initiator can read the batch but cannot approve it, change it, or create one', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, ...batchPath)));
            await assertFails(updateDoc(doc(aliceDb, ...batchPath), { status: 'approved' }));
            await assertFails(updateDoc(doc(aliceDb, ...batchPath), { recipients: [] }));
            await assertFails(setDoc(doc(aliceDb, 'payoutBatches', 'batch-2'), { initiatorUid: ALICE_UID, status: 'approved' }));
            await assertFails(deleteDoc(doc(aliceDb, ...batchPath)));
        });

        it('the owner can read and list a batch an admin staged for them, but not approve it', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), 'payoutBatches', 'batch-admin'), { artistId: ALICE_UID, initiatorUid: 'admin-1', status: 'staged_pending_approval' });
            });
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(getDoc(doc(aliceDb, 'payoutBatches', 'batch-admin')));
            await assertSucceeds(getDocs(query(collection(aliceDb, 'payoutBatches'), where('artistId', '==', ALICE_UID))));
            await assertFails(getDocs(collection(aliceDb, 'payoutBatches')));
            await assertFails(updateDoc(doc(aliceDb, 'payoutBatches', 'batch-admin'), { status: 'approved', approvedContentHash: 'x' }));
        });

        it('anyone else cannot read or write the batch', async () => {
            if (requireEmulator()) return;
            for (const db of [verifiedCtx(BOB_UID).firestore(), unauthCtx().firestore()]) {
                await assertFails(getDoc(doc(db, ...batchPath)));
                await assertFails(updateDoc(doc(db, ...batchPath), { status: 'approved' }));
            }
        });
    });

    describe('users/{userId}/administrative_tasks/{taskId} (P1 task queue)', () => {
        const TASK_ID = `IDENTIFIER_ISRC_WITHOUT_ISWC_${'a'.repeat(24)}`;
        const taskPath = ['users', ALICE_UID, 'administrative_tasks', TASK_ID] as const;

        const validTask = () => ({
            id: TASK_ID,
            userId: ALICE_UID,
            schemaVersion: 'administrative-task.v1',
            type: 'IDENTIFIER_ISRC_WITHOUT_ISWC',
            severity: 'warning',
            status: 'open',
            entityType: 'master',
            entityRefs: { masterHash: 'b'.repeat(40) },
            findings: [{ field: 'iswc', expected: 'present when ISRC present', observed: 'missing', source: 'identifier-cross-validation.v1' }],
            proposedAction: null,
            jevRef: null,
            dedupeKey: TASK_ID,
            createdAt: Timestamp.now(),
            updatedAt: Timestamp.now(),
            resolvedAt: null,
        });

        const stagedAction = () => ({
            kind: 'staged_registration_payload',
            payload: { registry: 'CWR', workTitle: 'Song' },
            requiresApproval: true,
            builderRef: 'draftCwrRegistration@v1',
        });

        it('owner can create a schema-valid task', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(setDoc(doc(aliceDb, ...taskPath), validTask()));
        });

        it('owner can stage a proposed action only while it keeps requiresApproval == true', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const withAction = { ...validTask(), status: 'action_ready', proposedAction: stagedAction() };
            await assertSucceeds(setDoc(doc(aliceDb, ...taskPath), withAction));

            const autoExecutable = {
                ...withAction,
                proposedAction: { ...stagedAction(), requiresApproval: false },
            };
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'administrative_tasks', 'autoexec' + 'a'.repeat(24)), autoExecutable));
        });

        it('rejects schema-invalid tasks from the owner: unknown status, extra fields, wrong version', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertFails(setDoc(doc(aliceDb, ...taskPath), { ...validTask(), status: 'auto_executed' }));
            await assertFails(setDoc(doc(aliceDb, ...taskPath), { ...validTask(), autoExecute: true }));
            await assertFails(setDoc(doc(aliceDb, ...taskPath), { ...validTask(), schemaVersion: 'administrative-task.v2' }));
            await assertFails(setDoc(doc(aliceDb, ...taskPath), { ...validTask(), severity: 'meh' }));
        });

        it('owner can update a task and delete it (dismiss/archive lifecycle)', async () => {
            if (requireEmulator()) return;
            await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                await setDoc(doc(ctx.firestore(), ...taskPath), validTask());
            });
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            await assertSucceeds(updateDoc(doc(aliceDb, ...taskPath), {
                status: 'executed',
                resolvedAt: Timestamp.now(),
                updatedAt: Timestamp.now(),
            }));
            await assertSucceeds(deleteDoc(doc(aliceDb, ...taskPath)));
        });

        it('cross-user and unauthenticated access is denied', async () => {
            if (requireEmulator()) return;
            for (const db of [verifiedCtx(BOB_UID).firestore(), anonCtx().firestore(), unauthCtx().firestore()]) {
                await assertFails(getDoc(doc(db, ...taskPath)));
                await assertFails(setDoc(doc(db, ...taskPath), validTask()));
            }
        });
    });

    // ──────────────────────────────────────────────────────────────────────
    // 29. SECURITY AUDIT REGRESSION TESTS (Provenance Bugfixes)
    // ──────────────────────────────────────────────────────────────────────

    describe('audit bugfixes: audio_assets, isOrgOwner, tax_collaborators', () => {
        it('users/{userId}/audio_assets/{assetId}: owner can read and delete, non-owner denied', async () => {
            if (requireEmulator()) return;
            const assetData = {
                type: 'music',
                duration: 120,
                prompt: 'Lo-fi chill beats',
                mimeType: 'audio/mpeg',
                storageUrl: 'https://storage.googleapis.com/example/audio.mp3',
                timestamp: Date.now(),
                userId: ALICE_UID,
            };
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const bobDb = verifiedCtx(BOB_UID).firestore();

            // Create as owner
            await assertSucceeds(setDoc(doc(aliceDb, 'users', ALICE_UID, 'audio_assets', 'asset-1'), assetData));
            // Read as owner (verifies request.resource bugfix)
            await assertSucceeds(getDoc(doc(aliceDb, 'users', ALICE_UID, 'audio_assets', 'asset-1')));
            // Read by non-owner denied
            await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'audio_assets', 'asset-1')));
            // Delete by non-owner denied
            await assertFails(deleteDoc(doc(bobDb, 'users', ALICE_UID, 'audio_assets', 'asset-1')));
            // Delete by owner succeeds
            await assertSucceeds(deleteDoc(doc(aliceDb, 'users', ALICE_UID, 'audio_assets', 'asset-1')));
        });

        it('isOrgOwner: safely fails closed on nonexistent organization document without CEL runtime error', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            // Organization nonexistent-org does NOT exist in Firestore.
            // Attempting delete on a project under nonexistent org evaluates isOrgOwner('nonexistent-org').
            // With exists() guard, it fails closed cleanly rather than crashing CEL evaluation.
            await assertFails(deleteDoc(doc(aliceDb, 'organizations', 'nonexistent-org', 'projects', 'proj-1')));
        });

        it('users/{userId}/tax_collaborators/{collabId}: enforces strict schema whitelist and allows sizeBytes', async () => {
            if (requireEmulator()) return;
            const aliceDb = verifiedCtx(ALICE_UID).firestore();
            const validCollab = {
                id: 'collab-1',
                name: 'Jane Doe',
                email: 'jane@example.com',
                country: 'US',
                formType: 'W-9',
                status: 'needed',
                sizeBytes: 1048576,
            };

            // Valid fields with sizeBytes succeeds
            await assertSucceeds(setDoc(doc(aliceDb, 'users', ALICE_UID, 'tax_collaborators', 'collab-1'), validCollab));

            // Malicious/unknown field rejected because duplicate unconstrained rule was removed
            const invalidCollab = {
                ...validCollab,
                unauthorizedInjectedField: 'malicious-payload',
            };
            await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'tax_collaborators', 'collab-2'), invalidCollab));
        });

        // ──────────────────────────────────────────────────────────────────
        // prospect_assessments/{assessmentId} (Artist Passport Funnel)
        // ──────────────────────────────────────────────────────────────────
        describe('prospect_assessments/{assessmentId}', () => {
            const validAssessment = {
                id: 'assessment-uuid-1',
                createdAt: Timestamp.now(),
                clientSessionId: 'session-xyz-123',
                careerStage: 'Just starting out',
                genre: 'Hip-Hop / Rap',
                proAffiliation: 'ASCAP',
                mlcRegistered: 'Yes',
                distributor: 'DistroKid',
                releaseStatus: 'Writing songs',
                goals: ['Improve royalty registration', 'Grow audience'],
            };

            it('permits a missing-record preflight and preserves PII protection after contact update', async () => {
                const ref = doc(unauthCtx().firestore(), 'prospect_assessments', 'missing-assessment-preflight');
                expect((await assertSucceeds(getDoc(ref))).exists()).toBe(false);
                await assertSucceeds(setDoc(ref, { ...validAssessment, id: ref.id }));
                await assertSucceeds(updateDoc(ref, {
                    email: 'policy-check@example.com', assessmentConsent: true,
                    marketingConsent: false, updatedAt: Timestamp.now(),
                }));
                await assertFails(getDoc(ref));
            });

            it('create: allows unauthenticated visitor to create valid assessment', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                await assertSucceeds(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-1'), validAssessment));
            });

            // Structural rule-policy checks only; these do not prove a genuine customer journey.
            it('campaign attribution: accepts bounded fields and rejects malformed maps', async () => {
                if (requireEmulator()) return;
                const db = unauthCtx().firestore();
                await assertSucceeds(setDoc(doc(db, 'prospect_assessments', 'campaign-valid'), {
                    ...validAssessment, campaign: { entry: 'local-band', utm_source: 'instagram' },
                }));
                for (const [index, campaign] of [
                    { entry: 'unknown' }, { utm_source: 'x'.repeat(129) },
                    { utm_source: 42 }, { email: 'private@example.com' },
                ].entries()) {
                    await assertFails(setDoc(doc(db, 'prospect_assessments', `campaign-invalid-${index}`), { ...validAssessment, campaign }));
                }
                await assertFails(updateDoc(doc(db, 'prospect_assessments', 'campaign-valid'), {
                    campaign: { entry: 'first-song' },
                }));
            });

            it('report delivery metadata: cannot be forged but permits subsequent contact updates', async () => {
                if (requireEmulator()) return;
                const db = unauthCtx().firestore();
                await assertFails(setDoc(doc(db, 'prospect_assessments', 'report-forged'), {
                    ...validAssessment, reportEmailSentAt: Timestamp.now(),
                }));
                await testEnv!.withSecurityRulesDisabled(async ctx => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'report-delivered'), {
                        ...validAssessment, reportEmailSentAt: Timestamp.now(), reportEmailMessageId: 'server-receipt',
                    });
                });
                await assertSucceeds(updateDoc(doc(db, 'prospect_assessments', 'report-delivered'), {
                    marketingConsent: false, updatedAt: Timestamp.now(),
                }));
                await assertFails(updateDoc(doc(db, 'prospect_assessments', 'report-delivered'), {
                    reportEmailMessageId: 'forged',
                }));
            });

            it('create: allows authenticated user to create valid assessment', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                await assertSucceeds(setDoc(doc(aliceDb, 'prospect_assessments', 'doc-2'), validAssessment));
            });

            it('create: rejects creation with pre-claimed claimedByUid', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                await assertFails(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-3'), {
                    ...validAssessment,
                    claimedByUid: ALICE_UID,
                }));
            });

            it('create: rejects creation missing required fields', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const { careerStage: _, ...missingStage } = validAssessment;
                await assertFails(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-4'), missingStage));
            });

            it('create: rejects goals list with more than 2 items', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                await assertFails(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-5'), {
                    ...validAssessment,
                    goals: ['Goal 1', 'Goal 2', 'Goal 3'],
                }));
            });

            it('create: rejects unexpected unauthorized fields', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                await assertFails(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-6'), {
                    ...validAssessment,
                    adminBypass: true,
                }));
            });

            it('create: allows optional customGenre (<= 80 chars, empty allowed)', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                await assertSucceeds(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-cg-1'), {
                    ...validAssessment,
                    customGenre: 'x'.repeat(80),
                }));
                await assertSucceeds(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-cg-2'), {
                    ...validAssessment,
                    customGenre: '',
                }));
            });

            it('create: rejects customGenre over 80 chars or non-string', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                await assertFails(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-cg-3'), {
                    ...validAssessment,
                    customGenre: 'x'.repeat(81),
                }));
                await assertFails(setDoc(doc(unauthDb, 'prospect_assessments', 'doc-cg-4'), {
                    ...validAssessment,
                    customGenre: 123,
                }));
            });

            it('list: hard-blocked for both unauthenticated and authenticated callers', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const aliceDb = verifiedCtx(ALICE_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-list-1'), validAssessment);
                });

                await assertFails(getDocs(collection(unauthDb, 'prospect_assessments')));
                await assertFails(getDocs(collection(aliceDb, 'prospect_assessments')));
            });

            it('get: allows unauthenticated read on unclaimed assessment by exact id', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-get-1'), validAssessment);
                });

                await assertSucceeds(getDoc(doc(unauthDb, 'prospect_assessments', 'doc-get-1')));
            });

            it('get: allows authenticated owner to read claimed assessment, denies cross-user and unauth', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-claimed-1'), {
                        ...validAssessment,
                        claimedByUid: ALICE_UID,
                        claimedAt: Timestamp.now(),
                    });
                });

                // Alice (owner) succeeds
                await assertSucceeds(getDoc(doc(aliceDb, 'prospect_assessments', 'doc-claimed-1')));
                // Bob (different user) fails
                await assertFails(getDoc(doc(bobDb, 'prospect_assessments', 'doc-claimed-1')));
                // Unauthenticated visitor fails
                await assertFails(getDoc(doc(unauthDb, 'prospect_assessments', 'doc-claimed-1')));
            });

            it('update Case A: allows unauthenticated contact info updates on unclaimed document', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-update-1'), validAssessment);
                });

                await assertSucceeds(updateDoc(doc(unauthDb, 'prospect_assessments', 'doc-update-1'), {
                    artistName: 'Luna Eclipse',
                    email: 'luna@example.com',
                    marketingConsent: true,
                    assessmentConsent: true,
                    updatedAt: Timestamp.now(),
                }));
            });

            it('update Case A: rejects modifying assessment answers or core fields', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-update-2'), validAssessment);
                });

                // Cannot change careerStage or goals
                await assertFails(updateDoc(doc(unauthDb, 'prospect_assessments', 'doc-update-2'), {
                    careerStage: 'Industry veteran',
                }));
            });

            it('update Case A: rejects changing email once an email is already recorded on unclaimed assessment', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-update-email-locked'), {
                        ...validAssessment,
                        email: 'alice@example.com',
                    });
                });

                // Bob / unauthenticated visitor cannot overwrite Alice's email
                await assertFails(updateDoc(doc(unauthDb, 'prospect_assessments', 'doc-update-email-locked'), {
                    email: 'bob@example.com',
                    updatedAt: Timestamp.now(),
                }));

                await assertFails(updateDoc(doc(bobDb, 'prospect_assessments', 'doc-update-email-locked'), {
                    email: 'bob@example.com',
                    updatedAt: Timestamp.now(),
                }));

                // Retaining the same email while updating contact info succeeds
                await assertSucceeds(updateDoc(doc(unauthDb, 'prospect_assessments', 'doc-update-email-locked'), {
                    artistName: 'Alice Updated',
                    email: 'alice@example.com',
                    updatedAt: Timestamp.now(),
                }));
            });

            it('update Case B: allows newly authenticated user to claim unclaimed assessment with their own uid', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-claim-1'), validAssessment);
                });

                await assertSucceeds(updateDoc(doc(aliceDb, 'prospect_assessments', 'doc-claim-1'), {
                    claimedByUid: ALICE_UID,
                    claimedAt: Timestamp.now(),
                    updatedAt: Timestamp.now(),
                }));
            });

            it('update Case B: allows authenticated user to claim unclaimed assessment when their auth email matches assessment email', async () => {
                if (requireEmulator()) return;
                const aliceCtx = testEnv.authenticatedContext(ALICE_UID, { email: 'alice@example.com' });
                const aliceDb = aliceCtx.firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-claim-email-match'), {
                        ...validAssessment,
                        email: 'alice@example.com',
                    });
                });

                await assertSucceeds(updateDoc(doc(aliceDb, 'prospect_assessments', 'doc-claim-email-match'), {
                    claimedByUid: ALICE_UID,
                    claimedAt: Timestamp.now(),
                    updatedAt: Timestamp.now(),
                }));
            });

            it('update Case B: rejects authenticated user claiming assessment when their auth email does not match assessment email', async () => {
                if (requireEmulator()) return;
                const eveCtx = testEnv.authenticatedContext('eve-uid-999', { email: 'eve@example.com' });
                const eveDb = eveCtx.firestore();
                const bobCtx = testEnv.authenticatedContext(BOB_UID, { email: 'bob@example.com' });
                const bobDb = bobCtx.firestore();
                const noEmailDb = verifiedCtx(BOB_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-claim-email-mismatch'), {
                        ...validAssessment,
                        email: 'alice@example.com',
                    });
                });

                // Eve cannot claim Alice's assessment
                await assertFails(updateDoc(doc(eveDb, 'prospect_assessments', 'doc-claim-email-mismatch'), {
                    claimedByUid: 'eve-uid-999',
                    claimedAt: Timestamp.now(),
                    updatedAt: Timestamp.now(),
                }));

                // Bob cannot claim Alice's assessment
                await assertFails(updateDoc(doc(bobDb, 'prospect_assessments', 'doc-claim-email-mismatch'), {
                    claimedByUid: BOB_UID,
                    claimedAt: Timestamp.now(),
                    updatedAt: Timestamp.now(),
                }));

                // Authenticated user with missing email in token cannot claim assessment with email
                await assertFails(updateDoc(doc(noEmailDb, 'prospect_assessments', 'doc-claim-email-mismatch'), {
                    claimedByUid: BOB_UID,
                    claimedAt: Timestamp.now(),
                    updatedAt: Timestamp.now(),
                }));
            });

            it('update Case B: rejects claiming with mismatched user id', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-claim-2'), validAssessment);
                });

                // Alice cannot claim as Bob
                await assertFails(updateDoc(doc(aliceDb, 'prospect_assessments', 'doc-claim-2'), {
                    claimedByUid: BOB_UID,
                }));
            });

            it('update Case B: unauthenticated caller cannot claim document', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-claim-3'), validAssessment);
                });

                await assertFails(updateDoc(doc(unauthDb, 'prospect_assessments', 'doc-claim-3'), {
                    claimedByUid: ALICE_UID,
                }));
            });

            it('update: rejects updates once document has already been claimed', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-already-claimed'), {
                        ...validAssessment,
                        claimedByUid: ALICE_UID,
                        claimedAt: Timestamp.now(),
                    });
                });

                // Bob cannot re-claim
                await assertFails(updateDoc(doc(bobDb, 'prospect_assessments', 'doc-already-claimed'), {
                    claimedByUid: BOB_UID,
                }));

                // Alice cannot modify frozen staged assessment
                await assertFails(updateDoc(doc(aliceDb, 'prospect_assessments', 'doc-already-claimed'), {
                    artistName: 'Changed Name',
                }));
            });

            it('delete: hard-blocked for both unauthenticated visitors and authenticated owners', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const aliceDb = verifiedCtx(ALICE_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-del-1'), validAssessment);
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'doc-del-2'), {
                        ...validAssessment,
                        claimedByUid: ALICE_UID,
                    });
                });

                await assertFails(deleteDoc(doc(unauthDb, 'prospect_assessments', 'doc-del-1')));
                await assertFails(deleteDoc(doc(aliceDb, 'prospect_assessments', 'doc-del-2')));
            });
        });

        // ──────────────────────────────────────────────────────────────────
        // ISSUE-1554: 11 Client-Accessed Collections
        // ──────────────────────────────────────────────────────────────────
        describe('ISSUE-1554: Client-accessed collections', () => {
            it('users/{userId}/directives: owner can read/write, cross-user and unauth denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const aliceDoc = doc(aliceDb, 'users', ALICE_UID, 'directives', 'dir-1');

                await assertSucceeds(setDoc(aliceDoc, { title: 'Focus on Mixing', active: true }));
                await assertSucceeds(getDoc(aliceDoc));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'directives', 'dir-1')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'directives', 'dir-2'), { title: 'Tamper' }));
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'directives', 'dir-1')));
            });

            it('users/{userId}/agentLoopExecutions: owner can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'agentLoopExecutions', 'exec-1');

                await assertSucceeds(setDoc(docRef, { id: 'exec-1', checkpointRevision: 1, status: 'EXECUTING', loopId: 'loop-1' }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'agentLoopExecutions', 'exec-1')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'agentLoopExecutions', 'exec-2'), { id: 'exec-2', checkpointRevision: 1, status: 'FAIL' }));
            });

            it('users/{userId}/agentAuditTrails: owner can read/create, update/delete denied, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'agentAuditTrails', 'trail-1');

                await assertSucceeds(setDoc(docRef, { action: 'handshake', timestamp: Timestamp.now() }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(updateDoc(docRef, { action: 'tampered' }));
                await assertFails(deleteDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'agentAuditTrails', 'trail-1')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'agentAuditTrails', 'trail-2'), { action: 'tampered' }));
            });

            it('users/{userId}/roster: owner can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'roster', 'roster-1');

                await assertSucceeds(setDoc(docRef, { artistName: 'New Artist', role: 'producer' }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'roster', 'roster-1')));
            });

            it('users/{userId}/id3_operations: owner can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'id3_operations', 'op-1');

                await assertSucceeds(setDoc(docRef, { file: 'track.mp3', tags: { title: 'Song' } }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'id3_operations', 'op-1')));
            });

            it('users/{userId}/mechanical_license_checks: owner can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'mechanical_license_checks', 'check-1');

                await assertSucceeds(setDoc(docRef, { songTitle: 'Cover Song', verified: true }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'mechanical_license_checks', 'check-1')));
            });

            it('users/{userId}/mechanical_licenses: owner can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'mechanical_licenses', 'lic-1');

                await assertSucceeds(setDoc(docRef, { releaseId: 'rel-1', trackTitle: 'Cover Song' }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'mechanical_licenses', 'lic-1')));
            });

            it('users/{userId}/campaign_metrics: owner can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'campaign_metrics', 'metric-1');

                await assertSucceeds(setDoc(docRef, { clicks: 120, conversions: 5 }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'campaign_metrics', 'metric-1')));
            });

            it('users/{userId}/auditLogs: owner can read/create (append-only), update/delete denied, cross-user denied (ISSUE-1573)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'auditLogs', 'log-1');

                // Owner can create
                await assertSucceeds(setDoc(docRef, { action: 'LOGIN', timestamp: Timestamp.now() }));
                // Owner can read
                await assertSucceeds(getDoc(docRef));
                // Owner cannot update (append-only)
                await assertFails(updateDoc(docRef, { action: 'MODIFIED' }));
                // Owner cannot delete (append-only)
                await assertFails(deleteDoc(docRef));

                // Cross-user cannot read or create
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'auditLogs', 'log-1')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'auditLogs', 'log-2'), { action: 'HACK' }));

                // Unauth cannot read or create
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'auditLogs', 'log-1')));
                await assertFails(setDoc(doc(unauthDb, 'users', ALICE_UID, 'auditLogs', 'log-3'), { action: 'ANON' }));
            });

            it('users/{userId}/api_inventory: owner can read, client writes denied, cross-user denied (ISSUE-1573)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'api_inventory', 'api-key-1');

                // Seed document via admin/rules-disabled context
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'api_inventory', 'api-key-1'), {
                        keyId: 'api-key-1',
                        status: 'active',
                    });
                });

                // Owner can read
                await assertSucceeds(getDoc(docRef));
                // Owner cannot write (allow write: if false)
                await assertFails(setDoc(docRef, { keyId: 'api-key-1', status: 'revoked' }));
                await assertFails(updateDoc(docRef, { status: 'revoked' }));
                await assertFails(deleteDoc(docRef));

                // Cross-user cannot read
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'api_inventory', 'api-key-1')));

                // Unauth cannot read
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'api_inventory', 'api-key-1')));
            });

            it('feature_requests: owner and admin can read; cross-user denied; immutable after create', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const adminDb = testEnv.authenticatedContext('admin-user', { admin: true }).firestore();
                const unauthDb = unauthCtx().firestore();
                const reqDoc = doc(aliceDb, 'feature_requests', 'req-1');

                // Alice creates with userId == ALICE_UID
                await assertSucceeds(setDoc(reqDoc, { userId: ALICE_UID, feature: 'Dark mode' }));
                // Alice can read own feature request
                await assertSucceeds(getDoc(reqDoc));
                // Admin can read feature request
                await assertSucceeds(getDoc(doc(adminDb, 'feature_requests', 'req-1')));
                // Bob (cross-user non-admin) cannot read feature request
                await assertFails(getDoc(doc(bobDb, 'feature_requests', 'req-1')));
                // Alice cannot spoof Bob's userId
                await assertFails(setDoc(doc(aliceDb, 'feature_requests', 'req-2'), { userId: BOB_UID, feature: 'Spoofed' }));
                // Anonymous user cannot create
                const anonDb = testEnv.authenticatedContext(ANON_UID, ANON_TOKEN).firestore();
                await assertFails(setDoc(doc(anonDb, 'feature_requests', 'req-anon'), { userId: ANON_UID, feature: 'Anon' }));
                // Client updates and deletes denied
                await assertFails(updateDoc(reqDoc, { feature: 'Light mode' }));
                await assertFails(deleteDoc(reqDoc));
                // Unauthenticated denied
                await assertFails(getDoc(doc(unauthDb, 'feature_requests', 'req-1')));
                await assertFails(setDoc(doc(unauthDb, 'feature_requests', 'req-3'), { userId: 'anon', feature: 'Fail' }));
            });

            it('merch_config/{userId}: owner can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const docRef = doc(aliceDb, 'merch_config', ALICE_UID);

                await assertSucceeds(setDoc(docRef, { currency: 'USD', markupPercent: 20 }));
                await assertSucceeds(getDoc(docRef));
                await assertFails(getDoc(doc(bobDb, 'merch_config', ALICE_UID)));
                await assertFails(setDoc(doc(bobDb, 'merch_config', ALICE_UID), { currency: 'EUR' }));
            });

            it('api_inventory/{apiKey}: authenticated can read, unauth denied, non-admin write denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const adminDb = testEnv.authenticatedContext('admin-user', { admin: true }).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'api_inventory', 'key-alice'), {
                        userId: ALICE_UID,
                        status: 'active',
                    });
                });

                // Authenticated users read key
                await assertSucceeds(getDoc(doc(aliceDb, 'api_inventory', 'key-alice')));
                await assertSucceeds(getDoc(doc(bobDb, 'api_inventory', 'key-alice')));
                await assertSucceeds(getDoc(doc(adminDb, 'api_inventory', 'key-alice')));
                // Unauthenticated read denied
                await assertFails(getDoc(doc(unauthDb, 'api_inventory', 'key-alice')));
                // Non-admin client writes denied
                await assertFails(setDoc(doc(aliceDb, 'api_inventory', 'key-new'), { userId: ALICE_UID }));
            });

            it('campaign_metrics/{metricId}: owner/admin can read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const adminDb = testEnv.authenticatedContext('admin-user', { admin: true }).firestore();
                const metricRef = doc(aliceDb, 'campaign_metrics', 'metric-top-1');

                await assertSucceeds(setDoc(metricRef, { userId: ALICE_UID, views: 500 }));
                await assertSucceeds(getDoc(metricRef));
                await assertSucceeds(getDoc(doc(adminDb, 'campaign_metrics', 'metric-top-1')));
                await assertFails(getDoc(doc(bobDb, 'campaign_metrics', 'metric-top-1')));
                await assertFails(updateDoc(doc(bobDb, 'campaign_metrics', 'metric-top-1'), { views: 999 }));
            });

            it('releases/{releaseId}: owner can create with matching userId, read/write, cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const relRef = doc(aliceDb, 'releases', 'rel-1');

                await assertSucceeds(setDoc(relRef, { userId: ALICE_UID, title: 'Debut Album' }));
                await assertSucceeds(getDoc(relRef));
                await assertSucceeds(updateDoc(relRef, { title: 'Debut Album Deluxe' }));
                await assertFails(getDoc(doc(bobDb, 'releases', 'rel-1')));
                await assertFails(updateDoc(doc(bobDb, 'releases', 'rel-1'), { title: 'Hacked' }));
                await assertFails(setDoc(doc(aliceDb, 'releases', 'rel-2'), { userId: BOB_UID, title: 'Spoofed' }));
                await assertFails(getDoc(doc(unauthDb, 'releases', 'rel-1')));
            });

            it('releases/{releaseId}: delivery state is server-only (ISSUE-1774)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const relRef = doc(aliceDb, 'releases', 'rel-delivery-1');

                // An owner cannot create a release that already claims a delivery state.
                await assertFails(setDoc(relRef, { userId: ALICE_UID, title: 'Single', deliveryStatus: 'live' }));
                await assertFails(setDoc(relRef, { userId: ALICE_UID, title: 'Single', lastDSPAck: { ackCode: 'OK' } }));
                await assertSucceeds(setDoc(relRef, { userId: ALICE_UID, title: 'Single' }));

                // The server records delivery; rules do not apply to the Admin SDK.
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await updateDoc(doc(ctx.firestore(), 'releases', 'rel-delivery-1'), {
                        deliveryStatus: 'processing',
                        lastStatusCheck: 1,
                    });
                });

                // The owner can still edit the release...
                await assertSucceeds(updateDoc(relRef, { title: 'Single (Remaster)' }));
                // ...but cannot mark it delivered or live, rewrite the acknowledgement, or clear the history.
                await assertFails(updateDoc(relRef, { deliveryStatus: 'live' }));
                await assertFails(updateDoc(relRef, { deliveredAt: 123 }));
                await assertFails(updateDoc(relRef, { lastStatusCheck: 2 }));
                await assertFails(updateDoc(relRef, { statusHistory: [] }));
                await assertFails(updateDoc(relRef, { lastDSPAck: { ackCode: 'OK' } }));
                await assertFails(updateDoc(relRef, { title: 'Sneaky', deliveryStatus: 'live' }));

                const after = await getDoc(relRef);
                expect(after.data()?.deliveryStatus).toBe('processing');
            });
        });

        // ──────────────────────────────────────────────────────────────────
        // ISSUE-1559: Fix 4 Critical Vulnerabilities
        // ──────────────────────────────────────────────────────────────────
        describe('ISSUE-1559: Authorization bypass fixes', () => {
            const FOUNDER_DEMO_UID = 'founder-demo-uid';

            it('founder-demo-uid project subcollections: denies unauthenticated and non-collaborator access', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'projects', 'proj-founder'), {
                        userId: FOUNDER_DEMO_UID,
                        name: 'Founder Project',
                    });
                    await setDoc(doc(ctx.firestore(), 'projects', 'proj-founder', 'canvases', 'canvas-1'), {
                        name: 'Main Canvas',
                    });
                    await setDoc(doc(ctx.firestore(), 'projects', 'proj-founder', 'livingPlans', 'plan-1'), {
                        content: 'Strategy Plan',
                    });
                    await setDoc(doc(ctx.firestore(), 'projects', 'proj-founder', 'releaseHarnessRuns', 'run-1'), {
                        status: 'done',
                    });
                });

                // Unauthenticated user is DENIED access to founder-demo-uid project subcollections
                await assertFails(getDoc(doc(unauthDb, 'projects', 'proj-founder', 'canvases', 'canvas-1')));
                await assertFails(getDoc(doc(unauthDb, 'projects', 'proj-founder', 'livingPlans', 'plan-1')));
                await assertFails(getDoc(doc(unauthDb, 'projects', 'proj-founder', 'releaseHarnessRuns', 'run-1')));
                await assertFails(setDoc(doc(unauthDb, 'projects', 'proj-founder', 'canvases', 'canvas-2'), { name: 'Injected' }));

                // Bob (non-collaborator) is also DENIED access
                await assertFails(getDoc(doc(bobDb, 'projects', 'proj-founder', 'canvases', 'canvas-1')));
                await assertFails(getDoc(doc(bobDb, 'projects', 'proj-founder', 'livingPlans', 'plan-1')));
                await assertFails(getDoc(doc(bobDb, 'projects', 'proj-founder', 'releaseHarnessRuns', 'run-1')));
                await assertFails(setDoc(doc(bobDb, 'projects', 'proj-founder', 'canvases', 'canvas-2'), { name: 'Injected' }));
            });

            it('founder-demo-uid project subcollections: allows authenticated collaborator/owner', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'projects', 'proj-alice'), {
                        userId: ALICE_UID,
                        name: 'Alice Project',
                    });
                });

                // Alice can read/write subcollections on her project
                const canvasRef = doc(aliceDb, 'projects', 'proj-alice', 'canvases', 'canvas-alice');
                await assertSucceeds(setDoc(canvasRef, { name: 'Alice Canvas' }));
                await assertSucceeds(getDoc(canvasRef));

                const planRef = doc(aliceDb, 'projects', 'proj-alice', 'livingPlans', 'plan-alice');
                await assertSucceeds(setDoc(planRef, { goal: 'Launch' }));
                await assertSucceeds(getDoc(planRef));
            });

            it('organizations create: rejects arbitrary members array injection', async () => {
                if (requireEmulator()) return;
                const aliceCtx = testEnv.authenticatedContext(ALICE_UID, { email: 'alice@example.com' });
                const aliceDb = aliceCtx.firestore();

                // Alice creating org with ONLY herself in members SUCCEEDS
                await assertSucceeds(setDoc(doc(aliceDb, 'organizations', 'legit-org'), {
                    name: 'Legit Org',
                    ownerId: ALICE_UID,
                    members: [ALICE_UID],
                    createdAt: Timestamp.now(),
                }));

                // Alice attempting to inject Bob into members on creation FAILS
                await assertFails(setDoc(doc(aliceDb, 'organizations', 'injected-org'), {
                    name: 'Injected Org',
                    ownerId: ALICE_UID,
                    members: [ALICE_UID, BOB_UID],
                    createdAt: Timestamp.now(),
                }));
            });

            it('organization_invites: prevents role escalation by regular members', async () => {
                if (requireEmulator()) return;
                const aliceCtx = testEnv.authenticatedContext(ALICE_UID, { email: 'alice@example.com' });
                const bobCtx = testEnv.authenticatedContext(BOB_UID, { email: 'bob@example.com' });
                const aliceDb = aliceCtx.firestore();
                const bobDb = bobCtx.firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    // Alice is owner, Bob is member
                    await setDoc(doc(ctx.firestore(), 'organizations', 'shared-org'), {
                        name: 'Shared Org',
                        ownerId: ALICE_UID,
                        members: [ALICE_UID, BOB_UID],
                        createdAt: Timestamp.now(),
                    });
                    await setDoc(doc(ctx.firestore(), 'organization_invites', 'invite-member'), {
                        orgId: 'shared-org',
                        email: 'guest@example.com',
                        role: 'member',
                        status: 'pending',
                    });
                });

                // Bob (member, non-owner) cannot escalate role to admin
                await assertFails(updateDoc(doc(bobDb, 'organization_invites', 'invite-member'), {
                    role: 'admin',
                }));

                // Bob cannot change the invite email or inviteeUid
                await assertFails(updateDoc(doc(bobDb, 'organization_invites', 'invite-member'), {
                    email: 'attacker@example.com',
                }));

                // Bob cannot create an invite with elevated role 'admin'
                await assertFails(setDoc(doc(bobDb, 'organization_invites', 'invite-escalated'), {
                    orgId: 'shared-org',
                    email: 'newbie@example.com',
                    role: 'admin',
                    status: 'pending',
                }));

                // Bob CAN create an invite with role 'member'
                await assertSucceeds(setDoc(doc(bobDb, 'organization_invites', 'invite-regular'), {
                    orgId: 'shared-org',
                    email: 'regular@example.com',
                    role: 'member',
                    status: 'pending',
                }));

                // Alice (owner) CAN create an invite with role 'admin'
                await assertSucceeds(setDoc(doc(aliceDb, 'organization_invites', 'invite-admin'), {
                    orgId: 'shared-org',
                    email: 'manager@example.com',
                    role: 'admin',
                    status: 'pending',
                }));
            });

            it('prospect_assessments: unauthenticated caller cannot read PII on unclaimed assessment', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const aliceCtx = testEnv.authenticatedContext(ALICE_UID, { email: 'alice@example.com' });
                const aliceDb = aliceCtx.firestore();
                const bobCtx = testEnv.authenticatedContext(BOB_UID, { email: 'bob@example.com' });
                const bobDb = bobCtx.firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'prospect_assessments', 'pii-assessment'), {
                        id: 'pii-assessment',
                        createdAt: Timestamp.now(),
                        clientSessionId: 'session-pii-123',
                        careerStage: 'Just starting out',
                        genre: 'Pop',
                        proAffiliation: 'BMI',
                        mlcRegistered: 'Yes',
                        distributor: 'TuneCore',
                        releaseStatus: 'Writing songs',
                        goals: ['Grow audience'],
                        artistName: 'Secret Artist',
                        email: 'alice@example.com',
                    });
                });

                // Unauthenticated visitor is DENIED reading assessment with PII
                await assertFails(getDoc(doc(unauthDb, 'prospect_assessments', 'pii-assessment')));

                // Alice (whose token email matches assessment email) CAN read it
                await assertSucceeds(getDoc(doc(aliceDb, 'prospect_assessments', 'pii-assessment')));

                // Bob (mismatched email) is DENIED reading Alice's assessment PII
                await assertFails(getDoc(doc(bobDb, 'prospect_assessments', 'pii-assessment')));
            });
        });

        // ──────────────────────────────────────────────────────────────────
        // ISSUE-1574: Rights registration filing receipts
        // ──────────────────────────────────────────────────────────────────
        describe('ISSUE-1574: users/{userId}/rights_filings/{filingId}', () => {
            it('authenticated owner can read, create, and update; delete is denied even for owner', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'rights_filings', 'filing-1');

                // Authenticated owner can create
                await assertSucceeds(setDoc(docRef, {
                    workTitle: 'Song Alpha',
                    filingType: 'copyright',
                    status: 'submitted',
                    submittedAt: Timestamp.now(),
                }));

                // Authenticated owner can read
                await assertSucceeds(getDoc(docRef));

                // Authenticated owner can update
                await assertSucceeds(updateDoc(docRef, {
                    status: 'accepted',
                    confirmationNumber: 'CR-123456',
                }));

                // Deletion is denied even for the owner
                await assertFails(deleteDoc(docRef));
            });

            it('non-owner is denied read and write (create, update, delete)', async () => {
                if (requireEmulator()) return;
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const aliceFilingRef = doc(bobDb, 'users', ALICE_UID, 'rights_filings', 'filing-bob-target');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'rights_filings', 'filing-bob-target'), {
                        workTitle: 'Alice Secret Work',
                        status: 'pending',
                    });
                });

                // Non-owner cannot read
                await assertFails(getDoc(aliceFilingRef));

                // Non-owner cannot create under Alice subcollection
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'rights_filings', 'filing-hacked'), {
                    workTitle: 'Forged Filing',
                }));

                // Non-owner cannot update
                await assertFails(updateDoc(aliceFilingRef, {
                    status: 'tampered',
                }));

                // Non-owner cannot delete
                await assertFails(deleteDoc(aliceFilingRef));
            });

            it('unauthenticated is denied read and write (create, update, delete)', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const filingRef = doc(unauthDb, 'users', ALICE_UID, 'rights_filings', 'filing-unauth-target');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'rights_filings', 'filing-unauth-target'), {
                        workTitle: 'Alice Protected Work',
                        status: 'pending',
                    });
                });

                // Unauthenticated cannot read
                await assertFails(getDoc(filingRef));

                // Unauthenticated cannot create
                await assertFails(setDoc(doc(unauthDb, 'users', ALICE_UID, 'rights_filings', 'filing-unauth-create'), {
                    workTitle: 'Anon Filing',
                }));

                // Unauthenticated cannot update
                await assertFails(updateDoc(filingRef, {
                    status: 'tampered',
                }));

                // Unauthenticated cannot delete
                await assertFails(deleteDoc(filingRef));
            });
        });
        // ──────────────────────────────────────────────────────────────────
        describe('ISSUE-1578: AlwaysOnMemoryEngine deletions and agent governance', () => {
            it('users/{userId}/alwaysOnMemories: owner can read, create, update, delete; cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const memRef = doc(aliceDb, 'users', ALICE_UID, 'alwaysOnMemories', 'mem-1');

                await assertSucceeds(setDoc(memRef, { content: 'Alice memory', createdAt: Timestamp.now() }));
                await assertSucceeds(getDoc(memRef));
                await assertSucceeds(updateDoc(memRef, { content: 'Alice updated memory' }));
                await assertFails(deleteDoc(doc(bobDb, 'users', ALICE_UID, 'alwaysOnMemories', 'mem-1')));
                await assertSucceeds(deleteDoc(memRef));
            });

            it('users/{userId}/consolidationInsights: owner can read, create, update, delete; cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const insRef = doc(aliceDb, 'users', ALICE_UID, 'consolidationInsights', 'ins-1');

                await assertSucceeds(setDoc(insRef, { insight: 'Alice insight', createdAt: Timestamp.now() }));
                await assertSucceeds(getDoc(insRef));
                await assertSucceeds(updateDoc(insRef, { insight: 'Alice updated insight' }));
                await assertFails(deleteDoc(doc(bobDb, 'users', ALICE_UID, 'consolidationInsights', 'ins-1')));
                await assertSucceeds(deleteDoc(insRef));
            });

            it('users/{userId}/ingestionEvents: owner can read, create, update, delete; cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const evtRef = doc(aliceDb, 'users', ALICE_UID, 'ingestionEvents', 'evt-1');

                await assertSucceeds(setDoc(evtRef, { eventType: 'user_action', createdAt: Timestamp.now() }));
                await assertSucceeds(getDoc(evtRef));
                await assertSucceeds(updateDoc(evtRef, { eventType: 'updated_action' }));
                await assertFails(deleteDoc(doc(bobDb, 'users', ALICE_UID, 'ingestionEvents', 'evt-1')));
                await assertSucceeds(deleteDoc(evtRef));
            });

            it('users/{userId}/directives: owner can delete; cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const dirRef = doc(aliceDb, 'users', ALICE_UID, 'directives', 'dir-del-1');

                await assertSucceeds(setDoc(dirRef, { title: 'To Delete', active: false }));
                await assertFails(deleteDoc(doc(bobDb, 'users', ALICE_UID, 'directives', 'dir-del-1')));
                await assertSucceeds(deleteDoc(dirRef));
            });

            it('users/{userId}/agentLoopExecutions: owner can delete; cross-user denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const execRef = doc(aliceDb, 'users', ALICE_UID, 'agentLoopExecutions', 'exec-del-1');

                await assertSucceeds(setDoc(execRef, { id: 'exec-del-1', checkpointRevision: 1, status: 'COMPLETED', loopId: 'loop-del' }));
                await assertFails(deleteDoc(doc(bobDb, 'users', ALICE_UID, 'agentLoopExecutions', 'exec-del-1')));
                await assertSucceeds(deleteDoc(execRef));
            });
        });

        // ──────────────────────────────────────────────────────────────────
        // ISSUE-1580: DistributionTools releases, registrations, user subcollections, and legal root collections
        // ──────────────────────────────────────────────────────────────────
        describe('ISSUE-1580: DistributionTools releases, registrations, user subcollections, legal collections', () => {
            it('releases/{releaseId}: DistributionTools can read and update by userId, ownerId, orgId; delete hard-blocked', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const anonDb = testEnv.authenticatedContext(ANON_UID, ANON_TOKEN).firestore();
                const unauthDb = unauthCtx().firestore();

                // Setup org with Alice as member
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'organizations', ORG_ID), {
                        ownerId: ALICE_UID,
                        members: [ALICE_UID],
                    });
                });

                // Alice creates release with userId
                const relUserRef = doc(aliceDb, 'releases', 'rel-user-1');
                await assertSucceeds(setDoc(relUserRef, { userId: ALICE_UID, title: 'Release 1' }));
                await assertSucceeds(getDoc(relUserRef));
                await assertSucceeds(updateDoc(relUserRef, { status: 'distributed' }));
                // Owner cannot reassign userId
                await assertFails(updateDoc(relUserRef, { userId: BOB_UID }));

                // Bob (cross-user) cannot read or update Alice's release
                await assertFails(getDoc(doc(bobDb, 'releases', 'rel-user-1')));
                await assertFails(updateDoc(doc(bobDb, 'releases', 'rel-user-1'), { status: 'hacked' }));

                // Delete is hard-blocked for everyone, including creator
                await assertFails(deleteDoc(relUserRef));

                // Alice can read and update a release owned by ownerId
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'releases', 'rel-owner-1'), {
                        ownerId: ALICE_UID,
                        title: 'Owner Release',
                    });
                });
                const relOwnerRef = doc(aliceDb, 'releases', 'rel-owner-1');
                await assertSucceeds(getDoc(relOwnerRef));
                await assertSucceeds(updateDoc(relOwnerRef, { title: 'Updated Owner Release' }));
                // Owner cannot reassign ownerId or inject another userId
                await assertFails(updateDoc(relOwnerRef, { ownerId: BOB_UID }));
                await assertFails(updateDoc(relOwnerRef, { userId: BOB_UID }));

                // Alice can read and update a release associated with her org
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'releases', 'rel-org-1'), {
                        orgId: ORG_ID,
                        title: 'Org Release',
                    });
                });
                const relOrgRef = doc(aliceDb, 'releases', 'rel-org-1');
                await assertSucceeds(getDoc(relOrgRef));
                await assertSucceeds(updateDoc(relOrgRef, { title: 'Updated Org Release' }));
                // Org member cannot reassign orgId or inject another userId
                await assertFails(updateDoc(relOrgRef, { orgId: 'other-org' }));
                await assertFails(updateDoc(relOrgRef, { userId: BOB_UID }));

                // Bob (not a member of ORG_ID) cannot read or update the org release
                await assertFails(getDoc(doc(bobDb, 'releases', 'rel-org-1')));
                await assertFails(updateDoc(doc(bobDb, 'releases', 'rel-org-1'), { title: 'Hacked Org' }));

                // Anonymous user cannot create or update
                await assertFails(setDoc(doc(anonDb, 'releases', 'rel-anon'), { userId: ANON_UID, title: 'Anon Rel' }));
                await assertFails(updateDoc(doc(anonDb, 'releases', 'rel-user-1'), { title: 'Anon Edit' }));

                // Unauthenticated cannot read or write
                await assertFails(getDoc(doc(unauthDb, 'releases', 'rel-user-1')));
                await assertFails(setDoc(doc(unauthDb, 'releases', 'rel-unauth'), { userId: 'unauth', title: 'Unauth' }));
            });

            it('registrations/{userId}/tracks/{trackId}/orgs/{orgId}: allows in_progress, submitted, and failed client writes; rejects registered, confirmationNumber on in_progress, and extra keys', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();

                const regRef = doc(aliceDb, 'registrations', ALICE_UID, 'tracks', 'track-1', 'orgs', 'bmi');

                // Owner can create with in_progress (omitted or null confirmationNumber)
                await assertSucceeds(setDoc(regRef, { status: 'in_progress' }));
                await assertSucceeds(getDoc(regRef));

                // in_progress with non-null confirmationNumber is denied
                await assertFails(setDoc(doc(aliceDb, 'registrations', ALICE_UID, 'tracks', 'track-1', 'orgs', 'ascap'), {
                    status: 'in_progress',
                    confirmationNumber: 'FORGED-123',
                }));

                // Extra unallowed keys are denied
                await assertFails(updateDoc(regRef, { extraTamper: true }));

                // Owner can update with submitted + confirmationNumber, or failed
                await assertSucceeds(updateDoc(regRef, {
                    status: 'submitted',
                    confirmationNumber: 'BMI-2026-998877',
                    submittedAt: serverTimestamp(),
                    lastUpdated: serverTimestamp(),
                }));
                await assertSucceeds(updateDoc(regRef, { status: 'failed' }));

                // Owner cannot assert registered or arbitrary unapproved status
                await assertFails(updateDoc(regRef, { status: 'registered' }));
                await assertFails(updateDoc(regRef, { status: 'approved' }));

                // Delete is hard-blocked
                await assertFails(deleteDoc(regRef));

                // Child filings subcollection remains server-only for writes
                await assertFails(setDoc(
                    doc(aliceDb, 'registrations', ALICE_UID, 'tracks', 'track-1', 'orgs', 'bmi', 'filings', 'f-1'),
                    { filingState: 'registered' },
                ));

                // Cross-user denied read and write
                const crossRegRef = doc(bobDb, 'registrations', ALICE_UID, 'tracks', 'track-1', 'orgs', 'bmi');
                await assertFails(getDoc(crossRegRef));
                await assertFails(updateDoc(crossRegRef, { status: 'submitted' }));

                // Unauthenticated denied
                const unauthRegRef = doc(unauthDb, 'registrations', ALICE_UID, 'tracks', 'track-1', 'orgs', 'bmi');
                await assertFails(getDoc(unauthRegRef));
                await assertFails(setDoc(unauthRegRef, { status: 'in_progress' }));
            });

            it('users/{userId}/analytics: owner can read/write, cross-user and unauth denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'analytics', 'overview');

                await assertSucceeds(setDoc(docRef, { monthlyListeners: 42000, streams: 150000 }));
                await assertSucceeds(getDoc(docRef));
                await assertSucceeds(updateDoc(docRef, { streams: 160000 }));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'analytics', 'overview')));
                await assertFails(updateDoc(doc(bobDb, 'users', ALICE_UID, 'analytics', 'overview'), { streams: 0 }));
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'analytics', 'overview')));
                await assertSucceeds(deleteDoc(docRef));
            });

            it('users/{userId}/payouts: owner can read/write, cross-user and unauth denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const docRef = doc(aliceDb, 'users', ALICE_UID, 'payouts', 'payout-101');

                await assertSucceeds(setDoc(docRef, { amount: 1250.50, currency: 'USD', status: 'pending' }));
                await assertSucceeds(getDoc(docRef));
                await assertSucceeds(updateDoc(docRef, { status: 'processed' }));
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'payouts', 'payout-101')));
                await assertFails(updateDoc(doc(bobDb, 'users', ALICE_UID, 'payouts', 'payout-101'), { amount: 0 }));
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'payouts', 'payout-101')));
                await assertSucceeds(deleteDoc(docRef));
            });

            it('contract_snippets/{docId}: authenticated can read, admin-only write, non-admin/anon/unauth denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const adminDb = testEnv.authenticatedContext('admin-uid', { admin: true }).firestore();
                const anonDb = testEnv.authenticatedContext(ANON_UID, ANON_TOKEN).firestore();
                const unauthDb = unauthCtx().firestore();
                const snippetRef = doc(adminDb, 'contract_snippets', 'snip-1');

                // Non-admin verified users cannot create snippets
                await assertFails(setDoc(doc(aliceDb, 'contract_snippets', 'snip-alice'), { title: 'Master Use Clause', clause: '...' }));

                // Admin creates snippet
                await assertSucceeds(setDoc(snippetRef, { title: 'Master Use Clause', clause: '...' }));
                // Authenticated non-anonymous users can read
                await assertSucceeds(getDoc(doc(aliceDb, 'contract_snippets', 'snip-1')));
                await assertSucceeds(getDoc(doc(bobDb, 'contract_snippets', 'snip-1')));
                // Anonymous and unauthenticated cannot read
                await assertFails(getDoc(doc(anonDb, 'contract_snippets', 'snip-1')));
                await assertFails(getDoc(doc(unauthDb, 'contract_snippets', 'snip-1')));

                // Non-admin verified user cannot update or delete
                await assertFails(updateDoc(doc(aliceDb, 'contract_snippets', 'snip-1'), { title: 'Updated Master Clause' }));
                await assertFails(deleteDoc(doc(aliceDb, 'contract_snippets', 'snip-1')));

                // Anonymous user cannot create, update, or delete
                await assertFails(setDoc(doc(anonDb, 'contract_snippets', 'snip-anon'), { title: 'Anon Clause' }));
                await assertFails(updateDoc(doc(anonDb, 'contract_snippets', 'snip-1'), { title: 'Anon Defaced' }));
                await assertFails(deleteDoc(doc(anonDb, 'contract_snippets', 'snip-1')));

                // Unauthenticated cannot create or update
                await assertFails(setDoc(doc(unauthDb, 'contract_snippets', 'snip-unauth'), { title: 'Unauth' }));

                // Admin can update and delete
                await assertSucceeds(updateDoc(snippetRef, { title: 'Updated Master Clause' }));
                await assertSucceeds(deleteDoc(snippetRef));
            });

            it('legal_agreements/{docId}: authenticated can read, admin-only write, non-admin/anon/unauth denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const adminDb = testEnv.authenticatedContext('admin-uid', { admin: true }).firestore();
                const anonDb = testEnv.authenticatedContext(ANON_UID, ANON_TOKEN).firestore();
                const unauthDb = unauthCtx().firestore();
                const agreementRef = doc(adminDb, 'legal_agreements', 'agree-1');

                // Non-admin verified users cannot create agreements
                await assertFails(setDoc(doc(aliceDb, 'legal_agreements', 'agree-alice'), { title: 'Distribution Agreement v1', terms: 'Standard' }));

                // Admin creates agreement
                await assertSucceeds(setDoc(agreementRef, { title: 'Distribution Agreement v1', terms: 'Standard' }));
                // Authenticated non-anonymous users can read
                await assertSucceeds(getDoc(doc(aliceDb, 'legal_agreements', 'agree-1')));
                await assertSucceeds(getDoc(doc(bobDb, 'legal_agreements', 'agree-1')));
                // Anonymous and unauthenticated cannot read
                await assertFails(getDoc(doc(anonDb, 'legal_agreements', 'agree-1')));
                await assertFails(getDoc(doc(unauthDb, 'legal_agreements', 'agree-1')));

                // Non-admin verified user cannot update or delete
                await assertFails(updateDoc(doc(aliceDb, 'legal_agreements', 'agree-1'), { title: 'Distribution Agreement v2' }));
                await assertFails(deleteDoc(doc(aliceDb, 'legal_agreements', 'agree-1')));

                // Anonymous user cannot create, update, or delete
                await assertFails(setDoc(doc(anonDb, 'legal_agreements', 'agree-anon'), { title: 'Anon Agreement' }));
                await assertFails(updateDoc(doc(anonDb, 'legal_agreements', 'agree-1'), { title: 'Anon Defaced' }));
                await assertFails(deleteDoc(doc(anonDb, 'legal_agreements', 'agree-1')));

                // Unauthenticated cannot write
                await assertFails(setDoc(doc(unauthDb, 'legal_agreements', 'agree-unauth'), { title: 'Unauth' }));

                // Admin can update and delete
                await assertSucceeds(updateDoc(agreementRef, { title: 'Distribution Agreement v2' }));
                await assertSucceeds(deleteDoc(agreementRef));
            });

            it('public_profiles/{userId}: authenticated read allowed, unauthenticated denied, owner create/update with matching identity, delete denied (ISSUE-1583)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const aliceProfileRef = doc(aliceDb, 'public_profiles', ALICE_UID);

                // Owner can create public profile with matching id/userId/uid
                await assertSucceeds(setDoc(aliceProfileRef, {
                    displayName: 'Alice Artist',
                    handle: 'alice',
                    userId: ALICE_UID,
                    uid: ALICE_UID,
                    id: ALICE_UID,
                }));

                // Any authenticated user can read Alice's public profile
                await assertSucceeds(getDoc(doc(bobDb, 'public_profiles', ALICE_UID)));

                // Unauthenticated user cannot read
                await assertFails(getDoc(doc(unauthDb, 'public_profiles', ALICE_UID)));

                // Owner can update public profile
                await assertSucceeds(updateDoc(aliceProfileRef, {
                    bio: 'Producer and Sound Designer',
                }));

                // Owner cannot update with mismatched identity
                await assertFails(updateDoc(aliceProfileRef, {
                    userId: BOB_UID,
                }));

                // Non-owner cannot create or update Alice's public profile
                await assertFails(setDoc(doc(bobDb, 'public_profiles', ALICE_UID), {
                    displayName: 'Hacked Alice',
                }));
                await assertFails(updateDoc(doc(bobDb, 'public_profiles', ALICE_UID), {
                    displayName: 'Hacked Alice',
                }));

                // Delete is denied for everyone (even owner)
                await assertFails(deleteDoc(aliceProfileRef));
            });

            it('users/{userId}/auditLogs/{entryId}: tamper-evident owner create with matching or omitted userId, update/delete denied, cross-user denied (ISSUE-1584)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const aliceLog1 = doc(aliceDb, 'users', ALICE_UID, 'auditLogs', 'entry-1');
                const aliceLog2 = doc(aliceDb, 'users', ALICE_UID, 'auditLogs', 'entry-2');
                const aliceLogBad = doc(aliceDb, 'users', ALICE_UID, 'auditLogs', 'entry-bad');

                // Owner can create with matching userId
                await assertSucceeds(setDoc(aliceLog1, {
                    action: 'LOGIN',
                    userId: ALICE_UID,
                    timestamp: Timestamp.now(),
                }));

                // Owner can create with omitted userId
                await assertSucceeds(setDoc(aliceLog2, {
                    action: 'SIGNOUT',
                    timestamp: Timestamp.now(),
                }));

                // Owner CANNOT create with mismatched userId (tamper-evident prevention)
                await assertFails(setDoc(aliceLogBad, {
                    action: 'IMPERSONATE',
                    userId: BOB_UID,
                    timestamp: Timestamp.now(),
                }));

                // Owner can read audit log
                await assertSucceeds(getDoc(aliceLog1));

                // Append-only: updates are denied
                await assertFails(updateDoc(aliceLog1, { action: 'MODIFIED' }));

                // Append-only: deletions are denied
                await assertFails(deleteDoc(aliceLog1));

                // Cross-user access is denied
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'auditLogs', 'entry-1')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'auditLogs', 'entry-cross'), {
                    action: 'CROSS_USER',
                }));

                // Unauthenticated access is denied
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'auditLogs', 'entry-1')));
            });

            it('users/{userId}/assetRights/{assetId}: owner read/write allowed, cross-user denied (ISSUE-1585)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const assetDocRef = doc(aliceDb, 'users', ALICE_UID, 'assetRights', 'asset-001');

                // Owner: read and write allowed
                await assertSucceeds(setDoc(assetDocRef, { title: 'Asset Rights 1', territory: 'Worldwide' }));
                await assertSucceeds(getDoc(assetDocRef));
                await assertSucceeds(updateDoc(assetDocRef, { territory: 'North America' }));
                await assertSucceeds(deleteDoc(assetDocRef));

                // Cross-user: read and write denied
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'assetRights', 'asset-001')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'assetRights', 'asset-cross'), { title: 'Cross User' }));
                await assertFails(updateDoc(doc(bobDb, 'users', ALICE_UID, 'assetRights', 'asset-001'), { territory: 'Denied' }));

                // Unauthenticated: denied
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'assetRights', 'asset-001')));
                await assertFails(setDoc(doc(unauthDb, 'users', ALICE_UID, 'assetRights', 'asset-unauth'), { title: 'Unauth' }));
            });

            it('users/{userId}/coverLicenses/{isrc}: owner read/write allowed, cross-user denied (ISSUE-1585)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const coverDocRef = doc(aliceDb, 'users', ALICE_UID, 'coverLicenses', 'US-RC1-76-01234');

                // Owner: read and write allowed
                await assertSucceeds(setDoc(coverDocRef, { isrc: 'US-RC1-76-01234', song: 'Cover Song', status: 'cleared' }));
                await assertSucceeds(getDoc(coverDocRef));
                await assertSucceeds(updateDoc(coverDocRef, { status: 'licensed' }));
                await assertSucceeds(deleteDoc(coverDocRef));

                // Cross-user: read and write denied
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'coverLicenses', 'US-RC1-76-01234')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'coverLicenses', 'US-RC1-76-99999'), { isrc: 'Cross', status: 'denied' }));
                await assertFails(updateDoc(doc(bobDb, 'users', ALICE_UID, 'coverLicenses', 'US-RC1-76-01234'), { status: 'hacked' }));

                // Unauthenticated: denied
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'coverLicenses', 'US-RC1-76-01234')));
                await assertFails(setDoc(doc(unauthDb, 'users', ALICE_UID, 'coverLicenses', 'US-RC1-76-00000'), { status: 'unauth' }));
            });

            it('legal_templates/{templateId}/versions/{versionId}: authenticated read, admin-only write, non-admin/unauth writes denied (ISSUE-1585)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const adminDb = testEnv.authenticatedContext('admin-uid', { admin: true }).firestore();
                const unauthDb = unauthCtx().firestore();

                // Non-admin verified users cannot create versions
                await assertFails(setDoc(doc(aliceDb, 'legal_templates', 'template-001', 'versions', 'v1'), {
                    content: 'Template text v1',
                    createdBy: ALICE_UID,
                }));
                await assertFails(setDoc(doc(bobDb, 'legal_templates', 'template-001', 'versions', 'v2'), {
                    content: 'Template text v2',
                }));

                // Unauthenticated create and read denied
                await assertFails(setDoc(doc(unauthDb, 'legal_templates', 'template-001', 'versions', 'v4'), {
                    content: 'Unauth text',
                }));

                // Admin can create, update, and delete; authenticated users can read
                const adminVersionDoc = doc(adminDb, 'legal_templates', 'template-001', 'versions', 'v-admin');
                await assertSucceeds(setDoc(adminVersionDoc, {
                    content: 'Official Template v1',
                    createdBy: 'admin-uid',
                }));
                await assertSucceeds(getDoc(doc(aliceDb, 'legal_templates', 'template-001', 'versions', 'v-admin')));
                await assertFails(getDoc(doc(unauthDb, 'legal_templates', 'template-001', 'versions', 'v-admin')));
                await assertFails(updateDoc(doc(aliceDb, 'legal_templates', 'template-001', 'versions', 'v-admin'), { content: 'Tampered' }));
                await assertFails(deleteDoc(doc(aliceDb, 'legal_templates', 'template-001', 'versions', 'v-admin')));
                await assertSucceeds(updateDoc(adminVersionDoc, { content: 'Official Template v1.1' }));
                await assertSucceeds(deleteDoc(adminVersionDoc));
            });

            it('users/{userId}/stats/marketing: owner create/update allowed, non-owner denied, other statId denied (ISSUE-1586)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const marketingDocRef = doc(aliceDb, 'users', ALICE_UID, 'stats', 'marketing');
                const billingDocRef = doc(aliceDb, 'users', ALICE_UID, 'stats', 'billing');

                // Owner create allowed for marketing stats
                await assertSucceeds(setDoc(marketingDocRef, { totalViews: 100, updatedAt: Timestamp.now() }));

                // Owner update allowed for marketing stats
                await assertSucceeds(updateDoc(marketingDocRef, { totalViews: 150 }));

                // Owner read allowed
                await assertSucceeds(getDoc(marketingDocRef));

                // Owner delete denied
                await assertFails(deleteDoc(marketingDocRef));

                // Non-owner write denied for marketing stats
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'stats', 'marketing'), { totalViews: 999 }));
                await assertFails(updateDoc(doc(bobDb, 'users', ALICE_UID, 'stats', 'marketing'), { totalViews: 999 }));

                // Non-owner read denied
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'stats', 'marketing')));

                // Unauthenticated denied
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'stats', 'marketing')));
                await assertFails(setDoc(doc(unauthDb, 'users', ALICE_UID, 'stats', 'marketing'), { totalViews: 0 }));

                // Other statId (e.g. 'billing') denied for client write
                await assertFails(setDoc(billingDocRef, { invoiceCount: 5 }));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'stats', 'billing'), { invoiceCount: 5 }));
            });

            it('api_inventory/{apiKey}: authenticated read allowed, unauthenticated denied, non-admin write denied (ISSUE-1586)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const adminDb = testEnv.authenticatedContext('admin-user', { admin: true }).firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'api_inventory', 'key-test-1586'), {
                        service: 'marketing-api',
                        active: true,
                    });
                });

                const docRefAlice = doc(aliceDb, 'api_inventory', 'key-test-1586');
                const docRefBob = doc(bobDb, 'api_inventory', 'key-test-1586');
                const docRefUnauth = doc(unauthDb, 'api_inventory', 'key-test-1586');

                // Authenticated read allowed
                await assertSucceeds(getDoc(docRefAlice));
                await assertSucceeds(getDoc(docRefBob));

                // Unauthenticated read denied
                await assertFails(getDoc(docRefUnauth));

                // Non-admin write denied
                await assertFails(setDoc(doc(aliceDb, 'api_inventory', 'key-new-alice-1586'), { service: 'stripe' }));
                await assertFails(updateDoc(docRefAlice, { active: false }));
                await assertFails(deleteDoc(docRefAlice));

                // Admin write allowed
                await assertSucceeds(setDoc(doc(adminDb, 'api_inventory', 'key-admin-1586'), { service: 'admin-service' }));
                await assertSucceeds(updateDoc(doc(adminDb, 'api_inventory', 'key-test-1586'), { active: false }));
                await assertSucceeds(deleteDoc(doc(adminDb, 'api_inventory', 'key-test-1586')));
            });

            it('users/{userId}/brandKit/fonts/items/{fontId}: authenticated owner can create, read, update, and delete (ISSUE-1590)', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const fontDocRef = doc(aliceDb, 'users', ALICE_UID, 'brandKit', 'fonts', 'items', 'font-1590');

                const fontData = {
                    id: 'font-1590',
                    family: 'Custom Typography',
                    format: 'woff2',
                    storagePath: `users/${ALICE_UID}/brandKit/fonts/font-1590.woff2`,
                    createdAt: Timestamp.now(),
                };

                // Owner create allowed
                await assertSucceeds(setDoc(fontDocRef, fontData));

                // Owner read allowed
                await assertSucceeds(getDoc(fontDocRef));

                // Owner update allowed
                await assertSucceeds(updateDoc(fontDocRef, { family: 'Updated Typography' }));

                // Owner delete allowed
                await assertSucceeds(deleteDoc(fontDocRef));
            });

            it('users/{userId}/brandKit/fonts/items/{fontId}: non-owner authenticated users cannot read or write (ISSUE-1590)', async () => {
                if (requireEmulator()) return;
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const fontDocRefBob = doc(bobDb, 'users', ALICE_UID, 'brandKit', 'fonts', 'items', 'font-1590');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'brandKit', 'fonts', 'items', 'font-1590'), {
                        id: 'font-1590',
                        family: 'Custom Typography',
                    });
                });

                // Non-owner read denied
                await assertFails(getDoc(fontDocRefBob));

                // Non-owner write denied (create, update, delete)
                await assertFails(setDoc(fontDocRefBob, { family: 'Bob Override' }));
                await assertFails(updateDoc(fontDocRefBob, { family: 'Bob Update' }));
                await assertFails(deleteDoc(fontDocRefBob));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'brandKit', 'fonts', 'items', 'bob-font-new'), { family: 'Bob New' }));
            });

            it('users/{userId}/brandKit/fonts/items/{fontId}: unauthenticated users cannot read or write (ISSUE-1590)', async () => {
                if (requireEmulator()) return;
                const unauthDb = unauthCtx().firestore();
                const fontDocRefUnauth = doc(unauthDb, 'users', ALICE_UID, 'brandKit', 'fonts', 'items', 'font-1590');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'brandKit', 'fonts', 'items', 'font-1590'), {
                        id: 'font-1590',
                        family: 'Custom Typography',
                    });
                });

                // Unauthenticated read denied
                await assertFails(getDoc(fontDocRefUnauth));

                // Unauthenticated write denied (create, update, delete)
                await assertFails(setDoc(fontDocRefUnauth, { family: 'Anon Override' }));
                await assertFails(updateDoc(fontDocRefUnauth, { family: 'Anon Update' }));
                await assertFails(deleteDoc(fontDocRefUnauth));
                await assertFails(setDoc(doc(unauthDb, 'users', ALICE_UID, 'brandKit', 'fonts', 'items', 'unauth-font-new'), { family: 'Anon New' }));
            });
        });

        // ──────────────────────────────────────────────────────────────────
        // ISSUE-1594: projects/{projectId}/canvases/{canvasId}/signals/{signalId}
        // ──────────────────────────────────────────────────────────────────
        describe('ISSUE-1594: projects/{projectId}/canvases/{canvasId}/signals/{signalId}', () => {
            const COLLAB_ORG_ID = 'collab-org-1594';
            const PROJ_ID = 'proj-signal-mesh-1594';
            const CANVAS_ID = 'canvas-mesh-1';
            const SENDER_UID = ALICE_UID;
            const RECIPIENT_UID = BOB_UID;
            const THIRD_PARTY_COLLAB_UID = 'collab-charlie-1594';
            const NON_COLLAB_UID = 'non-collab-eve-1594';

            beforeEach(async () => {
                if (requireEmulator()) return;
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    // Organization with Alice, Bob, and Charlie as members
                    await setDoc(doc(ctx.firestore(), 'organizations', COLLAB_ORG_ID), {
                        name: 'WebRTC Signaling Org',
                        ownerId: SENDER_UID,
                        members: [SENDER_UID, RECIPIENT_UID, THIRD_PARTY_COLLAB_UID],
                        createdAt: Timestamp.now(),
                    });

                    // Project owned by Alice, linked to org
                    await setDoc(doc(ctx.firestore(), 'projects', PROJ_ID), {
                        userId: SENDER_UID,
                        orgId: COLLAB_ORG_ID,
                        name: 'Mesh Project',
                    });

                    // Canvas under project
                    await setDoc(doc(ctx.firestore(), 'projects', PROJ_ID, 'canvases', CANVAS_ID), {
                        name: 'Collaboration Board',
                    });
                });
            });

            it('collaborator sender create signal with fromUserId == auth.uid succeeds', async () => {
                if (requireEmulator()) return;
                const senderDb = verifiedCtx(SENDER_UID).firestore();
                const signalRef = doc(senderDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-alice-to-bob');

                await assertSucceeds(setDoc(signalRef, {
                    id: 'signal-alice-to-bob',
                    projectId: PROJ_ID,
                    canvasId: CANVAS_ID,
                    fromUserId: SENDER_UID,
                    toUserId: RECIPIENT_UID,
                    type: 'offer',
                    payload: { sdp: 'fake-sdp-offer' },
                    createdAt: Date.now(),
                }));
            });

            it('collaborator spoofed create with fromUserId != auth.uid fails', async () => {
                if (requireEmulator()) return;
                const bobDb = verifiedCtx(RECIPIENT_UID).firestore();
                const spoofedSignalRef = doc(bobDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-spoofed');

                // Bob (a collaborator) attempts to create a signal claiming it is from Alice
                await assertFails(setDoc(spoofedSignalRef, {
                    id: 'signal-spoofed',
                    projectId: PROJ_ID,
                    canvasId: CANVAS_ID,
                    fromUserId: SENDER_UID, // Spoofed!
                    toUserId: RECIPIENT_UID,
                    type: 'offer',
                    payload: { sdp: 'malicious-sdp' },
                    createdAt: Date.now(),
                }));
            });

            it('collaborator sender deleteDoc succeeds', async () => {
                if (requireEmulator()) return;
                const senderDb = verifiedCtx(SENDER_UID).firestore();
                const signalDocRef = doc(senderDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-to-delete-by-sender');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-to-delete-by-sender'), {
                        id: 'signal-to-delete-by-sender',
                        fromUserId: SENDER_UID,
                        toUserId: RECIPIENT_UID,
                        type: 'candidate',
                    });
                });

                // Sender (Alice) can delete the signal
                await assertSucceeds(deleteDoc(signalDocRef));
            });

            it('collaborator recipient (toUserId == auth.uid) deleteDoc succeeds', async () => {
                if (requireEmulator()) return;
                const recipientDb = verifiedCtx(RECIPIENT_UID).firestore();
                const signalDocRef = doc(recipientDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-to-delete-by-recipient');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-to-delete-by-recipient'), {
                        id: 'signal-to-delete-by-recipient',
                        fromUserId: SENDER_UID,
                        toUserId: RECIPIENT_UID,
                        type: 'answer',
                    });
                });

                // Recipient (Bob) can delete the transient signal after consumption
                await assertSucceeds(deleteDoc(signalDocRef));
            });

            it('non-collaborator create, read, and delete fail', async () => {
                if (requireEmulator()) return;
                const nonCollabDb = verifiedCtx(NON_COLLAB_UID).firestore();
                const unauthDb = unauthCtx().firestore();

                const existingSignalRef = doc(nonCollabDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-existing');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-existing'), {
                        id: 'signal-existing',
                        fromUserId: SENDER_UID,
                        toUserId: RECIPIENT_UID,
                        type: 'offer',
                    });
                });

                // Non-collaborator (Eve) read fails
                await assertFails(getDoc(existingSignalRef));

                // Non-collaborator (Eve) create fails
                await assertFails(setDoc(doc(nonCollabDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-eve'), {
                    fromUserId: NON_COLLAB_UID,
                    toUserId: RECIPIENT_UID,
                    type: 'offer',
                }));

                // Non-collaborator (Eve) delete fails
                await assertFails(deleteDoc(existingSignalRef));

                // Unauthenticated read, create, delete fail
                const unauthSignalRef = doc(unauthDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-existing');
                await assertFails(getDoc(unauthSignalRef));
                await assertFails(setDoc(doc(unauthDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-unauth'), {
                    fromUserId: 'anon',
                    toUserId: RECIPIENT_UID,
                }));
                await assertFails(deleteDoc(unauthSignalRef));
            });

            it('third-party collaborator (neither sender, recipient, nor project owner) deleteDoc fails', async () => {
                if (requireEmulator()) return;
                const charlieDb = verifiedCtx(THIRD_PARTY_COLLAB_UID).firestore();
                const signalDocRef = doc(charlieDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-charlie-tamper');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-charlie-tamper'), {
                        id: 'signal-charlie-tamper',
                        fromUserId: SENDER_UID,
                        toUserId: RECIPIENT_UID,
                        type: 'offer',
                    });
                });

                // Charlie can read because he is a project collaborator
                await assertSucceeds(getDoc(signalDocRef));

                // But Charlie cannot delete because he is neither sender, recipient, nor project owner
                await assertFails(deleteDoc(signalDocRef));
            });

            it('project owner can delete any signal in their project canvas', async () => {
                if (requireEmulator()) return;
                const ownerDb = verifiedCtx(SENDER_UID).firestore();
                const signalDocRef = doc(ownerDb, 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-bob-to-charlie');

                // Bob sent to Charlie (Alice is neither sender nor recipient, but Alice owns the project)
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'projects', PROJ_ID, 'canvases', CANVAS_ID, 'signals', 'signal-bob-to-charlie'), {
                        id: 'signal-bob-to-charlie',
                        fromUserId: RECIPIENT_UID,
                        toUserId: THIRD_PARTY_COLLAB_UID,
                        type: 'candidate',
                    });
                });

                // Alice (project owner) can deleteDoc
                await assertSucceeds(deleteDoc(signalDocRef));
            });
        });

        // ──────────────────────────────────────────────────────────────────
        // ISSUE-1596: Career events, career timeline, split sheets, CWR drafts, and splits
        // ──────────────────────────────────────────────────────────────────
        describe('ISSUE-1596: Career events, career timeline, split sheets, CWR drafts, and splits', () => {
            it('career_events: owner can read own document, cross-tenant users are denied, client writes denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const eventRef = doc(aliceDb, 'career_events', 'event-alice-1596');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'career_events', 'event-alice-1596'), {
                        userId: ALICE_UID,
                        headline: 'Album Charted #1',
                    });
                });

                // Owner (Alice) can read own career event
                await assertSucceeds(getDoc(eventRef));

                // Cross-tenant user (Bob) is denied read
                await assertFails(getDoc(doc(bobDb, 'career_events', 'event-alice-1596')));

                // Unauthenticated caller is denied read
                await assertFails(getDoc(doc(unauthDb, 'career_events', 'event-alice-1596')));

                // Client writes denied: create, update, delete
                await assertFails(setDoc(doc(aliceDb, 'career_events', 'event-new'), {
                    userId: ALICE_UID,
                    headline: 'Tour Announced',
                }));
                await assertFails(updateDoc(eventRef, { headline: 'Tampered' }));
                await assertFails(deleteDoc(eventRef));
            });

            it('split_sheets: initiator and user can read own documents, cross-tenant users are denied, client writes denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const eveDb = verifiedCtx('eve-cross-tenant-1596').firestore();
                const unauthDb = unauthCtx().firestore();

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    // Document with initiatorUid == ALICE_UID
                    await setDoc(doc(ctx.firestore(), 'split_sheets', 'sheet-alice-initiator'), {
                        initiatorUid: ALICE_UID,
                        title: 'Alice Initiated Split',
                    });
                    // Document with userId == BOB_UID
                    await setDoc(doc(ctx.firestore(), 'split_sheets', 'sheet-bob-user'), {
                        userId: BOB_UID,
                        title: 'Bob User Split',
                    });
                });

                // Initiator (Alice) can read own split_sheet
                await assertSucceeds(getDoc(doc(aliceDb, 'split_sheets', 'sheet-alice-initiator')));

                // User (Bob) can read own split_sheet
                await assertSucceeds(getDoc(doc(bobDb, 'split_sheets', 'sheet-bob-user')));

                // Cross-tenant user (Eve) is denied read on both documents
                await assertFails(getDoc(doc(eveDb, 'split_sheets', 'sheet-alice-initiator')));
                await assertFails(getDoc(doc(eveDb, 'split_sheets', 'sheet-bob-user')));

                // Unauthenticated caller is denied read
                await assertFails(getDoc(doc(unauthDb, 'split_sheets', 'sheet-alice-initiator')));

                // Client writes denied (create, update, delete)
                await assertFails(setDoc(doc(aliceDb, 'split_sheets', 'sheet-new'), {
                    initiatorUid: ALICE_UID,
                    title: 'New Split',
                }));
                await assertFails(updateDoc(doc(aliceDb, 'split_sheets', 'sheet-alice-initiator'), { title: 'Tampered' }));
                await assertFails(deleteDoc(doc(aliceDb, 'split_sheets', 'sheet-alice-initiator')));
            });

            it('users/{userId}/career_timeline: owner can read, cross-tenant users are denied, client writes denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const timelineRef = doc(aliceDb, 'users', ALICE_UID, 'career_timeline', 'timeline-1');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'career_timeline', 'timeline-1'), {
                        title: 'Signed Record Deal',
                        year: 2024,
                    });
                });

                // Owner can read
                await assertSucceeds(getDoc(timelineRef));

                // Cross-tenant user is denied read
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'career_timeline', 'timeline-1')));

                // Unauthenticated caller is denied read
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'career_timeline', 'timeline-1')));

                // Client writes are denied even for owner (allow write: if false)
                await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'career_timeline', 'timeline-new'), { title: 'New' }));
                await assertFails(updateDoc(timelineRef, { title: 'Updated' }));
                await assertFails(deleteDoc(timelineRef));
            });

            it('users/{userId}/cwrDrafts: owner can read, cross-tenant users are denied, client writes denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const draftRef = doc(aliceDb, 'users', ALICE_UID, 'cwrDrafts', 'cwr-draft-1');

                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'cwrDrafts', 'cwr-draft-1'), {
                        workTitle: 'CWR Draft Opus',
                        version: 1,
                    });
                });

                // Owner can read
                await assertSucceeds(getDoc(draftRef));

                // Cross-tenant user is denied read
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'cwrDrafts', 'cwr-draft-1')));

                // Unauthenticated caller is denied read
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'cwrDrafts', 'cwr-draft-1')));

                // Client writes are denied even for owner (allow write: if false)
                await assertFails(setDoc(doc(aliceDb, 'users', ALICE_UID, 'cwrDrafts', 'cwr-draft-new'), { workTitle: 'New' }));
                await assertFails(updateDoc(draftRef, { workTitle: 'Updated' }));
                await assertFails(deleteDoc(draftRef));
            });

            it('users/{userId}/splits: owner can read their own splits but not write them (ISSUE-1725), cross-tenant users are denied', async () => {
                if (requireEmulator()) return;
                const aliceDb = verifiedCtx(ALICE_UID).firestore();
                const bobDb = verifiedCtx(BOB_UID).firestore();
                const unauthDb = unauthCtx().firestore();
                const splitRef = doc(aliceDb, 'users', ALICE_UID, 'splits', 'split-1');
                const legacySplit = { title: 'Co-written Track', percentages: { [ALICE_UID]: 50, [BOB_UID]: 50 } };

                // Payout splits are not client data: the owner cannot create one.
                await assertFails(setDoc(splitRef, legacySplit));

                // A pre-existing legacy document stays readable to its owner...
                await testEnv.withSecurityRulesDisabled(async (ctx: any) => {
                    await setDoc(doc(ctx.firestore(), 'users', ALICE_UID, 'splits', 'split-1'), legacySplit);
                });
                await assertSucceeds(getDoc(splitRef));

                // ...but cannot be changed by the owner.
                await assertFails(updateDoc(splitRef, {
                    title: 'Co-written Track (Remix)',
                }));

                // Cross-tenant user (Bob) is denied read and write under Alice's splits
                await assertFails(getDoc(doc(bobDb, 'users', ALICE_UID, 'splits', 'split-1')));
                await assertFails(setDoc(doc(bobDb, 'users', ALICE_UID, 'splits', 'split-bob-spoofed'), {
                    title: 'Injected Split',
                }));
                await assertFails(updateDoc(doc(bobDb, 'users', ALICE_UID, 'splits', 'split-1'), {
                    title: 'Bob Hijack',
                }));
                await assertFails(deleteDoc(doc(bobDb, 'users', ALICE_UID, 'splits', 'split-1')));

                // Unauthenticated is denied read and write
                await assertFails(getDoc(doc(unauthDb, 'users', ALICE_UID, 'splits', 'split-1')));
                await assertFails(setDoc(doc(unauthDb, 'users', ALICE_UID, 'splits', 'split-anon'), { title: 'Anon' }));

                // Owner can delete their own split
                await assertSucceeds(deleteDoc(splitRef));
            });
        });
    });
});

