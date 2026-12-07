import { appendFileSync } from 'node:fs';
// Real timers: a file may have left fake ones installed on globalThis.
import { setImmediate as nextMacrotask, setTimeout as realSetTimeout } from 'node:timers';
import { afterEach, TestRunner as VitestTestRunner, vi } from 'vitest';
import { installAnimationFrameClock, type AnimationFrameClock } from './packages/renderer/src/test/animationFrameClock';

/**
 * Test runner that reuses a worker process for many test files while giving
 * each file the clean slate `isolate: true` gives it.
 *
 * With `isolate: true` Vitest starts a new process, a new jsdom window and a
 * new copy of every library for each of the ~920 test files; that start-up was
 * about three quarters of the suite's run time. The projects now run with
 * `isolate: false`, so a process runs file after file, and this runner does,
 * before each file, what Vitest does between files in an isolated process:
 *
 * - waits for work the previous file left running, and cancels its timers;
 * - forgets every module and every `vi.mock`, so each file loads the app's
 *   code afresh with only its own mocks;
 * - puts globals, the patchable built-in classes, `navigator`, `document` and
 *   `process.env` back as they were before the first file's setup ran, so a
 *   `window.x = …` or a stubbed `fetch` in one file cannot reach the next;
 * - restores real timers and an empty document, URL, storage and cookie jar;
 * - keeps animation frames running (packages/renderer/src/test/animationFrameClock.ts);
 * - deletes the Firebase apps the previous file created with the real SDK.
 *
 * Libraries from node_modules stay loaded between files (Node caches them
 * natively, as it does within one file), so state they keep inside themselves
 * can still carry over. scripts/vitest-run.mjs re-runs any file that fails in
 * a fresh process before calling it a failure, and names it.
 *
 * To see which files a worker ran, in order (to replay a leak between two
 * files): VITEST_RECYCLE_TRACE=<dir> writes one list per worker process.
 */

type Properties = Map<PropertyKey, PropertyDescriptor>;
type Snapshot = {
    // globalThis first, then objects hanging off it that tests also change.
    objects: Map<object, Properties>;
    env: Record<string, string | undefined>;
};

type FirebaseAppRegistry = { getApps(): unknown[]; deleteApp(app: unknown): Promise<void> };

/**
 * Everything this runner remembers between files. A file that calls
 * `vi.resetModules()` also drops this module, and Vitest loads a fresh copy of
 * it for the next file it sends the worker. Module-level variables would then
 * start empty: the fresh copy would take its clean snapshot from the state the
 * previous file left (a deleted `process.env.NODE_ENV` became the "clean"
 * value for the rest of the worker) and patch the timers a second time. So
 * the state lives once per process, on globalThis under a registry symbol,
 * which the reset leaves alone.
 */
type RunnerState = {
    baseline?: Snapshot;
    frames: AnimationFrameClock | null;
    pendingTimers: Set<unknown>;
    firebaseApps: FirebaseAppRegistry | null;
    registeredMocks?: Set<unknown>;
};
const STATE_KEY = Symbol.for('indii.vitest.recyclingRunner');
const state: RunnerState = ((globalThis as Record<symbol, RunnerState | undefined>)[STATE_KEY] ??= {
    frames: null,
    pendingTimers: new Set(),
    firebaseApps: null,
});

// Vitest's own per-run state lives on globalThis; it is set before each file
// and must not be rolled back to the first file's.
const isVitestKey = (key: PropertyKey) =>
    typeof key === 'string' && /^(__vitest|__VITEST|\$\$vitest|__vite_ssr|__coverage__)/.test(key);

/**
 * Timers a file starts and leaves running would, in an isolated process, die
 * with it. Here they would fire during a later file, against that file's
 * globals and mocks. Delayed timers and intervals are tracked so the reset can
 * cancel the previous file's; zero-delay ones are left to finish, since
 * libraries such as React's scheduler rely on those running.
 */
