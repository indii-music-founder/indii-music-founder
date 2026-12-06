/**
 * Installs a fresh, empty fake IndexedDB on globalThis, the way
 * 'fake-indexeddb/auto' installs it.
 *
 * The auto entry installs one only the first time a worker process loads it,
 * and worker processes run many test files in turn
 * (vitest.recycling-runner.ts), so setup.ts calls this once per test file.
 */
export async function installFakeIndexedDb(): Promise<void> {
    const fakeIndexedDb = await import('fake-indexeddb');
    const idbGlobals: Record<string, unknown> = { ...fakeIndexedDb, indexedDB: new fakeIndexedDb.IDBFactory() };
    delete idbGlobals.default;
    for (const [name, value] of Object.entries(idbGlobals)) {
        Object.defineProperty(globalThis, name, { value, writable: true, configurable: true, enumerable: false });
    }
}
