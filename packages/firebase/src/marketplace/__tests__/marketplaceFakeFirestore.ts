/**
 * In-memory Firestore covering what the marketplace cart code uses: documents,
 * nested collections, transactions (get, getAll, set with merge, update; all
 * reads before writes; writes applied only when the callback succeeds),
 * batches, and the `FieldValue.increment` / `serverTimestamp` sentinels that
 * the tests' `firebase-admin/firestore` mock returns.
 */

type Data = Record<string, unknown>;

export const INCREMENT = '__increment';
export const SERVER_TIMESTAMP = '__serverTimestamp';

export interface FakeRef {
  __path: string;
  id: string;
  collection: (name: string) => { doc: (id?: string) => FakeRef };
}

interface FakeSnap { exists: boolean; id: string; data: () => Data | undefined }

export function createMarketplaceFakeFirestore() {
  const docs = new Map<string, Data>();
  let autoId = 0;
  const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

  const apply = (current: Data | undefined, patch: Data, mode: 'set' | 'merge' | 'update'): Data => {
    const base: Data = mode === 'set' ? {} : { ...(current ?? {}) };
    for (const [key, value] of Object.entries(patch)) {
      if (value && typeof value === 'object' && INCREMENT in (value as Data)) {
        base[key] = (Number(current?.[key]) || 0) + Number((value as Data)[INCREMENT]);
      } else if (value === SERVER_TIMESTAMP) {
        base[key] = 'SERVER_TIMESTAMP';
      } else {
        base[key] = clone(value);
      }
    }
    return base;
  };

  const snapshot = (path: string): FakeSnap => {
    const data = docs.get(path);
    return { exists: data !== undefined, id: path.split('/').pop()!, data: () => clone(data) };
  };

  const ref = (path: string): FakeRef => ({
    __path: path,
    id: path.split('/').pop()!,
    collection: (name: string) => collection(`${path}/${name}`),
  });
  const collection = (path: string) => ({
    doc: (id?: string) => ref(`${path}/${id ?? `auto${++autoId}`}`),
  });

  type Write = ['set' | 'merge' | 'update', string, Data];
  const commit = (writes: Write[]) => {
    for (const [kind, path] of writes) {
      if (kind === 'update' && !docs.has(path)) throw Object.assign(new Error(`NOT_FOUND: ${path}`), { code: 5 });
    }
    for (const [kind, path, data] of writes) docs.set(path, apply(docs.get(path), data, kind));
  };

  const firestore = {
    collection: (path: string) => collection(path),
    batch: () => {
      const writes: Write[] = [];
      const batch = {
        update: (target: FakeRef, data: Data) => { writes.push(['update', target.__path, data]); return batch; },
        set: (target: FakeRef, data: Data, options?: { merge?: boolean }) => { writes.push([options?.merge ? 'merge' : 'set', target.__path, data]); return batch; },
        commit: async () => { commit(writes); },
      };
      return batch;
    },
    runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const writes: Write[] = [];
      let wrote = false;
      const read = () => { if (wrote) throw new Error('Firestore transactions require all reads before writes.'); };
      const tx = {
        get: async (target: FakeRef) => { read(); return snapshot(target.__path); },
        getAll: async (...targets: FakeRef[]) => { read(); return targets.map(target => snapshot(target.__path)); },
        set: (target: FakeRef, data: Data, options?: { merge?: boolean }) => { wrote = true; writes.push([options?.merge ? 'merge' : 'set', target.__path, data]); return tx; },
        update: (target: FakeRef, data: Data) => { wrote = true; writes.push(['update', target.__path, data]); return tx; },
      };
      const result = await fn(tx);
      commit(writes);
      return result;
    },
  };

  const seed = (path: string, data: Data) => { docs.set(path, clone(data)); };
  const get = (path: string) => clone(docs.get(path));
  const under = (prefix: string) => [...docs.entries()]
    .filter(([path]) => path.startsWith(`${prefix}/`) && !path.slice(prefix.length + 1).includes('/'))
    .map(([path, data]) => ({ id: path.split('/').pop()!, data: clone(data) }));

  return { firestore, docs, seed, get, under };
}
