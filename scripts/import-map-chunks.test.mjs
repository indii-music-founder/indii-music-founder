// ISSUE-1796: run with `node --test scripts/import-map-chunks.test.mjs` (part of `npm run check:stable-chunks`).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
    chunkKeyer,
    importMapText,
    injectImportMap,
    preloadSignature,
    rewriteChunkReferences,
    rewritePreloadList,
} from './import-map-chunks.mjs';

const root = '/repo';
const chunk = (name, extra = {}) => ({ name, moduleIds: [`/repo/src/${name}.ts`], imports: [], dynamicImports: [], ...extra });

test('a unique chunk name is its key; shared names add a stable hash', () => {
    const a = chunk('index', { facadeModuleId: '/repo/src/a/index.ts' });
    const b = chunk('index', { facadeModuleId: '/repo/src/b/index.ts' });
    const c = chunk('Settings');
    const keyOf = chunkKeyer([a, b, c], root);
    assert.equal(keyOf(c), '@c/Settings');
    assert.match(keyOf(a), /^@c\/index\.[\w-]{8}$/);
    assert.notEqual(keyOf(a), keyOf(b));
    // The key depends on what the chunk is, not on the build's other chunks or on file names.
    assert.equal(chunkKeyer([b, a, c, chunk('Other')], root)(a), keyOf(a));
});

test('chunk references in import, export-from and import() become keys', () => {
    const keys = { 'assets/vendor-react-AAAAAAAA.js': '@c/vendor-react', 'assets/Settings-BBBBBBBB.js': '@c/Settings' };
    const code = 'import{a}from"./vendor-react-AAAAAAAA.js";export{b}from \'./vendor-react-AAAAAAAA.js\';const m=()=>import("./Settings-BBBBBBBB.js");import "./other.js";';
    const out = rewriteChunkReferences(code, 'assets/Page-CCCCCCCC.js', (file) => keys[file]).toString();
    assert.equal(out, 'import{a}from"@c/vendor-react";export{b}from "@c/vendor-react";const m=()=>import("@c/Settings");import "./other.js";');
    assert.equal(rewriteChunkReferences('const x=1;', 'assets/a.js', () => undefined), null);
});

test('a chunk named anywhere but an import fails the build', () => {
    assert.throws(
        () => rewriteChunkReferences('const url="./Settings-BBBBBBBB.js";', 'assets/Page.js', () => '@c/Settings'),
        /named outside an import/,
    );
});

const preloadCode = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["./Settings-BBBBBBBB.js","./Settings-DDDDDDDD.css"])))=>i.map(i=>d[i]);\nexport const x=1;';

test('preload lists resolve keys at run time (relative base)', () => {
    const keys = { 'assets/Settings-BBBBBBBB.js': '@c/Settings', 'assets/Settings-DDDDDDDD.css': '@c/Settings.css' };
    const out = rewritePreloadList(preloadCode, 'assets/Page.js', (dep) => keys[`assets/${dep.slice(2)}`], './');
    assert.ok(out.startsWith('const __vite__r=k=>import.meta.resolve(k);const __vite__mapDeps='));
    assert.ok(out.includes('m.f=[__vite__r("@c/Settings"),__vite__r("@c/Settings.css")]'));
    assert.ok(!/BBBBBBBB|DDDDDDDD/.test(out));
    assert.ok(out.endsWith('export const x=1;'));
});

test('preload lists under an absolute base hand Vite a base-relative path', () => {
    const out = rewritePreloadList(preloadCode, 'assets/Page.js', () => '@c/Settings', '/');
    assert.ok(out.startsWith('const __vite__r=k=>new URL(import.meta.resolve(k)).pathname.slice("/".length);'));
    assert.equal(rewritePreloadList('export const x=1;', 'assets/a.js', () => '@c/a', '/'), null);
    assert.throws(() => rewritePreloadList(preloadCode, 'assets/Page.js', () => undefined, './'), /has no import-map key/);
});

test('the import map goes before every script, and its text is what the CSP hashes', () => {
    const html = '<!doctype html><html><head>\n    <meta charset="UTF-8" />\n    <script type="module" src="/assets/index-AAAAAAAA.js"></script></head></html>';
    const out = injectImportMap(html, { imports: { '@c/a': '/assets/a-BBBBBBBB.js' } });
    assert.ok(out.indexOf('type="importmap"') < out.indexOf('type="module"'));
    assert.equal(importMapText(out), '{"imports":{"@c/a":"/assets/a-BBBBBBBB.js"}}');
    assert.equal(importMapText(html), null);
    assert.throws(() => injectImportMap('<html></html>', { imports: {} }), /no <head>/);
});

test('the preload signature changes when what a lazy import loads changes', () => {
    const page = chunk('Page', { fileName: 'Page.js', dynamicImports: ['Settings.js'] });
    const settings = chunk('Settings', { fileName: 'Settings.js', imports: ['ui.js'] });
    const ui = chunk('ui', { fileName: 'ui.js' });
    const extra = chunk('extra', { fileName: 'extra.js' });
    const keyOf = chunkKeyer([page, settings, ui, extra], root);
    const sig = (files) => preloadSignature(page, files, keyOf);
    const before = sig({ 'Page.js': page, 'Settings.js': settings, 'ui.js': ui });
    assert.equal(before, '@c/Settings=>@c/Settings,@c/ui');
    const withExtra = { ...settings, imports: ['ui.js', 'extra.js'] };
    assert.notEqual(sig({ 'Page.js': page, 'Settings.js': withExtra, 'ui.js': ui, 'extra.js': extra }), before);
    const styled = { ...ui, moduleIds: ['/repo/src/ui.ts', '/repo/src/ui.css'] };
    assert.equal(sig({ 'Page.js': page, 'Settings.js': settings, 'ui.js': styled }), '@c/Settings=>@c/Settings,@c/ui+css');
});
