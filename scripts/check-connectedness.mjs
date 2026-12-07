#!/usr/bin/env node
/**
 * Connectedness ratchet (ISSUE-1823).
 *
 * Code that is built and never connected passes typecheck, lint and its own
 * unit tests, so nothing notices it. This check finds four kinds:
 *
 *   1. renderer source files no import path reaches from the app's entry points
 *   2. Cloud Functions source files no import path reaches from the deployed index
 *   3. domain event types that nothing records
 *   4. trained-judgment functions that nothing calls
 *
 * Today's findings live in an allowlist that may only shrink. A new unconnected
 * item fails the check; so does an allowlist entry that is now connected or
 * gone, so the list is trimmed as work is wired up.
 *
 *   node scripts/check-connectedness.mjs           check against the allowlist
 *   node scripts/check-connectedness.mjs --write   rewrite the allowlist from the tree
 *
 * This is static analysis. A file loaded through a computed path would look
 * unreachable; `import.meta.glob` with a literal pattern is followed.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALLOWLIST_REL_PATH = 'scripts/connectedness.allowlist.json';

export const CATEGORIES = [
    'unreachableRenderer',
    'unreachableFunctions',
    'eventTypesWithoutProducer',
    'uncalledJudgments',
];

const RENDERER_ROOT = 'packages/renderer/src';
const FUNCTIONS_ROOT = 'packages/firebase/src';
const FUNCTIONS_ENTRY = 'packages/firebase/src/index.ts';
const RENDERER_HTML = 'packages/renderer/index.html';
const EVENT_SCHEMA = 'packages/shared/src/schemas/musicEvent.ts';
const JUDGMENTS_FILE = 'packages/renderer/src/config/typesafeJudgments.ts';

const NON_PRODUCT_PATTERNS = [
    /\.test\.[jt]sx?$/,
    /\.spec\.[jt]sx?$/,
    /\.stories\.[jt]sx?$/,
    /\.d\.ts$/,
    /(^|\/)__tests__\//,
    /(^|\/)__mocks__\//,
    /(^|\/)__fixtures__\//,
    /(^|\/)(test|testing|mocks?|fixtures?|stories)\//,
];

/** True for source that ships: TypeScript that is not a test, fixture, story or declaration file. */
export function isProductSource(repoRelPath) {
    if (!/\.tsx?$/.test(repoRelPath)) return false;
    return !NON_PRODUCT_PATTERNS.some((re) => re.test(repoRelPath));
}

