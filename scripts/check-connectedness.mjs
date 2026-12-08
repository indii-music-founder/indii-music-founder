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
 * unreachable; `import.meta.glob` with a literal pattern is followed. An
 * `import type` is erased by the compiler, so it connects a file's types and
 * never its running code.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { posix } from 'node:path';
import { pathToFileURL } from 'node:url';

export const ALLOWLIST_REL_PATH = 'scripts/connectedness.allowlist.json';

export const CATEGORIES = [
    'unreachableRenderer',
    'unreachableFunctions',
    'undeployedTriggers',
    'eventTypesWithoutProducer',
    'uncalledJudgments',
];

const RENDERER_ROOT = 'packages/renderer/src';
const FUNCTIONS_ROOT = 'packages/firebase/src';
const FUNCTIONS_ENTRY = 'packages/firebase/src/index.ts';
const RENDERER_HTML = 'packages/renderer/index.html';
const EVENT_SCHEMA = 'packages/shared/src/schemas/musicEvent.ts';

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

/**
 * Source with block and line comments removed, so a commented-out import is not
 * read as a live one. Text inside quotes is kept as written, because a recursive
 * glob pattern and a URL both contain comment markers.
 */
export function stripComments(source) {
    let out = '';
    let quote = null;
    for (let index = 0; index < source.length; index += 1) {
        const char = source[index];
        if (quote !== null) {
            out += char;
            if (char === '\\') {
                index += 1;
                if (index < source.length) out += source[index];
            } else if (char === quote || (char === '\n' && quote !== '`')) {
                quote = null;
            }
            continue;
        }
        if (char === '\'' || char === '"' || char === '`') {
            quote = char;
            out += char;
        } else if (char === '/' && source[index + 1] === '/') {
            const lineEnd = source.indexOf('\n', index);
            index = lineEnd < 0 ? source.length : lineEnd - 1;
        } else if (char === '/' && source[index + 1] === '*') {
            const close = source.indexOf('*/', index + 2);
            index = close < 0 ? source.length : close + 1;
        } else {
            out += char;
        }
    }
    return out;
}

/**
 * Source with comments removed and every string emptied, so a name that is only
 * written inside quotes (an availability check, a log line) is not read as code.
 * Code inside a template literal's `${…}` is kept.
 */
export function codeOnly(source) {
    const text = stripComments(source);
    let out = '';
    let quote = null;
    let depth = 0;
    for (let index = 0; index < text.length; index += 1) {
        const char = text[index];
        if (quote === null) {
            out += char;
            if (char === '\'' || char === '"' || char === '`') quote = char;
            continue;
        }
        if (depth > 0) {
            if (char === '{') depth += 1;
            if (char === '}') depth -= 1;
            out += depth > 0 ? char : ' ';
            continue;
        }
        if (char === '\\') {
            index += 1;
        } else if (quote === '`' && char === '$' && text[index + 1] === '{') {
            depth = 1;
            index += 1;
            out += ' ';
        } else if (char === quote || (char === '\n' && quote !== '`')) {
            out += char;
            quote = null;
        }
    }
    return out;
}