function trackTimers(): void {
    const realSetTimeout = globalThis.setTimeout;
    const realSetInterval = globalThis.setInterval;
    const realClearTimeout = globalThis.clearTimeout;
    const realClearInterval = globalThis.clearInterval;
    const setTimeoutTracked = function (this: unknown, callback: unknown, delay?: number, ...args: unknown[]) {
        if (typeof callback !== 'function' || !(Number(delay) > 0)) {
            return Reflect.apply(realSetTimeout, this, [callback, delay, ...args]);
        }
        const handle: unknown = Reflect.apply(realSetTimeout, this, [
            function (this: unknown, ...callArgs: unknown[]) {
                state.pendingTimers.delete(handle);
                return Reflect.apply(callback, this, callArgs);
            },
            delay,
            ...args,
        ]);
        state.pendingTimers.add(handle);
        return handle;
    };
    const setIntervalTracked = function (this: unknown, ...args: unknown[]) {
        const handle: unknown = Reflect.apply(realSetInterval, this, args);
        state.pendingTimers.add(handle);
        return handle;
    };
    const clearTracked = (realClear: (handle?: never) => void) =>
        function (this: unknown, handle?: unknown) {
            state.pendingTimers.delete(handle);
            return Reflect.apply(realClear, this, [handle]);
        };
    // Keep extras such as setTimeout's util.promisify form.
    Object.assign(setTimeoutTracked, realSetTimeout);
    Object.assign(setIntervalTracked, realSetInterval);
    globalThis.setTimeout = setTimeoutTracked as typeof setTimeout;
    globalThis.setInterval = setIntervalTracked as typeof setInterval;
    globalThis.clearTimeout = clearTracked(realClearTimeout) as typeof clearTimeout;
    globalThis.clearInterval = clearTracked(realClearInterval) as typeof clearInterval;
}

/**
 * Firebase apps a file creates with the real SDK keep running after it: a
 * Firestore instance goes on reading its IndexedDB cache and retrying its
 * connection. In an isolated process they would end with the file; here they
 * would carry on into the next file, after the reset has removed the IndexedDB
 * they use, and fail there (ISSUE-1793). Deleting every app shuts its services
 * down the way the SDK does on `deleteApp`. The SDK's app registry is loaded
 * once, before any file can mock it, so it is the one every file shares.
 */
async function loadFirebaseAppRegistry(): Promise<void> {
    try {
        const registry = (await import('firebase/app')) as unknown as Partial<FirebaseAppRegistry>;
        if (typeof registry.getApps === 'function' && typeof registry.deleteApp === 'function') {
            state.firebaseApps = registry as FirebaseAppRegistry;
        }
    } catch {
        state.firebaseApps = null;
    }
}

async function deleteFirebaseApps(): Promise<void> {
    const registry = state.firebaseApps;
    const apps = registry?.getApps() ?? [];
    if (!registry || apps.length === 0) return;
    // A service that never finishes shutting down must not stall the run.
    await Promise.race([
        Promise.allSettled(apps.map(app => registry.deleteApp(app))),
        new Promise(resolve => realSetTimeout(resolve, 1000)),
    ]);
}

function cancelLeftoverTimers(): void {
    for (const handle of state.pendingTimers) {
        clearTimeout(handle as never);
        clearInterval(handle as never);
    }
    state.pendingTimers.clear();
}

/**
 * Vitest keeps every mock function a worker creates in one set, so that
 * `clearMocks` can clear them before each test. Across reused files that set
 * would grow without end, keep every earlier file's modules alive through the
 * mocks' closures, and make each clear slower. It is not exported; the one
 * place it is walked is `vi.clearAllMocks()`, so find it there once.
 */
function findRegisteredMocks(): Set<unknown> | undefined {
    const forEach = Set.prototype.forEach;
    const walked: Set<unknown>[] = [];
    Set.prototype.forEach = function (this: Set<unknown>, ...args: Parameters<Set<unknown>['forEach']>) {
        walked.push(this);
        return Reflect.apply(forEach, this, args);
    };
    const probe = vi.fn();
    try {
        vi.clearAllMocks();
    } finally {
        Set.prototype.forEach = forEach;
    }
    // The set that holds the mock just made; none if Vitest changes how it keeps them.
    return walked.find(set => set.has(probe));
}

// Built-in classes tests patch (URL.createObjectURL, HTMLElement.prototype.
// scrollIntoView, navigator.clipboard, ...): their statics and prototypes are
// restored too, not only the globals that name them.
const PATCHED_CLASS = /^(URL|Blob|File|FileReader|Image|Audio|Range|Selection|Storage|Navigator|Document|Window|Node|Text|Event|EventTarget|Element|HTML\w*|SVG\w*|CSS\w*|DOM\w*|\w*Event|\w*Observer|MediaSource|MediaRecorder|AudioContext|Worker|WebSocket|XMLHttpRequest|Request|Response|Headers|FormData|Crypto|SubtleCrypto|TextEncoder|TextDecoder|Intl|Math|Date|JSON|Promise|Object|Array|String|Number)$/;