const IMPORT_SPECIFIER = /(?:\bfrom\s*|\bimport\s*\(\s*|\brequire\s*\(\s*|\bimport\s+|new URL\(\s*)['"`]([^'"`\n]+)['"`]/g;
const GLOB_CALL = /import\.meta\.glob\(\s*(\[[^\]]*\]|['"`][^'"`\n]+['"`])/g;

/** Module specifiers a file imports, re-exports, loads lazily or references through `new URL`. */
export function importSpecifiers(source) {
    return [...source.matchAll(IMPORT_SPECIFIER)].map((match) => match[1]);
}

/** Literal patterns passed to `import.meta.glob`. */
export function globPatterns(source) {
    const patterns = [];
    for (const call of source.matchAll(GLOB_CALL)) {
        for (const literal of call[1].matchAll(/['"`]([^'"`\n]+)['"`]/g)) patterns.push(literal[1]);
    }
    return patterns;
}

function applyAlias(specifier, fromFile, aliases) {
    for (const [alias, target] of aliases) {
        if (specifier === alias) return target;
        if (specifier.startsWith(`${alias}/`)) return posix.join(target, specifier.slice(alias.length + 1));
    }
    if (specifier.startsWith('.')) return posix.join(posix.dirname(fromFile), specifier);
    return null;
}

/** Resolves a specifier to a known file, trying the extensions and index files TypeScript would. */
export function createResolver(knownFiles, aliases = []) {
    return (specifier, fromFile) => {
        const base = applyAlias(specifier, fromFile, aliases);
        if (base === null) return null;
        const stem = base.replace(/\.js$/, '');
        for (const candidate of [stem, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`, `${stem}/index.tsx`]) {
            if (knownFiles.has(candidate)) return candidate;
        }
        return null;
    };
}

function globToRegExp(pattern) {
    const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`^${escaped.replace(/\*\*\//g, '(?:.*/)?').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*')}$`);
}

/** file -> set of files it brings in. `sources` maps repo-relative path to text. */
export function buildImportGraph(sources, aliases = []) {
    const known = new Set(sources.keys());
    const resolve = createResolver(known, aliases);
    const graph = new Map();
    for (const [file, text] of sources) {
        const edges = new Set();
        for (const specifier of importSpecifiers(text)) {
            const target = resolve(specifier, file);
            if (target && target !== file) edges.add(target);
        }
        for (const pattern of globPatterns(text)) {
            const base = applyAlias(pattern, file, aliases);
            if (base === null) continue;
            const matcher = globToRegExp(base);
            for (const candidate of known) {
                if (candidate !== file && matcher.test(candidate)) edges.add(candidate);
            }
        }
        graph.set(file, edges);
    }
    return graph;
}

export function reachableFrom(graph, entries) {
    const seen = new Set(entries.filter((entry) => graph.has(entry)));
    const queue = [...seen];
    while (queue.length > 0) {
        const file = queue.pop();
        for (const next of graph.get(file) ?? []) {
            if (!seen.has(next)) {
                seen.add(next);
                queue.push(next);
            }
        }
    }
    return seen;
}

/** Files in `sources` that no import path reaches from `entries`, sorted. */
export function findUnreachable(sources, entries, aliases = []) {
    const reached = reachableFrom(buildImportGraph(sources, aliases), entries);
    return [...sources.keys()].filter((file) => !reached.has(file)).sort();
}

/** Entry scripts named by the renderer's HTML shell, as repo-relative paths. */
export function parseHtmlEntries(html, htmlRelPath) {
    const dir = posix.dirname(htmlRelPath);
    return [...html.matchAll(/<script[^>]*\ssrc="([^"]+\.tsx?)"/g)]
        .map((match) => posix.join(dir, match[1].replace(/^\//, '')));
}

/** Event type names declared in the `MusicDomainEventTypeSchema` enum. */
export function parseEventTypes(schemaSource) {
    const start = schemaSource.indexOf('MusicDomainEventTypeSchema');
    if (start < 0) return [];
    const open = schemaSource.indexOf('[', start);
    const close = schemaSource.indexOf(']', open);
    if (open < 0 || close < 0) return [];
    return [...schemaSource.slice(open, close).matchAll(/['"]([a-z_]+\.[a-z_]+)['"]/g)].map((match) => match[1]);
}

/** Event types whose quoted name appears in no source file. `sources` must exclude the schema itself. */
export function findEventTypesWithoutProducer(eventTypes, sources) {
    const texts = [...sources.values()];
    return eventTypes
        .filter((type) => !texts.some((text) => text.includes(`'${type}'`) || text.includes(`"${type}"`) || text.includes(`\`${type}\``)))
        .sort();
}

/** Names of exported `judge…` functions in the judgments module. */
export function parseJudgmentNames(source) {
    return [...source.matchAll(/^export (?:async )?function (judge[A-Za-z0-9]+)/gm)].map((match) => match[1]);
}

/** Names that appear as a whole word in no source file. `sources` must exclude the defining file. */
export function findUncalledNames(names, sources) {
    const words = new Set();
    for (const text of sources.values()) {
        for (const word of text.match(/\bjudge[A-Za-z0-9]+/g) ?? []) words.add(word);
    }
    return names.filter((name) => !words.has(name)).sort();
}

/**
 * Pure ratchet evaluator.
 * - found but not allowlisted -> added (a new unconnected item)
 * - allowlisted but no longer found -> stale (connected or deleted: trim the list)
 */
export function evaluateConnectedness(found, allowlist) {
    const added = {};
    const stale = {};
    let ok = true;
    for (const category of CATEGORIES) {
        const current = new Set(found[category] ?? []);
        const allowed = new Set(allowlist[category] ?? []);
        added[category] = [...current].filter((item) => !allowed.has(item)).sort();
        stale[category] = [...allowed].filter((item) => !current.has(item)).sort();
        if (added[category].length > 0 || stale[category].length > 0) ok = false;
    }
    return { ok, added, stale };
}

export function buildAllowlist(found) {
    const allowlist = {};
    for (const category of CATEGORIES) allowlist[category] = [...(found[category] ?? [])].sort();
    return allowlist;
}

// ---------------------------------------------------------------------------
// Disk access
// ---------------------------------------------------------------------------

function trackedFiles(root) {
    const out = execFileSync('git', ['ls-files', '-z', '--', root], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
    return out.split('\0').filter(Boolean);
}

function readSources(root, cwd) {
    const sources = new Map();
    for (const file of trackedFiles(root)) {
        if (!isProductSource(file)) continue;
        const absolute = posix.join(cwd, file);
        if (!existsSync(absolute)) continue;
        sources.set(file, readFileSync(absolute, 'utf8'));
    }
    return sources;
}

export function collectFindings(cwd = process.cwd().split('\\').join('/')) {
    const read = (rel) => readFileSync(posix.join(cwd, rel), 'utf8');

    const renderer = readSources(RENDERER_ROOT, cwd);
    const functions = readSources(FUNCTIONS_ROOT, cwd);

    const rendererEntries = parseHtmlEntries(read(RENDERER_HTML), RENDERER_HTML);
    if (rendererEntries.length === 0) throw new Error(`No entry scripts found in ${RENDERER_HTML}.`);

    const producers = new Map([...renderer, ...functions]);
    const callers = new Map([...producers, ...readSources('packages/landing/src', cwd)]);
    callers.delete(JUDGMENTS_FILE);

    return {
        unreachableRenderer: findUnreachable(renderer, rendererEntries, [['@', RENDERER_ROOT]]),
        unreachableFunctions: findUnreachable(functions, [FUNCTIONS_ENTRY]),
        eventTypesWithoutProducer: findEventTypesWithoutProducer(parseEventTypes(read(EVENT_SCHEMA)), producers),
        uncalledJudgments: findUncalledNames(parseJudgmentNames(read(JUDGMENTS_FILE)), callers),
    };
}

const CATEGORY_LABEL = {
    unreachableRenderer: 'renderer files no entry point reaches',
    unreachableFunctions: 'Cloud Functions files the deployed index never imports',
    eventTypesWithoutProducer: 'domain event types nothing records',
    uncalledJudgments: 'trained judgments nothing calls',
};

function main() {
    const cwd = process.cwd().split('\\').join('/');
    const allowlistPath = posix.join(cwd, ALLOWLIST_REL_PATH);
    const found = collectFindings(cwd);

    if (process.argv.includes('--write')) {
        writeFileSync(allowlistPath, `${JSON.stringify(buildAllowlist(found), null, 2)}\n`);
        for (const category of CATEGORIES) console.log(`${String(found[category].length).padStart(4)}  ${CATEGORY_LABEL[category]}`);
        console.log(`Wrote ${ALLOWLIST_REL_PATH}.`);
        return;
    }

    if (!existsSync(allowlistPath)) {
        console.error(`Missing ${ALLOWLIST_REL_PATH}. Create it with: node scripts/check-connectedness.mjs --write`);
        process.exit(1);
    }
    const allowlist = JSON.parse(readFileSync(allowlistPath, 'utf8'));
    const result = evaluateConnectedness(found, allowlist);

    if (result.ok) {
        const total = CATEGORIES.reduce((sum, category) => sum + found[category].length, 0);
        console.log(`Connectedness OK: no new unconnected code; ${total} known items remain on the allowlist.`);
        return;
    }

    for (const category of CATEGORIES) {
        if (result.added[category].length > 0) {
            console.error(`\nNew ${CATEGORY_LABEL[category]} (${result.added[category].length}):`);
            for (const item of result.added[category]) console.error(`  + ${item}`);
        }
    }
    for (const category of CATEGORIES) {
        if (result.stale[category].length > 0) {
            console.error(`\nNow connected or removed; delete from ${ALLOWLIST_REL_PATH} (${result.stale[category].length}):`);
            for (const item of result.stale[category]) console.error(`  - ${item}`);
        }
    }
    console.error('\nConnect new code to a real caller before it lands. Parking it on the allowlist needs the owner\'s say.');
    process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
    main();
}
