#!/usr/bin/env node
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planSplit } from './split-module.mjs';

function fixture(source, name = 'big.ts') {
    const dir = mkdtempSync(join(tmpdir(), 'split-module-'));
    const file = join(dir, name);
    writeFileSync(file, source);
    return file;
}

let fillerCount = 0;
/** A standalone statement of n lines (comments would attach to the next statement). */
const filler = n => `const pad${++fillerCount} = [\n${Array.from({ length: n - 2 }, () => '    0,').join('\n')}\n];`;
const text = (plan, i) => plan.outputs[i].text;

test('packs statements in order, imports across parts, and keeps the public API in the barrel', () => {
    const file = fixture([
        "import { helper, type Shape } from './helper';",
        "import 'side-effect';",
        '/** Module doc. */',
        "import { other } from 'pkg';",
        '',
        `const BASE = 2;\n${filler(30)}`,
        `export function double(n: number): number { return n * BASE + helper(); }\n${filler(30)}`,
        `export type Pair = [Shape, Shape];\n${filler(30)}`,
        `export const quadruple = (n: number) => double(double(n)) + other;`,
    ].join('\n'));
    const plan = planSplit(file, { max: 80 });

    assert.ok(plan.outputs.length >= 2, 'split into more than one part');
    const all = plan.outputs.map(o => o.text).join('\n');
    // Every declaration lands in exactly one part, in order.
    assert.equal((all.match(/function double/g) ?? []).length, 1);
    assert.ok(all.indexOf('const BASE') < all.indexOf('function double'));
    // A non-exported declaration another part needs gains `export`; the barrel does not expose it.
    const later = plan.outputs.find(o => o.text.includes('quadruple'));
    assert.match(later.text, /import \{[^}]*double[^}]*\} from '\.\/part\d+';/);
    assert.doesNotMatch(plan.barrel.text, /\bBASE\b/);
    // Each part imports only what it uses, with the original relative paths moved up a level.
    const first = text(plan, 0);
    assert.match(first, /import \{ helper \} from '\.\.\/helper';/);
    assert.match(first, /^import 'side-effect';$/m);
    assert.doesNotMatch(first, /from 'pkg'/);
    // The barrel re-exports exactly the original exports, types as types, and keeps the doc comment.
    assert.match(plan.barrel.text, /\/\*\* Module doc\. \*\//);
    for (const name of ['double', 'quadruple']) assert.match(plan.barrel.text, new RegExp(`\\b${name}\\b`));
    assert.match(plan.barrel.text, /export type \{\s*Pair,?\s*\} from|type Pair/);
    assert.match(plan.barrel.text, /^import '\.\/big\/part1';$/m);
});

test('refuses to split when a part would assign to a binding declared in another part', () => {
    const file = fixture([
        `let counter = 0;\n${filler(30)}`,
        `export function bump() { counter += 1; }`,
    ].join('\n'));
    assert.throws(() => planSplit(file, { max: 50 }), /assigns to `counter`/);
});

test('moves a later declaration that an earlier part calls back into that part', () => {
    // `early` calls `late` from inside its body; `VALUE` reads `early` while loading. Left in
    // place, part 1 would import part 2 and part 2 would read part 1 before it finished.
    const file = fixture([
        `export function early() { return late(); }\n${filler(30)}`,
        `export function late() { return 1; }\nexport const VALUE = early();`,
    ].join('\n'));
    const plan = planSplit(file, { max: 50 });
    assert.match(text(plan, 0), /function early[\s\S]*function late/);
    assert.equal(plan.outputs.filter(o => /function late/.test(o.text)).length, 1);
    assert.doesNotMatch(text(plan, 0), /from '\.\/part/, 'part 1 imports no later part');
});

test('refuses a cycle that reads another part while loading when the declaration cannot move', () => {
    // `late` reads SEED while loading, and SEED stays in its part, so `late` cannot move back.
    const file = fixture([
        `export function early() { return late(); }\n${filler(30)}`,
        `const SEED = 2;\nexport const late = SEED > 0 ? () => 1 : () => 0;\nexport const VALUE = early();`,
    ].join('\n'));
    assert.throws(() => planSplit(file, { max: 50 }), /cycle that reads a binding at load time/);
});

test('refuses a single statement longer than the limit', () => {
    const file = fixture(`export function huge() {\n${filler(120)}\n}\n`);
    assert.throws(() => planSplit(file, { max: 50 }), /split it by hand first/);
});

test('moves relative paths in dynamic imports, require() and new URL(…, import.meta.url) down a folder', () => {
    const file = fixture([
        `export async function load() { return import('./lazy'); }\n${filler(30)}`,
        `export function worker() { return new URL('./work.ts', import.meta.url); }`,
        `export function legacy() { return require("../up/legacy"); }`,
        `export type Lazy = typeof import('./lazy');`,
    ].join('\n'));
    const all = planSplit(file, { max: 50 }).outputs.map(o => o.text).join('\n');
    assert.match(all, /import\('\.\.\/lazy'\)/);
    assert.match(all, /new URL\('\.\.\/work\.ts', import\.meta\.url\)/);
    assert.match(all, /require\("\.\.\/\.\.\/up\/legacy"\)/);
    assert.match(all, /typeof import\('\.\.\/lazy'\)/);
});
