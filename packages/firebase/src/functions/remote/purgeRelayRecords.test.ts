import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ schedule: vi.fn((_options: unknown, handler: unknown) => handler) }));

vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: mocks.schedule }));
vi.mock('firebase-admin', () => ({
    firestore: Object.assign(vi.fn(), { Timestamp: { fromMillis: (millis: number) => ({ millis }) } }),
}));

import { purgeOldRelayRecords } from './purgeRelayRecords';

type Doc = { ref: { path: string; delete: ReturnType<typeof vi.fn> }; updateTime: string; get: (field: string) => unknown };

function doc(recordPath: string, status?: string): Doc {
    return { ref: { path: recordPath, delete: vi.fn().mockResolvedValue(undefined) }, updateTime: `t:${recordPath}`, get: () => status };
}

function database(byCollection: Record<string, Doc[]>) {
    return {
        collectionGroup: (name: string) => {
            const query = { where: () => query, orderBy: () => query, limit: () => query, startAfter: () => query, get: async () => ({ docs: byCollection[name] ?? [] }) };
            return query;
        },
    } as never;
}

describe('purgeOldRelayRecords', () => {
    it('deletes only if the record is unchanged since it was read', async () => {
        const command = doc('users/a/remote-relay-commands/c1', 'completed');

        await purgeOldRelayRecords(new Date(), database({ 'remote-relay-commands': [command] }));

        expect(command.ref.delete).toHaveBeenCalledWith({ lastUpdateTime: command.updateTime });
    });

    it('never deletes a request Studio has not run yet', async () => {
        const pending = doc('users/a/remote-relay-commands/c1', 'pending');

        const result = await purgeOldRelayRecords(new Date(), database({ 'remote-relay-commands': [pending] }));

        expect(pending.ref.delete).not.toHaveBeenCalled();
        expect(result.kept).toBe(1);
    });

    it('counts a failed delete and still removes the others', async () => {
        const bad = doc('users/a/remote-relay-responses/r1');
        bad.ref.delete.mockRejectedValue(new Error('changed since read'));
        const good = doc('users/b/remote-relay-responses/r2');

        const result = await purgeOldRelayRecords(new Date(), database({ 'remote-relay-responses': [bad, good] }));

        expect(result).toMatchObject({ deleted: 1, failed: 1 });
    });

    it('stops at the page budget when every page is full', async () => {
        const full = Array.from({ length: 200 }, (_, i) => doc(`users/a/remote-relay-commands/${i}`, 'pending'));

        const result = await purgeOldRelayRecords(new Date(), database({ 'remote-relay-commands': full }));

        expect(result.truncated).toBe(true);
    });

    it.each([['remote-relay-commands', 'createdAt'], ['remote-relay-responses', 'timestamp']])(
        'has the collection-group index for %s.%s and keeps its ordinary ones', (collectionGroup, fieldPath) => {
            const { fieldOverrides } = JSON.parse(readFileSync(path.join(__dirname, '../../../firestore.indexes.json'), 'utf8'));
            const override = fieldOverrides.find((o: { collectionGroup: string; fieldPath: string }) => o.collectionGroup === collectionGroup && o.fieldPath === fieldPath);

            expect(override?.indexes).toEqual(expect.arrayContaining([
                { order: 'ASCENDING', queryScope: 'COLLECTION' },
                { order: 'DESCENDING', queryScope: 'COLLECTION' },
                { arrayConfig: 'CONTAINS', queryScope: 'COLLECTION' },
                { order: 'ASCENDING', queryScope: 'COLLECTION_GROUP' },
            ]));
        });
});
