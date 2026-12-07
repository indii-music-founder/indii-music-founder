/**
 * Import map for the renderer build (ISSUE-1796).
 *
 * Scripts are cached by name for a year (`firebase.json`), so after a deploy a
 * browser downloads only the scripts whose names changed. Rollup puts the names
 * of the chunks a chunk imports into that chunk, and so into its hash: one
 * change renamed every chunk that could reach it, and the store, the agent
 * services and the shell reach almost everything (486 of 618 files for a
 * one-word change in one screen).
 *
 * This plugin makes every chunk refer to the others by a stable key
 * (`@c/<chunk name>`, plus a hash of its lazily loaded module or its module
 * list when two chunks share a name), and `index.html` carries an import map
 * from keys to the current file names. A chunk's name then depends only on its
 * own code and on what its lazy imports must preload (`augmentChunkHash`).
 *
 *  - `renderChunk` (before Rollup hashes): every `import`/`export ... from` and
 *    `import()` of another chunk uses the key. Entry chunks keep file names, so
 *    the entry loads in a browser without import maps and can say so
 *    (`core/startup/browserSupport.ts`); `index.html`, which names the entry, is
 *    never cached.
 *  - `generateBundle` (after Vite has written its preload lists, which it does
 *    after hashing): each `__vite__mapDeps` file list resolves keys at run time
 *    with `import.meta.resolve`, so a cached chunk never names a file a later
 *    deploy removed. The import map goes into `index.html`, before any module.
 *  - The build fails if any chunk still names a hashed script or stylesheet,
 *    if a key has no entry in the map, or if two chunks would share a key.
 *
 * The map is an inline script, so the hosting CSP and the desktop app's CSP
 * must allow its sha256 hash (`scripts/importmap-csp.mjs`).
 */
import { createHash } from 'node:crypto';
import { posix, relative, sep } from 'node:path';
import MagicString from 'magic-string';

