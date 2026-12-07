/**
 * In-memory Firestore covering what the payout code uses: documents, equality
 * queries (dotted field paths reach into maps) with limits, collection-group queries paged by document path,
 * getAll, and transactions with all reads before writes applied atomically on
 * success. Paths are slash-joined strings.
 */

type Data = Record<string, unknown>;

export interface FakeDocRef {
    __path: string;
    id: string;
    parent: { id: string; parent: FakeDocRef | null };
    collection: (name: string) => FakeCollection;
    get: () => Promise<FakeDocSnap>;
    create: (data: Data) => Promise<void>;
    update: (data: Data) => Promise<void>;
}
interface QuerySpec { path?: string; group?: string; field?: string; op?: '==' | 'array-contains'; value?: unknown; count?: number; after?: string }
export interface FakeQuery {
    __query: QuerySpec;
    limit: (count: number) => FakeQuery;
    orderBy: (field: unknown) => FakeQuery;
    startAfter: (snap: FakeDocSnap) => FakeQuery;
    get: () => Promise<FakeQuerySnap>;
}
export interface FakeCollection extends FakeQuery { doc: (id?: string) => FakeDocRef; where: (field: string, op: '==' | 'array-contains', value: unknown) => FakeQuery }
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
    const inScope = (query: QuerySpec, path: string) => {
        if (query.group !== undefined) {
            const parts = path.split('/');
            return parts.length >= 2 && parts.length % 2 === 0 && parts[parts.length - 2] === query.group;
        }
        return path.startsWith(`${query.path}/`) && !path.slice(query.path!.length + 1).includes('/');
    };
    // Dotted paths reach into maps, as Firestore field paths do.
    const fieldAt = (data: Data | undefined, field: string): unknown =>
        field.split('.').reduce<unknown>((value, key) => (value && typeof value === 'object' ? (value as Data)[key] : undefined), data);
    const runQuery = (query: QuerySpec): FakeQuerySnap => {
        const matches = [...docs.keys()].sort()
            .filter(path => inScope(query, path))
            .filter(path => query.after === undefined || path > query.after)
            .filter(path => {
                if (query.field === undefined) return true;
                const value = fieldAt(docs.get(path), query.field);
                return query.op === 'array-contains' ? Array.isArray(value) && value.includes(query.value) : value === query.value;
            })
            .slice(0, query.count ?? Infinity)
            .map(snapshot);
        return { empty: matches.length === 0, size: matches.length, docs: matches };
    };
    const makeQuery = (query: QuerySpec): FakeQuery => ({
        __query: query,
        limit: (count: number) => makeQuery({ ...query, count }),
        // Results are always in document-path order, which is all the payout code orders by.
        orderBy: () => makeQuery(query),
        startAfter: (snap: FakeDocSnap) => makeQuery({ ...query, after: snap.ref.__path }),
        get: async () => runQuery(query),
    });
    const docRef = (path: string): FakeDocRef => {
        const parts = path.split('/');
        return {
            __path: path,
            id: parts[parts.length - 1]!,
            parent: { id: parts[parts.length - 2]!, parent: parts.length > 2 ? docRef(parts.slice(0, -2).join('/')) : null },
            collection: (name: string) => collectionRef(`${path}/${name}`),
            get: async () => snapshot(path),
            create: async (data: Data) => {
                if (docs.has(path)) throw Object.assign(new Error(`ALREADY_EXISTS: ${path}`), { code: 6 });
                docs.set(path, clone(data));
            },
            update: async (data: Data) => {
                if (!docs.has(path)) throw Object.assign(new Error(`NOT_FOUND: ${path}`), { code: 5 });
                docs.set(path, { ...docs.get(path), ...clone(data) });
            },
        };
    };
    const collectionRef = (path: string): FakeCollection => ({
        ...makeQuery({ path }),
        doc: (id?: string) => docRef(`${path}/${id ?? `auto${++autoId}`}`),
        where: (field: string, op: '==' | 'array-contains', value: unknown) => makeQuery({ path, field, op, value }),
    });

    const commits: Array<Array<[string, string, Data]>> = [];
    const firestore = {
        collection: (path: string) => collectionRef(path),
        collectionGroup: (group: string) => makeQuery({ group }),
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