const STATIC_FROM = /\b(?:import|export)\s+(type\s+)?([\w\s{},*$]*?)\bfrom\s*['"`]([^'"`\n]+)['"`]/g;

/** True when every name in an import clause such as `{ type A, type B }` is marked `type`. */
function isInlineTypeClause(clause) {
    const braces = /^\{([^}]*)\}$/.exec(clause.trim());
    if (!braces) return false;
    const names = braces[1].split(',').map((name) => name.trim()).filter(Boolean);
    return names.length > 0 && names.every((name) => /^type\s/.test(name));
}

/**
 * Every module a file names, with whether the compiler erases the reference:
 * `import type …`, `export type … from` and a clause whose names are all
 * marked `type`. Lazy imports, `require`, side-effect imports and `new URL`
 * always run.
 */
export function importEdges(source) {
    const text = stripComments(source);
    const erased = new Set();
    for (const match of text.matchAll(STATIC_FROM)) {
        const clause = match[2].trim();
        const typeOnly = (Boolean(match[1]) && clause.length > 0) || isInlineTypeClause(clause);
        if (typeOnly) erased.add(match.index + match[0].length - match[3].length - 1);
    }
    return [...text.matchAll(IMPORT_SPECIFIER)].map((match) => ({
        specifier: match[1],
        typeOnly: erased.has(match.index + match[0].length - match[1].length - 1),
    }));
}

/** Module specifiers a file imports, re-exports, loads lazily or references through `new URL`. */
export function importSpecifiers(source) {
    return importEdges(source).map((edge) => edge.specifier);
}

const RUNTIME_DECLARATION = /^[ \t]*(?:export\s+)?(?:default\s+)?(?:abstract\s+)?(?:async\s+)?(?:function|class|const|let|var|enum)\b/m;

/** True when a file declares something that exists when the program runs, not only types. */
export function declaresRuntimeCode(source) {
    const text = stripComments(source);
    return RUNTIME_DECLARATION.test(text) || /^[ \t]*export\s+default\b/m.test(text);
}

/** Literal patterns passed to `import.meta.glob`. */
export function globPatterns(source) {
    const patterns = [];
    for (const call of stripComments(source).matchAll(GLOB_CALL)) {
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

export function globToRegExp(pattern) {
    let out = '';
    for (let index = 0; index < pattern.length; index += 1) {
        if (pattern.startsWith('**/', index)) {
            out += '(?:.*/)?';
            index += 2;
        } else if (pattern.startsWith('**', index)) {
            out += '.*';
            index += 1;
        } else if (pattern[index] === '*') {
            out += '[^/]*';
        } else if (pattern[index] === '?') {
            out += '[^/]';
        } else {
            out += pattern[index].replace(/[.+^${}()|[\]\\]/g, '\\$&');
        }
    }
    return new RegExp(`^${out}$`);
}

/**
 * file -> set of files it brings in. `sources` maps repo-relative path to text.
 * With `runtimeOnly`, references the compiler erases are left out.
 */
export function buildImportGraph(sources, aliases = [], { runtimeOnly = false } = {}) {
    const known = new Set(sources.keys());
    const resolve = createResolver(known, aliases);
    const graph = new Map();
    for (const [file, text] of sources) {
        const edges = new Set();
        for (const edge of importEdges(text)) {
            if (runtimeOnly && edge.typeOnly) continue;
            const target = resolve(edge.specifier, file);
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

/**
 * Files in `sources` that are not connected to `entries`, sorted. A file is
 * connected when an import path that runs reaches it. A file reached only
 * through erased type imports is connected when it holds types alone; running
 * code behind a type-only import never executes.
 */
export function findUnreachable(sources, entries, aliases = []) {
    const named = reachableFrom(buildImportGraph(sources, aliases), entries);
    const runs = reachableFrom(buildImportGraph(sources, aliases, { runtimeOnly: true }), entries);
    return [...sources.keys()]
        .filter((file) => !runs.has(file) && (!named.has(file) || declaresRuntimeCode(sources.get(file))))
        .sort();
}

const TRIGGER_DECLARATION = /\b(?:onCall|onRequest|onSchedule|onTaskDispatched|onMessagePublished|onCustomEventPublished|onDocument(?:Created|Updated|Deleted|Written)(?:WithAuthContext)?|onObject(?:Finalized|Deleted|Archived|MetadataUpdated)|before(?:User(?:Created|SignedIn)|Create|SignIn))\s*\(/;

/**
 * Unreachable Cloud Functions files that declare a trigger (ISSUE-1826). Such
 * a function is in source but never deployed, so a caller of it fails in
 * production. Each one must be exported from the deployed index or deleted.
 */
export function findUndeployedTriggers(sources, unreachable) {
    return unreachable.filter((file) => TRIGGER_DECLARATION.test(codeOnly(sources.get(file) ?? ''))).sort();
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
    return [...schemaSource.slice(open, close).matchAll(/['"]([a-z_]+(?:\.[a-z_]+)+)['"]/g)].map((match) => match[1]);
}

const QUOTED = '[\'"`][^\'"`\\n]*[\'"`]';
const READER_FORMS = [
    // A list of names is a subscription or a filter: eventTypes: ['a', 'b'].
    new RegExp(`\\[\\s*(?:${QUOTED}\\s*,?\\s*)+\\]`, 'g'),
    // A comparison reads the name: event.eventType === 'a'.
    new RegExp(`[!=]==?\\s*${QUOTED}`, 'g'),
    new RegExp(`${QUOTED}\\s*[!=]==?`, 'g'),
    // So does a switch label.
    new RegExp(`\\bcase\\s+${QUOTED}\\s*:`, 'g'),
    // A union names the type, it does not record an event: 'a' | 'b'.
    new RegExp(`${QUOTED}(?:\\s*\\|(?!\\|)\\s*${QUOTED})+`, 'g'),
    new RegExp(`(?<!\\|)\\|\\s*${QUOTED}`, 'g'),
    new RegExp(`${QUOTED}\\s*\\|(?!\\|)`, 'g'),
];

/** Source with comments and every form that only reads an event name removed. */
export function withoutEventReaders(source) {
    let text = stripComments(source);
    for (const form of READER_FORMS) text = text.replace(form, ' ');
    return text;
}

/**
 * Event types that nothing records. A name counts as recorded when it is still
 * quoted after comments, subscriptions, filters, comparisons, switch labels
 * and type unions are taken out: a consumer alone does not keep an event
 * alive. `sources` must exclude the schema itself.
 */
export function findEventTypesWithoutProducer(eventTypes, sources) {
    const texts = [...sources.values()].map(withoutEventReaders);
    return eventTypes
        .filter((type) => !texts.some((text) => text.includes(`'${type}'`) || text.includes(`"${type}"`) || text.includes(`\`${type}\``)))
        .sort();
}

const JUDGMENT_DECLARATION = /^export (?:async )?function (judge[A-Za-z0-9]+)/gm;
const RE_EXPORT = /export\s*(?:\*|\{[^}]*\})\s*from\s*['"`][^'"`\n]+['"`];?/g;

/** Names of exported `judge…` functions declared in one source file. */
export function parseJudgmentNames(source) {
    return [...source.matchAll(JUDGMENT_DECLARATION)].map((match) => match[1]);
}

/**
 * Judgment functions that nothing calls. Declarations are found in every file,
 * so a barrel that only re-exports them hides nothing. A judgment counts as
 * called when another file names it in code (not in a comment, a string or a
 * re-export), or when its own file uses it again in code after declaring it.
 */
export function findUncalledJudgments(sources) {
    const declaredIn = new Map();
    const usage = new Map();
    for (const [file, text] of sources) {
        for (const name of parseJudgmentNames(text)) declaredIn.set(name, file);
        const counts = new Map();
        for (const word of codeOnly(text.replace(RE_EXPORT, '')).match(/\bjudge[A-Za-z0-9]+/g) ?? []) {
            counts.set(word, (counts.get(word) ?? 0) + 1);
        }
        usage.set(file, counts);
    }
    const uncalled = [];
    for (const [name, file] of declaredIn) {
        let called = (usage.get(file)?.get(name) ?? 0) > 1;
        if (!called) {
            for (const [other, counts] of usage) {
                if (other !== file && counts.has(name)) {
                    called = true;
                    break;
                }
            }
        }
        if (!called) uncalled.push(name);
    }
    return uncalled.sort();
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

    const unreachableFunctions = findUnreachable(functions, [FUNCTIONS_ENTRY]);

    return {
        unreachableRenderer: findUnreachable(renderer, rendererEntries, [['@', RENDERER_ROOT]]),
        unreachableFunctions,
        undeployedTriggers: findUndeployedTriggers(functions, unreachableFunctions),
        eventTypesWithoutProducer: findEventTypesWithoutProducer(parseEventTypes(read(EVENT_SCHEMA)), producers),
        uncalledJudgments: findUncalledJudgments(callers),
    };
}

const CATEGORY_LABEL = {
    unreachableRenderer: 'renderer files no entry point reaches',
    unreachableFunctions: 'Cloud Functions files the deployed index never imports',
    undeployedTriggers: 'Cloud Functions declared in source and never deployed',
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