function ownProperties(target: object): Properties {
    const properties: Properties = new Map();
    for (const key of Reflect.ownKeys(target)) {
        if (target === globalThis && isVitestKey(key)) continue;
        const descriptor = Reflect.getOwnPropertyDescriptor(target, key);
        if (descriptor) properties.set(key, descriptor);
    }
    return properties;
}

function patchableObjects(): object[] {
    const objects: object[] = [globalThis];
    for (const name of Object.getOwnPropertyNames(globalThis)) {
        if (!PATCHED_CLASS.test(name)) continue;
        // jsdom's globals are getters onto its window; read the value they give.
        let value: unknown;
        try {
            value = Reflect.get(globalThis, name);
        } catch {
            continue;
        }
        if (typeof value === 'function') {
            objects.push(value);
            if (value.prototype && typeof value.prototype === 'object') objects.push(value.prototype as object);
        } else if (value && typeof value === 'object') {
            objects.push(value);
        }
    }
    if (typeof navigator !== 'undefined') objects.push(navigator);
    if (typeof document !== 'undefined') objects.push(document);
    if (typeof crypto !== 'undefined') objects.push(crypto);
    return objects;
}

function takeSnapshot(): Snapshot {
    const objects = new Map<object, Properties>();
    for (const target of patchableObjects()) objects.set(target, ownProperties(target));
    return { objects, env: { ...process.env } };
}

const sameDescriptor = (a: PropertyDescriptor, b: PropertyDescriptor) =>
    a.value === b.value && a.get === b.get && a.set === b.set &&
    a.writable === b.writable && a.enumerable === b.enumerable && a.configurable === b.configurable;

function restoreProperties(target: object, properties: Properties): void {
    for (const key of Reflect.ownKeys(target)) {
        if (properties.has(key)) continue;
        // Symbol.for(...) keys on globalThis are libraries' process-wide
        // registries, created once when the library loads (firebase-functions
        // keeps its global options there); the library stays loaded, so its
        // registry stays too.
        if (target === globalThis && (typeof key === 'symbol' || isVitestKey(key))) continue;
        const current = Reflect.getOwnPropertyDescriptor(target, key);
        if (current?.configurable) Reflect.deleteProperty(target, key);
        else if (current?.writable) Reflect.set(target, key, undefined);
    }
    for (const [key, descriptor] of properties) {
        const current = Reflect.getOwnPropertyDescriptor(target, key);
        if (current && sameDescriptor(current, descriptor)) continue;
        if (!current || current.configurable) Reflect.defineProperty(target, key, descriptor);
        else if (current.writable && 'value' in descriptor) Reflect.set(target, key, descriptor.value);
    }
}

function restoreGlobals(snapshot: Snapshot): void {
    for (const [target, properties] of snapshot.objects) restoreProperties(target, properties);

    for (const key of Object.keys(process.env)) {
        if (!(key in snapshot.env)) delete process.env[key];
    }
    for (const [key, value] of Object.entries(snapshot.env)) {
        if (process.env[key] !== value) process.env[key] = value;
    }
}

