import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import * as admin from 'firebase-admin';

vi.unmock('firebase-admin');
vi.unmock('firebase-admin/firestore');
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_options: unknown, handler: unknown) => handler }));

import { purgeOldRelayRecords, RELAY_RETENTION_MS } from './purgeRelayRecords';

// Runs against the real Firestore emulator only; skipped without one.
const emulator = process.env.FIRESTORE_EMULATOR_HOST;

describe.skipIf(!emulator)('purgeOldRelayRecords (Firestore emulator)', () => {
    const app = emulator ? admin.initializeApp({ projectId: 'demo-relay-purge' }, 'relay-purge') : undefined;
    const db = app ? app.firestore() : (undefined as unknown as admin.firestore.Firestore);
    const now = new Date('2026-11-28T12:00:00Z');
    const old = new Date(now.getTime() - RELAY_RETENTION_MS - 1000);
    const recent = new Date(now.getTime() - RELAY_RETENTION_MS + 1000);
    const commands = (uid: string) => db.collection(`users/${uid}/remote-relay-commands`);
    const responses = (uid: string) => db.collection(`users/${uid}/remote-relay-responses`);
    const ids = async (ref: admin.firestore.CollectionReference) => (await ref.get()).docs.map((d) => d.id).sort();

    beforeEach(async () => {
        await fetch(`http://${emulator}/emulator/v1/projects/demo-relay-purge/databases/(default)/documents`, { method: 'DELETE' });
    });
    afterAll(async () => { await app?.delete(); });

    it('removes old finished commands and responses for every artist and keeps the rest', async () => {
        for (const uid of ['alice', 'bob']) {
            for (const status of ['completed', 'failed', 'cancelled', 'processing', 'pending']) {
                await commands(uid).doc(`old-${status}`).set({ status, createdAt: old, executionTarget: 'studio' });
            }
            await commands(uid).doc('old-unknown').set({ status: 'something-new', createdAt: old });
            await commands(uid).doc('recent').set({ status: 'completed', createdAt: recent });
            await responses(uid).doc('old').set({ text: 'x', timestamp: old });
            await responses(uid).doc('recent').set({ text: 'x', timestamp: recent });
        }
        await db.doc('users/alice/notes/keep').set({ createdAt: old, timestamp: old, status: 'completed' });
        await db.doc('remote-relay-responses/top-level').set({ timestamp: old });

        expect(await purgeOldRelayRecords(now, db)).toEqual({ deleted: 10, kept: 5, failed: 0, truncated: false });

        for (const uid of ['alice', 'bob']) {
            expect(await ids(commands(uid))).toEqual(['old-pending', 'old-unknown', 'recent']);
            expect(await ids(responses(uid))).toEqual(['recent']);
        }
        expect((await db.doc('users/alice/notes/keep').get()).exists).toBe(true);
        expect((await db.doc('remote-relay-responses/top-level').get()).exists).toBe(true);
    });

    it('reaches removable records behind more than a page of pending ones', async () => {
        const batch = db.batch();
        for (let i = 0; i < 230; i++) batch.set(commands('alice').doc(`p${i}`), { status: 'pending', createdAt: old });
        batch.set(commands('alice').doc('zz-done'), {
            status: 'completed',
            createdAt: new Date(old.getTime() + 500),
        });
        await batch.commit();

        expect(await purgeOldRelayRecords(now, db)).toMatchObject({ deleted: 1, kept: 230 });
        expect((await ids(commands('alice'))).includes('zz-done')).toBe(false);
    });

    it('is safe to run again', async () => {
        await responses('alice').doc('old').set({ timestamp: old });
        await purgeOldRelayRecords(now, db);

        expect(await purgeOldRelayRecords(now, db)).toEqual({ deleted: 0, kept: 0, failed: 0, truncated: false });
    });
});
