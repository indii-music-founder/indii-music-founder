/**
 * Keeps script file names stable across releases (ISSUE-1796).
 *
 * Scripts are cached by name for a year (`firebase.json`), so after a deploy a
 * browser downloads only the scripts whose names changed. Rollup puts the names
 * of the chunks a chunk imports into that chunk, so its own name changes when
 * any of them does. The entry chunk names `bootStudio`, which leads to every
 * lazy screen, so its name changes with every change to any screen. Any chunk
 * that imports from the entry therefore changes name with every release too:
 * when `utils/logger.ts` lived in the entry, 236 chunks imported it from there
 * and a one-word change in one screen renamed 486 of 618 files.
 *
 * `startupModuleMatcher` puts the app code the entry imports into its own chunk,
 * and `noChunkImportsEntry` fails the build if any chunk imports an entry chunk.
 */

const SCRIPT = /\.(?:[cm]?[jt]sx?)$/;

/**
 * Returns `(id, meta) => boolean` for Rollup's `manualChunks(id, meta)`: true for
 * app modules (not node_modules, not styles or virtual modules) that the entry
 * module reaches through static imports, other than the entry itself.
 *
 * @param {string} entrySuffix path suffix of the entry module, e.g. `packages/renderer/src/main.tsx`
 */
export function startupModuleMatcher(entrySuffix) {
    const normalise = (id) => id.replace(/\\/g, '/');
    let reached = null;
    const collect = ({ getModuleIds, getModuleInfo }) => {
        const set = new Set();
        const entryId = [...getModuleIds()].find((id) => normalise(id).endsWith(entrySuffix));
        if (!entryId) return set;
        const queue = [...(getModuleInfo(entryId)?.importedIds ?? [])];
        while (queue.length) {
            const id = queue.pop();
            if (set.has(id) || id === entryId) continue;
            set.add(id);
            queue.push(...(getModuleInfo(id)?.importedIds ?? []));
        }
        return set;
    };
    return (id, meta) => {
        const path = normalise(id);
        if (id.startsWith('\0') || path.includes('/node_modules/') || !SCRIPT.test(path)) return false;
        reached ??= collect(meta);
        return reached.has(id);
    };
}

/** Rollup/Vite plugin: the build fails if any chunk imports an entry chunk. */
export function noChunkImportsEntry() {
    return {
        name: 'no-chunk-imports-entry',
        generateBundle(_options, bundle) {
            const offenders = entryImporters(bundle);
            if (offenders.length) {
                this.error(
                    `ISSUE-1796: ${offenders.length} chunk(s) import the entry chunk, so their names `
                    + `change on every release: ${offenders.slice(0, 5).join(', ')}. Move the shared `
                    + `module out of the entry (see scripts/stable-chunks.mjs).`,
                );
            }
        },
    };
}

/** Names of chunks that import (statically or dynamically) an entry chunk. */
export function entryImporters(bundle) {
    const chunks = Object.values(bundle).filter((item) => item.type === 'chunk');
    const entries = new Set(chunks.filter((chunk) => chunk.isEntry).map((chunk) => chunk.fileName));
    return chunks
        .filter((chunk) => [...chunk.imports, ...(chunk.dynamicImports ?? [])].some((name) => entries.has(name)))
        .map((chunk) => chunk.fileName);
}
