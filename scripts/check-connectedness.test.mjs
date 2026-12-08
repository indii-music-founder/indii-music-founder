#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildAllowlist,
    buildImportGraph,
    codeOnly,
    declaresRuntimeCode,
    evaluateConnectedness,
    findEventTypesWithoutProducer,
    findUncalledJudgments,
    findUndeployedTriggers,
    findUnreachable,
    globPatterns,
    globToRegExp,
    importEdges,
    importSpecifiers,
    isProductSource,
    parseEventTypes,
    parseHtmlEntries,
    parseJudgmentNames,
    stripComments,
    withoutEventReaders,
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

test('an event with consumers and no producer is reported', () => {
    const types = ['royalty_ledger.updated', 'agreement.signed', 'release.live', 'payout.batch_staged'];
    const sources = new Map([
        // Consumers only: a subscription, a filter list, a comparison, a switch label and a union.
        ['triggers.ts', "subscribe({ eventTypes: ['royalty_ledger.updated'] });"],
        ['benchmarks.ts', "if (event.eventType !== 'royalty_ledger.updated') return;\nbySubject(events, ['agreement.signed', 'release.live']);"],
        ['reader.ts', "switch (type) { case 'release.live': break; }\ntype Kind = 'release.live' | 'payout.batch_staged';"],
        // Producers: an event object and a recording call.
        ['agreements.ts', "recordEvent(tx, deps, agreement, 'agreement.signed', nowIso);"],
        ['payouts.ts', "await record({ eventType: 'payout.batch_staged', subjectId });"],
    ]);
    assert.deepEqual(findEventTypesWithoutProducer(types, sources), ['release.live', 'royalty_ledger.updated']);
});

test('withoutEventReaders keeps a recorded name and a default value', () => {
    assert.match(withoutEventReaders("emit({ eventType: 'release.live' });"), /'release\.live'/);
    assert.match(withoutEventReaders("const type = input || 'release.live';"), /'release\.live'/);
    assert.doesNotMatch(withoutEventReaders("if (a === 'release.live') {}"), /release\.live/);
    assert.doesNotMatch(withoutEventReaders("if ('release.live' === a) {}"), /release\.live/);
});

test('importEdges marks the references the compiler erases', () => {
    const source = [
        "import type { A } from './a';",
        "import { type B, type C } from './b';",
        "import { type D, e } from './c';",
        "export type { F } from './d';",
        "import g from './e';",
        "import type from './f';",
        "const H = lazy(() => import('./g'));",
        "import './h';",
    ].join('\n');
    assert.deepEqual(importEdges(source), [
        { specifier: './a', typeOnly: true },
        { specifier: './b', typeOnly: true },
        { specifier: './c', typeOnly: false },
        { specifier: './d', typeOnly: true },
        { specifier: './e', typeOnly: false },
        { specifier: './f', typeOnly: false },
        { specifier: './g', typeOnly: false },
        { specifier: './h', typeOnly: false },
    ]);
});

test('declaresRuntimeCode tells a types file from one with running code', () => {
    assert.equal(declaresRuntimeCode('export interface A { b: string }\nexport type C = A | null;'), false);
    assert.equal(declaresRuntimeCode("import type { A } from './a';\nexport type { A };"), false);
    assert.equal(declaresRuntimeCode('// export const hidden = 1;\nexport type A = 1;'), false);
    assert.equal(declaresRuntimeCode('export interface A {}\nexport function make(): A { return {}; }'), true);
    assert.equal(declaresRuntimeCode('export const LIMIT = 5;'), true);
    assert.equal(declaresRuntimeCode('export default { a: 1 };'), true);
});

test('a type-only import connects a types file, never running code', () => {
    const sources = src({
        'main.tsx': "import type { Shape } from '@/types/shape';\nimport type { Payout } from '@/services/PayoutService';",
        'types/shape.ts': "import type { Inner } from './inner';\nexport interface Shape { inner: Inner }",
        'types/inner.ts': 'export interface Inner { id: string }',
        'services/PayoutService.ts': "import { helper } from './payoutHelper';\nexport interface Payout {}\nexport class PayoutService { run() { return helper(); } }",
        'services/payoutHelper.ts': 'export function helper() { return 1; }',
    });
    assert.deepEqual(findUnreachable(sources, [`${ROOT}/main.tsx`], ALIASES), [
        `${ROOT}/services/PayoutService.ts`,
        `${ROOT}/services/payoutHelper.ts`,
    ]);
});

test('a file imported for its types in one place and its code in another is connected', () => {
    const sources = src({
        'main.tsx': "import type { Payout } from '@/services/PayoutService';\nimport '@/core/App';",
        'core/App.tsx': "import { PayoutService } from '@/services/PayoutService';",
        'services/PayoutService.ts': 'export interface Payout {}\nexport class PayoutService {}',
    });
    assert.deepEqual(findUnreachable(sources, [`${ROOT}/main.tsx`], ALIASES), []);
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

test('a judgment named only inside a string is not called', () => {
    const sources = new Map([
        ['config/judgments/part03.ts', [
            'export async function judgeTriage() {',
            '    if (!judgmentsAvailable("judgeTriage")) throw new Error(`judgeTriage is unavailable`);',
            '}',
            'export async function judgeRisk() { return 1; }',
            'export async function judgeTone() { return 2; }',
        ].join('\n')],
        ['services/caller.ts', "const label = 'judgeRisk';\nconst text = `score ${await judgeTone()}`;"],
    ]);
    // judgeTone is called inside a template expression. The other two are only quoted.
    assert.deepEqual(findUncalledJudgments(sources), ['judgeRisk', 'judgeTriage']);
});

test('codeOnly empties strings and keeps code', () => {
    assert.equal(codeOnly("call('name', other); // note"), "call('', other); ");
    assert.equal(codeOnly('const a = "it\'s"; b();'), 'const a = ""; b();');
    assert.equal(codeOnly('x(`a ${run(1)} b`)'), 'x(` run(1) `)');
    assert.equal(codeOnly("const s = 'a\\'b'; c();"), "const s = ''; c();");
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

test('a trigger in a Cloud Functions file the deployed index never imports is reported (ISSUE-1826)', () => {
    const F = 'packages/firebase/src';
    const sources = new Map([
        [`${F}/index.ts`, "export { live } from './live';"],
        [`${F}/live.ts`, "import { onCall } from 'firebase-functions/v2/https'; export const live = onCall({}, async () => 1);"],
        [`${F}/orphanCallable.ts`, "export const orphan = onCall({ memory: '512MiB' }, async () => 1);"],
        [`${F}/orphanTrigger.ts`, "export const t = onDocumentWritten('a/{b}', async () => undefined);"],
        [`${F}/orphanHelper.ts`, "// mentions onCall( in a comment\nexport const helper = 'onRequest(';"],
    ]);
    const unreachable = findUnreachable(sources, [`${F}/index.ts`]);
    assert.deepEqual(findUndeployedTriggers(sources, unreachable), [`${F}/orphanCallable.ts`, `${F}/orphanTrigger.ts`]);
});
