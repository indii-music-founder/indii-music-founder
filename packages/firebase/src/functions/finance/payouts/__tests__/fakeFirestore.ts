/**
 * In-memory Firestore covering what the payout code uses: documents, equality
 * queries with limits, getAll, and transactions with all reads before writes
 * applied atomically on success. Paths are slash-joined strings.
 */

type Data = Record<string, unknown>;

export interface FakeDocRef { __path: string; id: string; collection: (name: string) => FakeCollection; get: () => Promise<FakeDocSnap> }
export interface FakeQuery { __query: { path: string; field?: string; value?: unknown; count?: number }; limit: (count: number) => FakeQuery; get: () => Promise<FakeQuerySnap> }
export interface FakeCollection extends FakeQuery { doc: (id?: string) => FakeDocRef; where: (field: string, op: '==', value: unknown) => FakeQuery }
export interface FakeDocSnap { exists: boolean; id: string; ref: FakeDocRef; data: () => Data | undefined; get: (field: string) => unknown }
export interface FakeQuerySnap { empty: boolean; size: number; docs: FakeDocSnap[] }

export function createFakeFirestore() {
    const docs = new Map<string, Data>();
    let autoId = 0;
    const clone = <T>(value: T): T => (value === undefined ? value : JSON.parse(JSON.stringify(value)));

    const snapshot = (path: string): FakeDocSnap => {
        const data = docs.get(path);
        return { exists: data !== undefined, id: path.split('/').pop()!, ref: docRef(path), data: () => clone(data), get: (field: string) => clone(data?.[field]) };
    };
    const runQuery = (query: FakeQuery['__query']): FakeQuerySnap => {
        const matches = [...docs.keys()].sort()
            .filter(path => path.startsWith(`${query.path}/`) && !path.slice(query.path.length + 1).includes('/'))
            .filter(path => query.field === undefined || docs.get(path)?.[query.field] === query.value)
            .slice(0, query.count ?? Infinity)
            .map(snapshot);
        return { empty: matches.length === 0, size: matches.length, docs: matches };
    };
    const makeQuery = (query: FakeQuery['__query']): FakeQuery => ({
        __query: query,
        limit: (count: number) => makeQuery({ ...query, count }),
        get: async () => runQuery(query),
    });
    const docRef = (path: string): FakeDocRef => ({
        __path: path,
        id: path.split('/').pop()!,
        collection: (name: string) => collectionRef(`${path}/${name}`),
        get: async () => snapshot(path),
    });
    const collectionRef = (path: string): FakeCollection => ({
        ...makeQuery({ path }),
        doc: (id?: string) => docRef(`${path}/${id ?? `auto${++autoId}`}`),
        where: (field: string, _op: '==', value: unknown) => makeQuery({ path, field, value }),
    });

    const commits: Array<Array<[string, string, Data]>> = [];
    const firestore = {
        collection: (path: string) => collectionRef(path),
        doc: (path: string) => docRef(path),
        getAll: async (...refs: FakeDocRef[]) => refs.map(ref => snapshot(ref.__path)),
        runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
            const pending: Array<[string, string, Data]> = [];
            let wrote = false;
            const tx = {
                get: async (target: FakeDocRef | FakeQuery) => {
                    if (wrote) throw new Error('Firestore transactions require all reads before writes.');
                    return '__query' in target ? runQuery(target.__query) : snapshot(target.__path);
                },
                set: (ref: FakeDocRef, data: Data, options?: { merge?: boolean }) => { wrote = true; pending.push([options?.merge ? 'merge' : 'set', ref.__path, clone(data)]); return tx; },
                update: (ref: FakeDocRef, data: Data) => { wrote = true; pending.push(['update', ref.__path, clone(data)]); return tx; },
                create: (ref: FakeDocRef, data: Data) => { wrote = true; pending.push(['create', ref.__path, clone(data)]); return tx; },
            };
            const result = await fn(tx);
            for (const [kind, path] of pending) {
                if (kind === 'create' && docs.has(path)) throw Object.assign(new Error(`ALREADY_EXISTS: ${path}`), { code: 6 });
                if (kind === 'update' && !docs.has(path)) throw Object.assign(new Error(`NOT_FOUND: ${path}`), { code: 5 });
            }
            for (const [kind, path, data] of pending) {
                docs.set(path, kind === 'merge' || kind === 'update' ? { ...(docs.get(path) ?? {}), ...data } : data);
            }
            commits.push(pending);
            return result;
        },
    };
    return { firestore: firestore as unknown as FirebaseFirestore.Firestore, docs, commits };
}
