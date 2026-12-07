#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildAllowlist,
    buildImportGraph,
    evaluateConnectedness,
    findEventTypesWithoutProducer,
    findUncalledJudgments,
    findUnreachable,
    globPatterns,
    globToRegExp,
    importSpecifiers,
    isProductSource,
    parseEventTypes,
    parseHtmlEntries,
    parseJudgmentNames,
    stripComments,
} from './check-connectedness.mjs';

const ROOT = 'packages/renderer/src';
const ALIASES = [['@', ROOT]];
const src = (entries) => new Map(Object.entries(entries).map(([file, text]) => [`${ROOT}/${file}`, text]));

test('isProductSource keeps shipped TypeScript and drops tests, fixtures, stories and declarations', () => {
    assert.equal(isProductSource('packages/renderer/src/services/a.ts'), true);
    assert.equal(isProductSource('packages/renderer/src/modules/x/View.tsx'), true);
    assert.equal(isProductSource('packages/renderer/src/services/a.test.ts'), false);
    assert.equal(isProductSource('packages/renderer/src/services/__tests__/a.ts'), false);
    assert.equal(isProductSource('packages/renderer/src/test/setup.ts'), false);
    assert.equal(isProductSource('packages/renderer/src/stories/Button.stories.tsx'), false);
    assert.equal(isProductSource('packages/renderer/src/types/electron.d.ts'), false);
    assert.equal(isProductSource('packages/renderer/src/locales/en.json'), false);
});

test('importSpecifiers reads static, re-export, lazy, require and URL references', () => {
    const source = [
        "import { a } from '@/services/a';",
        "export * from './b';",
        "const C = lazy(() => import('@/modules/c/View'));",
        "const d = require('./d');",
        "const worker = new Worker(new URL('./e.worker.ts', import.meta.url));",
        "import './side-effect';",
    ].join('\n');
    assert.deepEqual(importSpecifiers(source), [
        '@/services/a', './b', '@/modules/c/View', './d', './e.worker.ts', './side-effect',
    ]);
});

test('findUnreachable reports a file nothing imports and a cluster that only imports itself', () => {
    const sources = src({
        'main.tsx': "import '@/core/App';",
        'core/App.tsx': "import { used } from '@/services/used'; const L = lazy(() => import('@/modules/lazy'));",
        'services/used.ts': 'export const used = 1;',
        'modules/lazy/index.tsx': "export { View } from './View';",
        'modules/lazy/View.tsx': 'export const View = 1;',
        'services/orphan.ts': 'export const orphan = 1;',
        'services/islandA.ts': "import './islandB';",
        'services/islandB.ts': "import './islandA';",
    });
    assert.deepEqual(findUnreachable(sources, [`${ROOT}/main.tsx`], ALIASES), [
        `${ROOT}/services/islandA.ts`,
        `${ROOT}/services/islandB.ts`,
        `${ROOT}/services/orphan.ts`,
    ]);
});

test('a re-export through a barrel counts as reachable', () => {
    const sources = src({
        'main.tsx': "import { thing } from '@/services/pack';",
        'services/pack/index.ts': "export * from './thing';",
        'services/pack/thing.ts': 'export const thing = 1;',
    });
    assert.deepEqual(findUnreachable(sources, [`${ROOT}/main.tsx`], ALIASES), []);
});

test('import.meta.glob with a literal pattern reaches the files it matches', () => {
    const sources = src({
        'main.tsx': "import '@/services/skills/Registry';",
        'services/skills/Registry.ts': "const mods = import.meta.glob('./packs/**/*.skill.ts');",
        'services/skills/packs/a/one.skill.ts': 'export default 1;',
        'services/skills/packs/two.skill.ts': 'export default 2;',
        'services/skills/packs/notes.ts': 'export default 3;',
    });
    assert.deepEqual(globPatterns(sources.get(`${ROOT}/services/skills/Registry.ts`)), ['./packs/**/*.skill.ts']);
    assert.deepEqual(findUnreachable(sources, [`${ROOT}/main.tsx`], ALIASES), [
        `${ROOT}/services/skills/packs/notes.ts`,
    ]);
});

test('imports of packages and unknown paths add no edges', () => {
    const sources = src({ 'main.tsx': "import React from 'react'; import '@/missing/file';" });
    assert.equal(buildImportGraph(sources, ALIASES).get(`${ROOT}/main.tsx`).size, 0);
});

test('parseHtmlEntries reads the entry scripts from the HTML shell', () => {
    const html = '<script type="module" src="/src/startupWatchdog.ts"></script>\n<script type="module" src="/src/main.tsx"></script>';
    assert.deepEqual(parseHtmlEntries(html, 'packages/renderer/index.html'), [
        'packages/renderer/src/startupWatchdog.ts',
        'packages/renderer/src/main.tsx',
    ]);
});

test('event types with no quoted use anywhere have no producer', () => {
    const schema = "export const MusicDomainEventTypeSchema = z.enum([\n  'release.live',\n  'agreement.signed',\n  'usage.reported',\n]);\nconst other = ['not.an_event'];";
    assert.deepEqual(parseEventTypes(schema), ['release.live', 'agreement.signed', 'usage.reported']);

    const sources = new Map([
        ['a.ts', "record({ eventType: 'agreement.signed' });"],
        ['b.ts', '// release.live is mentioned in prose only'],
    ]);
    assert.deepEqual(findEventTypesWithoutProducer(parseEventTypes(schema), sources), ['release.live', 'usage.reported']);
});