export const KEY_PREFIX = '@c/';
const MAP_DEPS_START = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=[';
const MAP_DEPS_END = '])))=>i.map(i=>d[i]);';
const RESOLVER = '__vite__r';

const shortHash = (text) => createHash('sha256').update(text).digest('base64url').slice(0, 8);

const portablePath = (id, root) => {
    if (id.startsWith('\0')) return `\\0${id.slice(1)}`;
    return relative(root, id).split(sep).join('/');
};

/**
 * Returns `chunk => key` for one build's chunks. A chunk whose name no other chunk shares is
 * `@c/<name>`; chunks that share a name add a hash of their facade module (a lazily loaded
 * module) or, failing that, of the modules they hold.
 */
export function chunkKeyer(chunks, root) {
    const count = new Map();
    for (const chunk of chunks) count.set(chunk.name, (count.get(chunk.name) ?? 0) + 1);
    return (chunk) => {
        if (count.get(chunk.name) === 1) return `${KEY_PREFIX}${chunk.name}`;
        const identity = chunk.facadeModuleId
            ? `facade:${portablePath(chunk.facadeModuleId, root)}`
            : [...(chunk.moduleIds ?? [])].map((id) => portablePath(id, root)).sort().join('\n');
        return `${KEY_PREFIX}${chunk.name}.${shortHash(identity)}`;
    };
}

/**
 * What a chunk's preload lists depend on: for each chunk it imports lazily, the keys of the
 * chunks that import loads (the target and its static imports), and whether each carries
 * styles. Vite writes those lists after Rollup has hashed the chunk, so this goes into the
 * hash: a chunk is renamed when what it must preload changes, and never preloads a stale list.
 */
export function preloadSignature(chunk, chunksByFile, keyOf) {
    const parts = [];
    for (const target of chunk.dynamicImports ?? []) {
        const seen = new Set();
        const queue = [target];
        while (queue.length) {
            const file = queue.pop();
            if (seen.has(file)) continue;
            seen.add(file);
            queue.push(...(chunksByFile[file]?.imports ?? []));
        }
        const loaded = [...seen].map((file) => {
            const other = chunksByFile[file];
            if (!other) return file;
            const styled = (other.moduleIds ?? []).some((id) => /\.(?:css|scss|sass|less|styl)(?:$|\?)/.test(id));
            return keyOf(other) + (styled ? '+css' : '');
        }).sort();
        parts.push(`${keyOf(chunksByFile[target] ?? { name: target })}=>${loaded.join(',')}`);
    }
    return parts.sort().join(';');
}

/**
 * Rewrites quoted `./file` references to other chunks in `code`.
 * `keyOf(fileName)` returns the key for a chunk file name in the same output, or undefined.
 * Returns the MagicString, or null when nothing changed. Throws on a reference in any
 * position other than an import or export specifier or an `import()` argument.
 */
export function rewriteChunkReferences(code, fromFileName, keyOf) {
    const literal = /(["'`])(\.{1,2}\/[^"'`\n]+?)\1/g;
    const dir = posix.dirname(fromFileName);
    let s = null;
    for (const match of code.matchAll(literal)) {
        const [whole, , spec] = match;
        const target = posix.normalize(posix.join(dir, spec));
        const key = keyOf(target);
        if (!key) continue;
        const before = code.slice(Math.max(0, match.index - 12), match.index).replace(/\s+$/, '');
        if (!/(?:\bfrom|\bimport|\bimport\s*\()$/.test(before)) {
            throw new Error(`${fromFileName}: chunk ${target} is named outside an import (…${code.slice(Math.max(0, match.index - 40), match.index + whole.length)}…)`);
        }
        s ??= new MagicString(code);
        s.overwrite(match.index, match.index + whole.length, JSON.stringify(key));
    }
    return s;
}

/**
 * Rewrites Vite's `__vite__mapDeps` file list so each file is looked up in the import map at
 * run time. `keyOfDep(dep)` maps a list entry (as Vite wrote it) to a key, or undefined.
 * Returns the new code, or null when the chunk has no list. Throws on an entry it cannot key.
 */
export function rewritePreloadList(code, fileName, keyOfDep, base) {
    const start = code.indexOf(MAP_DEPS_START);
    if (start === -1) return null;
    const listStart = start + MAP_DEPS_START.length;
    const listEnd = code.indexOf(MAP_DEPS_END, listStart);
    if (listEnd === -1) throw new Error(`${fileName}: unexpected __vite__mapDeps shape`);
    const items = JSON.parse(`[${code.slice(listStart, listEnd)}]`);
    const keyed = items.map((dep) => {
        const key = keyOfDep(dep);
        if (!key) throw new Error(`${fileName}: preload entry ${dep} has no import-map key`);
        return `${RESOLVER}(${JSON.stringify(key)})`;
    });
    // Vite's preload helper reads each entry relative to the importing module when the base is
    // relative, and prefixes the base otherwise.
    const resolver = base.startsWith('.')
        ? `const ${RESOLVER}=k=>import.meta.resolve(k);`
        : `const ${RESOLVER}=k=>new URL(import.meta.resolve(k)).pathname.slice(${JSON.stringify(base)}.length);`;
    return code.slice(0, start) + resolver + MAP_DEPS_START + keyed.join(',') + code.slice(listEnd);
}

/** Inserts the import map into the page head, after the charset declaration. */
export function injectImportMap(html, importMap) {
    const tag = `<script type="importmap">${JSON.stringify(importMap)}</script>`;
    const charset = html.match(/<meta\s+charset=[^>]*>/i);
    if (charset) return html.replace(charset[0], `${charset[0]}\n    ${tag}`);
    const head = html.match(/<head[^>]*>/i);
    if (!head) throw new Error('index.html has no <head>');
    return html.replace(head[0], `${head[0]}\n    ${tag}`);
}

/** The text of the page's import map script, as the CSP hashes it. */
export function importMapText(html) {
    const found = html.match(/<script type="importmap">([\s\S]*?)<\/script>/);
    return found ? found[1] : null;
}

const hashedName = /-[A-Za-z0-9_-]{8}\.(?:js|css)$/;

/**
 * @param {{ root: string, html?: string }} options
 *   root: directory module paths are made relative to for keys;
 *   html: the page to carry the map (default `index.html`).
 */
export function importMapChunks({ root, html = 'index.html' }) {
    let base = null;
    let rendered = null;
    return {
        name: 'import-map-chunks',
        apply: 'build',
        configResolved(config) {
            // Vite treats '' and './' as a relative base (preload entries relative to the importer).
            base = config.base === '' ? './' : config.base;
            if (!(base.startsWith('/') || base.startsWith('./'))) {
                throw new Error(`import-map-chunks: unsupported base ${config.base}`);
            }
        },
        renderChunk(code, chunk, _options, meta) {
            if (rendered?.chunks !== meta.chunks) {
                rendered = { chunks: meta.chunks, keyOf: chunkKeyer(Object.values(meta.chunks), root) };
            }
            if (chunk.isEntry) return null;
            const s = rewriteChunkReferences(code, chunk.fileName, (target) => {
                const other = meta.chunks[target];
                return other ? rendered.keyOf(other) : undefined;
            });
            return s ? { code: s.toString(), map: s.generateMap({ hires: 'boundary' }) } : null;
        },
        augmentChunkHash(chunk) {
            if (!rendered || !chunk.dynamicImports?.length) return undefined;
            return `import-map:${preloadSignature(chunk, rendered.chunks, rendered.keyOf)}`;
        },
        generateBundle: {
            order: 'post',
            handler(_options, bundle) {
                const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
                const keyOf = chunkKeyer(chunks, root);
                const keyByFile = new Map();
                const fileByKey = new Map();
                const claim = (key, fileName) => {
                    const owner = fileByKey.get(key);
                    if (owner && owner !== fileName) this.error(`import-map-chunks: ${owner} and ${fileName} share key ${key}`);
                    fileByKey.set(key, fileName);
                    keyByFile.set(fileName, key);
                };
                for (const chunk of [...chunks].sort((a, b) => a.fileName.localeCompare(b.fileName))) {
                    const key = keyOf(chunk);
                    claim(key, chunk.fileName);
                    const css = [...(chunk.viteMetadata?.importedCss ?? [])].sort();
                    css.forEach((file, index) => {
                        if (!keyByFile.has(file)) claim(`${key}${css.length > 1 ? `.${index}` : ''}.css`, file);
                    });
                }

                for (const chunk of chunks) {
                    const dir = posix.dirname(chunk.fileName);
                    const rewritten = rewritePreloadList(chunk.code, chunk.fileName, (dep) => {
                        const file = base.startsWith('.') ? posix.normalize(posix.join(dir, dep)) : dep;
                        return keyByFile.get(file);
                    }, base);
                    if (rewritten !== null) chunk.code = rewritten;
                }

                // Nothing may name a hashed script or stylesheet except the entry's own imports
                // (index.html, which names the entry, is never cached) and a file's own source map.
                const hashedFiles = new Set([...keyByFile.keys()].map((file) => posix.basename(file)).filter((name) => hashedName.test(name)));
                const used = new Set();
                for (const chunk of chunks) {
                    for (const match of chunk.code.matchAll(/__vite__r\("([^"]+)"\)|"(@c\/[^"]+)"/g)) used.add(match[1] ?? match[2]);
                    if (chunk.isEntry) continue;
                    const own = posix.basename(chunk.fileName);
                    for (const [name] of chunk.code.matchAll(/[\w.$+~-]+-[A-Za-z0-9_-]{8}\.(?:js|css)(?![\w.])/g)) {
                        if (name !== own && hashedFiles.has(name)) this.error(`import-map-chunks: ${chunk.fileName} still names ${name}`);
                    }
                }
                for (const key of used) {
                    if (!fileByKey.has(key)) this.error(`import-map-chunks: key ${key} has no file`);
                }

                const page = bundle[html];
                if (!page || page.type !== 'asset') this.error(`import-map-chunks: ${html} is not in the bundle`);
                const imports = {};
                for (const [key, file] of [...fileByKey].sort(([a], [b]) => a.localeCompare(b))) imports[key] = `${base}${file}`;
                page.source = injectImportMap(String(page.source), { imports });
            },
        },
    };
}
