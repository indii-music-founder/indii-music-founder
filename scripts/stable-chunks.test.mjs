import assert from 'node:assert/strict';
import test from 'node:test';

import { entryImporters, noChunkImportsEntry, startupModuleMatcher } from './stable-chunks.mjs';

const graph = {
    '/r/packages/renderer/src/main.tsx': ['/r/packages/renderer/src/utils/logger.ts', '/r/packages/renderer/src/core/startup/signInFastPath.ts', '/r/packages/renderer/src/index.css'],
    '/r/packages/renderer/src/core/startup/signInFastPath.ts': ['/r/packages/renderer/src/services/auth/lastAccountKey.ts', '/r/node_modules/idb/index.js'],
    '/r/packages/renderer/src/services/auth/lastAccountKey.ts': [],
    '/r/packages/renderer/src/utils/logger.ts': ['\0vite/preload-helper.js'],
    '/r/packages/renderer/src/core/startup/bootStudio.tsx': ['/r/packages/renderer/src/utils/logger.ts'],
    '/r/packages/renderer/src/index.css': [],
    '/r/node_modules/idb/index.js': [],
    '\0vite/preload-helper.js': [],
};
const meta = {
    getModuleIds: () => Object.keys(graph)[Symbol.iterator](),
    getModuleInfo: (id) => (id in graph ? { importedIds: graph[id] } : null),
};

test('app modules the entry imports, directly or not, are startup modules', () => {
    const isStartup = startupModuleMatcher('packages/renderer/src/main.tsx');
    assert.equal(isStartup('/r/packages/renderer/src/utils/logger.ts', meta), true);
    assert.equal(isStartup('/r/packages/renderer/src/core/startup/signInFastPath.ts', meta), true);
    assert.equal(isStartup('/r/packages/renderer/src/services/auth/lastAccountKey.ts', meta), true);
});

test('the entry itself, lazy modules, packages, styles and virtual modules are not', () => {
    const isStartup = startupModuleMatcher('packages/renderer/src/main.tsx');
    assert.equal(isStartup('/r/packages/renderer/src/main.tsx', meta), false);
    assert.equal(isStartup('/r/packages/renderer/src/core/startup/bootStudio.tsx', meta), false);
    assert.equal(isStartup('/r/node_modules/idb/index.js', meta), false);
    assert.equal(isStartup('/r/packages/renderer/src/index.css', meta), false);
    assert.equal(isStartup('\0vite/preload-helper.js', meta), false);
});

test('Windows paths match the entry suffix', () => {
    const windows = {
        'C:\\r\\packages\\renderer\\src\\main.tsx': ['C:\\r\\packages\\renderer\\src\\utils\\logger.ts'],
        'C:\\r\\packages\\renderer\\src\\utils\\logger.ts': [],
    };
    const isStartup = startupModuleMatcher('packages/renderer/src/main.tsx');
    assert.equal(isStartup('C:\\r\\packages\\renderer\\src\\utils\\logger.ts', {
        getModuleIds: () => Object.keys(windows)[Symbol.iterator](),
        getModuleInfo: (id) => ({ importedIds: windows[id] ?? [] }),
    }), true);
});

const chunk = (fileName, { isEntry = false, imports = [], dynamicImports = [] } = {}) =>
    ({ type: 'chunk', fileName, isEntry, imports, dynamicImports });

test('entryImporters names every chunk that imports an entry chunk, statically or lazily', () => {
    const bundle = {
        'assets/index-a.js': chunk('assets/index-a.js', { isEntry: true, dynamicImports: ['assets/bootStudio-b.js'] }),
        'assets/bootStudio-b.js': chunk('assets/bootStudio-b.js', { imports: ['assets/index-a.js'] }),
        'assets/Dashboard-c.js': chunk('assets/Dashboard-c.js', { dynamicImports: ['assets/index-a.js'] }),
        'assets/startup-shared-d.js': chunk('assets/startup-shared-d.js'),
        'assets/index-e.css': { type: 'asset', fileName: 'assets/index-e.css' },
    };
    assert.deepEqual(entryImporters(bundle), ['assets/bootStudio-b.js', 'assets/Dashboard-c.js']);
});

test('the build fails when a chunk imports the entry, and passes when none does', () => {
    const plugin = noChunkImportsEntry();
    const errors = [];
    const context = { error: (message) => { errors.push(message); throw new Error(message); } };
    const clean = {
        'assets/index-a.js': chunk('assets/index-a.js', { isEntry: true, imports: ['assets/startup-shared-d.js'] }),
        'assets/startup-shared-d.js': chunk('assets/startup-shared-d.js'),
    };
    plugin.generateBundle.call(context, {}, clean);
    assert.equal(errors.length, 0);
    const leaking = { ...clean, 'assets/Dashboard-c.js': chunk('assets/Dashboard-c.js', { imports: ['assets/index-a.js'] }) };
    assert.throws(() => plugin.generateBundle.call(context, {}, leaking), /ISSUE-1796: 1 chunk\(s\) import the entry chunk/);
});