function resetDocument(): void {
    if (typeof document === 'undefined') return;
    history.replaceState(null, '', '/');
    document.head.replaceChildren();
    document.body.replaceChildren();
    for (const element of [document.documentElement, document.body]) {
        for (const name of element.getAttributeNames()) element.removeAttribute(name);
    }
    document.title = '';
    for (const cookie of document.cookie.split(';')) {
        const name = cookie.split('=')[0]?.trim();
        if (name) document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 GMT; path=/`;
    }
    // Clear jsdom's storage, which the setup file installs for tests. On Node 25
    // the restored baseline global is Node's own Web Storage, which (without
    // --localstorage-file) has no clear(); calling it threw once per test file.
    const jsdomWindow = (globalThis as { jsdom?: { window: Window } }).jsdom?.window;
    for (const name of ['localStorage', 'sessionStorage'] as const) {
        const storage = jsdomWindow?.[name] ?? globalThis[name];
        if (typeof storage?.clear === 'function') storage.clear();
    }
}

export default class RecyclingRunner extends VitestTestRunner {
    // Awaited before each file's setup files run. (onCollectStart is not: Vitest
    // wraps it in a call to the main process that the collector does not wait for.)
    async onBeforeCollect(paths: string[]): Promise<void> {
        if (process.env.VITEST_RECYCLE_TRACE) {
            appendFileSync(`${process.env.VITEST_RECYCLE_TRACE}/${process.pid}.txt`, `${paths.join('\n')}\n`);
        }
        if (!state.baseline) {
            trackTimers();
            state.frames = installAnimationFrameClock();
            await loadFirebaseAppRegistry();
            state.registeredMocks = findRegisteredMocks();
            state.baseline = takeSnapshot();
            return;
        }
        vi.useRealTimers();
        cancelLeftoverTimers();
        // The previous file's queued frames are drawn while its modules are still
        // loaded: a library waiting for one (motion's frame loop) learns it ran.
        state.frames?.drawQueuedFrames();
        await this.settlePreviousFile();
        await deleteFirebaseApps();
        // Flush setImmediate ticks so fake-indexeddb transactions aborted by deleteApp settle before the next file.
        await new Promise<void>(resolve => nextMacrotask(resolve));
        cancelLeftoverTimers();
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
        state.registeredMocks?.clear();
        restoreGlobals(state.baseline);
        resetDocument();
        this.internals.moduleRunner.mocker?.reset();
        resetModuleGraph(this.internals.workerState.evaluatedModules);
    }

    // Vitest's module runner and worker state, which its base runner keeps private.
    private get internals(): {
        moduleRunner: { mocker?: { reset(): void } };
        workerState: { evaluatedModules: ModuleGraph };
    } {
        return this as unknown as ReturnType<() => RecyclingRunner['internals']>;
    }

    async importFile(filepath: string, source: 'collect' | 'setup'): Promise<unknown> {
        if (source === 'collect' && typeof document !== 'undefined') {
            // Testing Library unmounts what each test rendered from an afterEach
            // hook it registers when it is first loaded, which now happens once
            // per worker, not once per file. Register it for this file.
            const { cleanup } = await import('@testing-library/react');
            afterEach(() => cleanup());
        }
        return super.importFile(filepath, source);
    }

    /**
     * Work the previous file started and did not wait for (a lazy import, a
     * React update, a promise chain) would otherwise finish after the reset
     * and write into the next file's modules or mocks. Let it finish first.
     */
    private async settlePreviousFile(): Promise<void> {
        const graph = this.internals.workerState.evaluatedModules;
        for (let round = 0; round < 20; round++) {
            await new Promise<void>(resolve => nextMacrotask(resolve));
            const loading: unknown[] = [];
            graph.idToModuleMap.forEach(node => {
                if (node.promise && !node.evaluated) loading.push(node.promise);
            });
            // Ten rounds even when no module is loading: work chained on
            // setImmediate (fake-indexeddb completes each request after three)
            // must finish against the previous file's globals, not after the
            // reset has removed them (ISSUE-1793).
            if (!loading.length && round >= MIN_SETTLE_ROUNDS) return;
            // A module that never finishes loading must not stall the run.
            await Promise.race([Promise.allSettled(loading), new Promise(resolve => realSetTimeout(resolve, 250))]);
        }
    }
}

type ModuleNode = {
    id: string;
    file: string | null;
    meta?: object;
    promise?: unknown;
    exports?: unknown;
    evaluated: boolean;
    importers: Set<string>;
};
type ModuleGraph = {
    idToModuleMap: Map<string, ModuleNode>;
    urlToIdModuleMap: Map<string, ModuleNode>;
    fileToModulesMap: Map<string, Set<ModuleNode>>;
};

const MIN_SETTLE_ROUNDS = 10;

// Vitest's own modules, and this runner, which keeps the clean snapshot.
const VITEST_OWN = /\/vitest\/dist\/|vitest-virtual-\w+\/dist|@vitest\/dist|\/vitest\.recycling-runner\.ts$/;

/**
 * Vitest's own between-files reset marks every module unevaluated. It keeps a
 * module's fetched record, which for a module a file mocked names that file's
 * mock factory; a later file mocking the same module its own way would get
 * the earlier factory. Those records, and the cached mock objects, are
 * dropped so they are fetched again under the new file's mocks.
 */
function resetModuleGraph(graph: ModuleGraph): void {
    const dropped = new Set<ModuleNode>();
    graph.idToModuleMap.forEach((node, id) => {
        if (VITEST_OWN.test(id)) return;
        if (id.startsWith('mock:') || (node.meta && 'mockedModule' in node.meta)) {
            dropped.add(node);
            graph.idToModuleMap.delete(id);
            if (node.file) graph.fileToModulesMap.get(node.file)?.delete(node);
            return;
        }
        node.promise = undefined;
        node.exports = undefined;
        node.evaluated = false;
        node.importers.clear();
    });
    if (dropped.size) {
        graph.urlToIdModuleMap.forEach((node, url) => {
            if (dropped.has(node)) graph.urlToIdModuleMap.delete(url);
        });
    }
}