test('judgments are found in the files that declare them, not in a barrel that re-exports them', () => {
    const sources = new Map([
        ['config/judgments.ts', "export { judgeAlpha, judgeBeta } from './judgments/part01';\nexport * from './judgments/part02';"],
        ['config/judgments/part01.ts', 'export async function judgeAlpha() {}\nexport function judgeBeta() {}\nfunction judgeInternal() {}'],
        ['config/judgments/part02.ts', 'export async function judgeGamma() {}\nexport async function judgeDelta() { return judgeGamma(); }'],
        ['services/caller.ts', "import { judgeAlpha } from '@/config/judgments';\nawait judgeAlpha(input);\n// judgeBeta is mentioned only in this comment"],
    ]);
    assert.deepEqual(parseJudgmentNames(sources.get('config/judgments/part01.ts')), ['judgeAlpha', 'judgeBeta']);
    // judgeAlpha: called from another file. judgeGamma: used again in its own file.
    // judgeBeta: only re-exported and named in a comment. judgeDelta: declared, never used.
    assert.deepEqual(findUncalledJudgments(sources), ['judgeBeta', 'judgeDelta']);
});

test('a commented-out import is not an edge', () => {
    assert.deepEqual(importSpecifiers("// import './feature';\n/* import './other'; */\nexport {};"), []);
    const sources = src({
        'main.tsx': "// import '@/feature';\nexport {};",
        'feature.ts': 'export const feature = 1;',
    });
    assert.deepEqual(findUnreachable(sources, [`${ROOT}/main.tsx`], ALIASES), [`${ROOT}/feature.ts`]);
});

test('stripComments keeps URLs and code, drops comments', () => {
    assert.equal(stripComments("const u = 'https://example.com/a'; // trailing"), "const u = 'https://example.com/a'; ");
    assert.equal(stripComments('a /* gone */ b'), 'a  b');
    assert.equal(stripComments("glob('./packs/**/*.ts') // note"), "glob('./packs/**/*.ts') ");
});

test('a recursive glob matches any depth, a single star stays inside one folder', () => {
    const deep = globToRegExp('src/packs/**/*.ts');
    assert.equal(deep.test('src/packs/one.ts'), true);
    assert.equal(deep.test('src/packs/a/two.ts'), true);
    assert.equal(deep.test('src/packs/a/b/three.ts'), true);
    assert.equal(deep.test('src/other/one.ts'), false);

    const flat = globToRegExp('src/packs/*.ts');
    assert.equal(flat.test('src/packs/one.ts'), true);
    assert.equal(flat.test('src/packs/a/two.ts'), false);

    const sources = src({
        'main.tsx': "const mods = import.meta.glob('./packs/**/*.ts');",
        'packs/a/b/deep.ts': 'export default 1;',
    });
    assert.deepEqual(findUnreachable(sources, [`${ROOT}/main.tsx`], ALIASES), []);
});

test('event names with more than two segments are read from the enum', () => {
    const schema = "export const MusicDomainEventTypeSchema = z.enum([\n  'release.live',\n  'catalog.migration.started',\n]);";
    assert.deepEqual(parseEventTypes(schema), ['release.live', 'catalog.migration.started']);
});

test('the ratchet passes when the tree matches the allowlist exactly', () => {
    const found = { unreachableRenderer: ['a.ts'], unreachableFunctions: [], eventTypesWithoutProducer: ['x.y'], uncalledJudgments: [] };
    assert.equal(evaluateConnectedness(found, buildAllowlist(found)).ok, true);
});

test('the ratchet fails on a new unconnected item', () => {
    const allowlist = { unreachableRenderer: ['a.ts'], unreachableFunctions: [], eventTypesWithoutProducer: [], uncalledJudgments: [] };
    const found = { ...allowlist, unreachableRenderer: ['a.ts', 'new.ts'], uncalledJudgments: ['judgeNew'] };
    const result = evaluateConnectedness(found, allowlist);
    assert.equal(result.ok, false);
    assert.deepEqual(result.added.unreachableRenderer, ['new.ts']);
    assert.deepEqual(result.added.uncalledJudgments, ['judgeNew']);
    assert.deepEqual(result.stale.unreachableRenderer, []);
});

test('the ratchet fails when an allowlisted item is now connected, so the list only shrinks', () => {
    const allowlist = { unreachableRenderer: ['a.ts', 'b.ts'], unreachableFunctions: [], eventTypesWithoutProducer: ['x.y'], uncalledJudgments: [] };
    const found = { unreachableRenderer: ['a.ts'], unreachableFunctions: [], eventTypesWithoutProducer: [], uncalledJudgments: [] };
    const result = evaluateConnectedness(found, allowlist);
    assert.equal(result.ok, false);
    assert.deepEqual(result.stale.unreachableRenderer, ['b.ts']);
    assert.deepEqual(result.stale.eventTypesWithoutProducer, ['x.y']);
});

test('a missing allowlist category is treated as empty', () => {
    const result = evaluateConnectedness({ unreachableRenderer: ['a.ts'] }, {});
    assert.equal(result.ok, false);
    assert.deepEqual(result.added.unreachableRenderer, ['a.ts']);
    assert.deepEqual(result.added.unreachableFunctions, []);
});
