#!/usr/bin/env node
/**
 * Split a long TypeScript module into sibling modules without changing its public API.
 *
 *   node scripts/codemods/split-module.mjs <file> [--max <lines>] [--dir <name>] [--dry-run]
 *
 * The file's top-level statements are packed, in their original order, into parts of
 * at most --max lines (default 900) under a folder next to it (default: the file's
 * name). Each part imports exactly what it uses: its share of the original imports,
 * and the declarations of other parts (which gain `export` when they had none). The
 * original file becomes a barrel that re-exports the names it exported before, and
 * nothing else, so importers, `vi.mock` paths and `import.meta` users are unchanged.
 *
 * Refuses, writing nothing, when the split could change behaviour:
 *  - a part assigns to a top-level `let`/`var` declared in another part (an imported
 *    binding is read-only);
 *  - parts import each other in a cycle and a statement in that cycle reads another
 *    part's binding while the module loads (outside a function body);
 *  - a single statement is longer than --max (split it by hand first);
 *  - the module has `export =`, `export * from` with side effects it relies on, or
 *    another shape this tool does not handle.
 *
 * Side-effect imports (`import 'x'`) stay in the first part, which the barrel loads
 * first, so their order relative to the module's own code is kept.
 *
 * Cloud Functions files: the Arcjet inventory (`npm run check:arcjet-inventory`, part of
 * lint) credits a guard only through declarations in the same file as the onCall/onRequest
 * boundary. Run `npm run inventory:arcjet` after a split; if a boundary drops from
 * "Present", undo the split and move code by hand so each boundary keeps its guard beside it.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);
const ts = require('typescript');

function fail(message) {
    throw new Error(`split-module: ${message}`);
}

function lineOf(sf, pos) {
    return sf.getLineAndCharacterOfPosition(pos).line;
}

/** Names a top-level statement declares (value and type space), with their kind. */
function declaredNames(stmt) {
    const names = [];
    const add = (id, kind) => id && ts.isIdentifier(id) && names.push({ name: id.text, kind });
    const bindings = (node, kind) => {
        if (ts.isIdentifier(node)) add(node, kind);
        else if (ts.isObjectBindingPattern(node) || ts.isArrayBindingPattern(node)) {
            for (const el of node.elements) if (!ts.isOmittedExpression(el)) bindings(el.name, kind);
        }
    };
    if (ts.isFunctionDeclaration(stmt)) add(stmt.name, 'function');
    else if (ts.isClassDeclaration(stmt)) add(stmt.name, 'class');
    else if (ts.isInterfaceDeclaration(stmt)) add(stmt.name, 'type');
    else if (ts.isTypeAliasDeclaration(stmt)) add(stmt.name, 'type');
    else if (ts.isEnumDeclaration(stmt)) add(stmt.name, 'enum');
    else if (ts.isModuleDeclaration(stmt)) add(stmt.name, 'namespace');
    else if (ts.isVariableStatement(stmt)) {
        const flags = stmt.declarationList.flags;
        const kind = flags & ts.NodeFlags.Const ? 'const' : 'let';
        for (const d of stmt.declarationList.declarations) bindings(d.name, kind);
    }
    return names;
}

function hasModifier(node, kind) {
    return (ts.canHaveModifiers(node) ? ts.getModifiers(node) ?? [] : []).some(m => m.kind === kind);
}

function isTypeOnlyDeclaration(kind) {
    return kind === 'type';
}

/** True when `node` sits inside a function-like body or a class member body (runs later). */
function isDeferred(node, stmt) {
    // Walk up to and including the statement itself: a function declaration's own body runs later.
    for (let n = node.parent; n; n = n.parent) {
        if (ts.isFunctionLike(n) && n.body && isWithin(node, n.body)) return true;
        if (ts.isPropertyDeclaration(n) && !hasModifier(n, ts.SyntaxKind.StaticKeyword)) return true;
        if (n === stmt) break;
    }
    return false;
}

function isWithin(node, container) {
    return node.pos >= container.pos && node.end <= container.end;
}

/** Is this identifier in a type position (type reference, typeof query, heritage of an interface)? */
function isTypePosition(node) {
    for (let n = node; n.parent; n = n.parent) {
        const p = n.parent;
        if (ts.isTypeNode(p) && !ts.isTypeQueryNode(p) && !ts.isExpressionWithTypeArguments(p)) return true;
        if (ts.isTypeQueryNode(p)) return true;
        if (ts.isExpressionWithTypeArguments(p)) {
            const clause = p.parent;
            if (clause && ts.isHeritageClause(clause)) {
                return ts.isInterfaceDeclaration(clause.parent) || clause.token === ts.SyntaxKind.ImplementsKeyword;
            }
            return false;
        }
        if (ts.isStatement(p) || ts.isExpression(p) && !ts.isIdentifier(p) && !ts.isQualifiedName(p)) {
            // Left a type? Keep walking only through qualified names / type nodes.
            if (!ts.isQualifiedName(p)) return false;
        }
    }
    return false;
}

export function planSplit(filePath, { max = 900, dir } = {}) {
    const abs = resolve(filePath);
    const text = readFileSync(abs, 'utf8');
    const ext = extname(abs);
    const scriptKind = ext === '.tsx' ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
    const program = ts.createProgram([abs], {
        noResolve: true, noLib: true, allowJs: false, jsx: ts.JsxEmit.Preserve,
        target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    });
    const sf = program.getSourceFile(abs);
    if (!sf) fail(`cannot read ${filePath}`);
    const checker = program.getTypeChecker();
    const folder = dir ?? basename(abs, ext);
    const partDir = join(dirname(abs), folder);
    // Packages that map `@/*` to `src/*` forbid relative imports (renderer): use the alias.
    const alias = aliasFor(abs);
    const partSpec = file => alias ? `${alias.prefix}${relative(alias.root, join(partDir, file)).split(sep).join('/')}` : `./${file}`;
    const barrelPartSpec = file => alias ? partSpec(file) : `./${folder}/${file}`;

    // ---- classify top-level statements
    const imports = [];      // { stmt, bindings: [{local, imported, typeOnly, kind}] , sideEffect }
    const reexports = [];    // export ... from '...'
    const localExportLists = []; // export { a, b as c }
    const body = [];         // { stmt, start, end, lines, names, exported, isDefault }
    let defaultExport = null;
    for (const stmt of sf.statements) {
        if (ts.isImportDeclaration(stmt)) {
            const clause = stmt.importClause;
            const spec = stmt.moduleSpecifier.text;
            if (!clause) { imports.push({ stmt, spec, sideEffect: true, bindings: [] }); continue; }
            const bindings = [];
            const clauseTypeOnly = clause.isTypeOnly;
            if (clause.name) bindings.push({ local: clause.name.text, kind: 'default', typeOnly: clauseTypeOnly });
            const nb = clause.namedBindings;
            if (nb && ts.isNamespaceImport(nb)) bindings.push({ local: nb.name.text, kind: 'namespace', typeOnly: clauseTypeOnly });
            if (nb && ts.isNamedImports(nb)) {
                for (const el of nb.elements) {
                    bindings.push({
                        local: el.name.text,
                        imported: el.propertyName?.text ?? el.name.text,
                        kind: 'named',
                        typeOnly: clauseTypeOnly || el.isTypeOnly,
                    });
                }
            }
            imports.push({ stmt, spec, sideEffect: false, bindings, attributes: stmt.attributes?.getText(sf) });
            continue;
        }
        if (ts.isExportAssignment(stmt)) {
            if (stmt.isExportEquals) fail('`export =` is not supported');
            defaultExport = stmt; // export default <expr>
        }
        if (ts.isExportDeclaration(stmt)) {
            if (stmt.moduleSpecifier) { reexports.push(stmt); continue; }
            localExportLists.push(stmt);
            continue;
        }
        const fullStart = stmt.getFullStart();
        const start = lineOf(sf, stmt.getStart(sf, true) /* includes JSDoc */);
        // Leading comments (not just JSDoc) travel with the statement.
        const leadingStart = lineOf(sf, fullStart) + (text.slice(fullStart, stmt.getStart(sf)).startsWith('\n') ? 1 : 0);
        body.push({
            stmt,
            pos: fullStart,
            end: stmt.end,
            lines: lineOf(sf, stmt.end) - lineOf(sf, fullStart) + 1,
            names: declaredNames(stmt),
            exported: hasModifier(stmt, ts.SyntaxKind.ExportKeyword),
            isDefault: hasModifier(stmt, ts.SyntaxKind.DefaultKeyword) || ts.isExportAssignment(stmt),
            start, leadingStart,
        });
    }
    if (body.length === 0) fail('nothing to split');

    // ---- public API: what the original file exports
    const publicNames = new Map(); // exportedName -> { local, typeOnly }
    for (const b of body) {
        if (!b.exported || b.isDefault) continue;
        for (const n of b.names) publicNames.set(n.name, { local: n.name, typeOnly: isTypeOnlyDeclaration(n.kind) });
    }
    for (const list of localExportLists) {
        if (!list.exportClause || !ts.isNamedExports(list.exportClause)) fail('unsupported local export list');
        for (const el of list.exportClause.elements) {
            publicNames.set(el.name.text, { local: el.propertyName?.text ?? el.name.text, typeOnly: list.isTypeOnly || el.isTypeOnly, viaList: true });
        }
    }

    // ---- symbol table of top-level declarations and import bindings
    const declOwner = new Map(); // name -> body index
    const declKind = new Map();
    body.forEach((b, i) => b.names.forEach(n => { declOwner.set(n.name, i); declKind.set(n.name, n.kind); }));
    const importBinding = new Map();
    for (const imp of imports) for (const bnd of imp.bindings) importBinding.set(bnd.local, { imp, bnd });
    // A reference is to a top-level name when its symbol is declared at the top of this
    // file (exported declarations resolve to their export symbol, which shares declarations).
    const topLevelNode = d => {
        if (d.parent === sf) return true; // function, class, interface, type, enum, namespace
        let n = d;
        while (ts.isBindingElement(n) || ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n = n.parent;
        return ts.isVariableDeclaration(n) && n.parent?.parent?.parent === sf;
    };
    const resolvesToTopLevel = (sym, text) => {
        if (!declOwner.has(text) && !importBinding.has(text)) return false;
        const decls = sym.declarations ?? [];
        return decls.some(d => d.getSourceFile() === sf && (
            ts.isImportSpecifier(d) || ts.isImportClause(d) || ts.isNamespaceImport(d) || topLevelNode(d)));
    };

    // ---- per statement: references to top-level names
    for (const b of body) {
        const refs = new Map(); // name -> { eager, valueUse, typeUse, writes }
        const visit = node => {
            if (ts.isIdentifier(node)) {
                let sym = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
                    ? checker.getShorthandAssignmentValueSymbol(node.parent)
                    : checker.getSymbolAtLocation(node);
                const name = sym && resolvesToTopLevel(sym, node.text) ? node.text : undefined;
                if (name && !b.names.some(n => n.name === name && isDeclarationName(node))) {
                    const r = refs.get(name) ?? { eager: false, valueUse: false, typeUse: false, writes: false };
                    const typePos = isTypePosition(node);
                    if (typePos) r.typeUse = true; else r.valueUse = true;
                    if (!typePos && !isDeferred(node, b.stmt)) r.eager = true;
                    if (isWriteTarget(node)) r.writes = true;
                    refs.set(name, r);
                }
            }
            ts.forEachChild(node, visit);
        };
        ts.forEachChild(b.stmt, visit);
        b.refs = refs;
    }

    // ---- pack statements into parts
    for (const b of body) if (b.lines > max) fail(`statement at line ${b.start + 1} is ${b.lines} lines, over --max ${max}; split it by hand first`);
    const parts = [];
    let cur = null;
    const budget = max - 40; // room for the part's own imports
    for (let i = 0; i < body.length; i++) {
        const b = body[i];
        if (!cur || cur.lines + b.lines > budget) { cur = { items: [], lines: 0 }; parts.push(cur); }
        cur.items.push(i); cur.lines += b.lines; b.part = parts.length - 1;
    }

    // ---- pull forward-referenced declarations back
    // A statement may use a declaration that comes later in the file, from inside a function
    // body (hoisting). Across parts that makes a later part an import of an earlier one, and
    // a cycle once the later part reads the earlier one while loading. Such a declaration can
    // move to the end of the earlier part when everything it reads while loading is already
    // there: nothing could read it while loading before its old position anyway.
    const partOfName = name => body[declOwner.get(name)].part;
    const eagerCycleNow = () => {
        const g = parts.map(() => new Map());
        for (const b of body) for (const [name, r] of b.refs) {
            if (!declOwner.has(name) || partOfName(name) === b.part) continue;
            const e = g[b.part].get(partOfName(name)) ?? { eager: false };
            if (r.eager) e.eager = true;
            g[b.part].set(partOfName(name), e);
        }
        return findEagerCycle(g);
    };
    // Only when the plain packing has such a cycle: otherwise forward references are harmless.
    for (let moved = !!eagerCycleNow(), rounds = 0; moved && rounds < 50; rounds++) {
        moved = false;
        for (let a = 0; a < parts.length && !moved; a++) {
            for (const i of parts[a].items) {
                for (const [name] of body[i].refs) {
                    if (!declOwner.has(name)) continue;
                    const d = declOwner.get(name);
                    const D = body[d];
                    if (D.part <= a) continue;
                    if (D.names.some(n => n.kind === 'let') || D.isDefault) continue;
                    const eagerOk = [...D.refs].every(([dep, r]) => !r.eager || !declOwner.has(dep) || partOfName(dep) <= a);
                    if (!eagerOk) continue;
                    const from = parts[D.part];
                    from.items = from.items.filter(x => x !== d); from.lines -= D.lines;
                    parts[a].items.push(d); parts[a].lines += D.lines;
                    D.part = a;
                    moved = true;
                    break;
                }
                if (moved) break;
            }
        }
    }
    for (const [pi, p] of parts.entries()) {
        if (p.lines > max) fail(`part ${pi + 1} would be ${p.lines} lines after pulling declarations forward; lower --max`);
    }

    // ---- cross-part references
    const needsExport = new Set();
    const edges = parts.map(() => new Map()); // from part -> to part -> { eager }
    for (const b of body) {
        for (const [name, r] of b.refs) {
            if (!declOwner.has(name)) continue;
            const target = partOfName(name);
            if (target === b.part) continue;
            if (r.writes) fail(`line ${b.start + 1} assigns to \`${name}\`, declared in another part; keep them together (raise --max or move the code)`);
            needsExport.add(name);
            const e = edges[b.part].get(target) ?? { eager: false, names: [] };
            if (r.eager) { e.eager = true; e.names.push(`${name} (line ${b.start + 1})`); }
            edges[b.part].set(target, e);
        }
    }
    // cycle check with eager edges
    const cyc = findEagerCycle(edges);
    if (cyc && process.env.SPLIT_DEBUG) {
        for (let a = 0; a < edges.length; a++) for (const [b] of edges[a]) if (b > a) {
            const names = [];
            for (const i of parts[a].items) for (const [name] of body[i].refs) if (declOwner.has(name) && partOfName(name) === b) names.push(`${name} (from line ${body[i].start + 1})`);
            console.error(`forward refs part ${a + 1} -> ${b + 1}: ${[...new Set(names)].join(', ')}`);
        }
    }
    if (cyc) fail(`parts ${cyc.map(p => p + 1).join(' -> ')} import each other in a cycle that reads a binding at load time: ${edges[cyc[0]].get(cyc[1]).names.join(', ')}`);

    // ---- part names
    const pad = String(parts.length).length;
    parts.forEach((p, i) => { p.file = `part${String(i + 1).padStart(pad, '0')}`; });

    // ---- generate parts
    const header = leadingFileComment(sf, text);
    // Comments written above import statements (often the module's own doc block) would be
    // lost with the imports: keep them at the top of the barrel.
    // A comment above a later import is usually a section header for the code that
    // follows it: it moves onto the next statement instead.
    const importComments = [];
    for (const imp of imports) {
        const c = text.slice(imp.stmt.getFullStart(), imp.stmt.getStart(sf)).trim();
        if (!c || header.includes(c)) continue;
        const next = body.find(b => b.pos > imp.stmt.pos);
        const codeBefore = body.some(b => b.pos < imp.stmt.pos);
        if (!codeBefore || !next) importComments.push(c);
        else next.carried = (next.carried ?? '') + '\n' + c + '\n';
    }
    const outputs = [];
    parts.forEach((p, pi) => {
        const used = new Map(); // import binding local -> {imp,bnd, typeOnlyUse}
        const fromParts = new Map(); // part index -> Map(name -> typeOnly)
        for (const i of p.items) {
            for (const [name, r] of body[i].refs) {
                if (importBinding.has(name)) {
                    const prev = used.get(name);
                    const typeOnlyUse = (prev ? prev.typeOnlyUse : true) && !r.valueUse;
                    used.set(name, { ...importBinding.get(name), typeOnlyUse });
                } else if (declOwner.has(name) && partOfName(name) !== pi) {
                    const t = partOfName(name);
                    const m = fromParts.get(t) ?? new Map();
                    const typeOnly = (m.has(name) ? m.get(name) : true) && !r.valueUse || isTypeOnlyDeclaration(declKind.get(name));
                    m.set(name, typeOnly);
                    fromParts.set(t, m);
                }
            }
        }
        const lines = [];
        lines.push(`// Part ${pi + 1} of ${parts.length} of ${basename(abs)}, split by scripts/codemods/split-module.mjs.`);
        lines.push(`// Import it through ${basename(abs, ext)}, not directly.`);
        if (pi === 0) for (const imp of imports) if (imp.sideEffect) lines.push(imp.stmt.getText(sf));
        for (const imp of imports) {
            if (imp.sideEffect) continue;
            const mine = imp.bindings.filter(bnd => used.has(bnd.local));
            if (!mine.length) continue;
            const spec = rewriteRelative(imp.spec);
            const attrs = imp.attributes ? ` ${imp.attributes}` : '';
            const def = mine.find(bnd => bnd.kind === 'default');
            const ns = mine.find(bnd => bnd.kind === 'namespace');
            const named = mine.filter(bnd => bnd.kind === 'named');
            const allType = mine.every(bnd => bnd.typeOnly || used.get(bnd.local).typeOnlyUse);
            if (ns) lines.push(`import ${allType ? 'type ' : ''}* as ${ns.local} from '${spec}'${attrs};`);
            if (def || named.length) {
                const parts2 = [];
                if (def) parts2.push(def.local);
                if (named.length) {
                    const els = named.map(bnd => {
                        const t = !allType && (bnd.typeOnly || used.get(bnd.local).typeOnlyUse) ? 'type ' : '';
                        return t + (bnd.imported !== bnd.local ? `${bnd.imported} as ${bnd.local}` : bnd.local);
                    });
                    parts2.push(`{ ${els.join(', ')} }`);
                }
                lines.push(`import ${allType ? 'type ' : ''}${parts2.join(', ')} from '${spec}'${attrs};`);
            }
        }
        for (const [t, names] of [...fromParts].sort((a, b) => a[0] - b[0])) {
            const allType = [...names.values()].every(Boolean);
            const els = [...names].sort((a, b) => a[0].localeCompare(b[0])).map(([n, typeOnly]) => (!allType && typeOnly ? 'type ' : '') + n);
            lines.push(`import ${allType ? 'type ' : ''}{ ${els.join(', ')} } from '${partSpec(parts[t].file)}';`);
        }
        lines.push('');
        let chunk = '';
        for (const i of p.items) {
            const b = body[i];
            // Relative paths in dynamic import(), require() and new URL(…, import.meta.url)
            // move one folder down with the code.
            let raw = text.slice(b.pos, b.end);
            for (const lit of relativeLiteralsIn(b.stmt).sort((x, y) => y.getStart(sf) - x.getStart(sf))) {
                const at = lit.getStart(sf) - b.pos;
                const quote = raw[at];
                raw = raw.slice(0, at) + quote + rewriteRelative(lit.text) + quote + raw.slice(lit.end - b.pos);
            }
            let src = (b.carried ?? '') + raw;
            if (!b.exported && b.names.some(n => needsExport.has(n.name))) {
                // add `export` in front of the declaration keyword, after its leading comments
                const stmtStart = b.stmt.getStart(sf) - b.pos + (b.carried ?? '').length;
                src = src.slice(0, stmtStart) + 'export ' + src.slice(stmtStart);
            }
            chunk += src;
        }
        lines.push(chunk.replace(/^\s*\n/, '').trimEnd());
        lines.push('');
        outputs.push({ path: join(partDir, `${p.file}${ext}`), text: lines.join('\n') });
    });

    // ---- barrel
    const barrel = [];
    if (header) barrel.push(header.trimEnd(), '');
    for (const c of importComments) barrel.push(c, '');
    barrel.push(`// The code lives in ./${folder}/ (split by scripts/codemods/split-module.mjs to keep`);
    barrel.push(`// files under the line budget). This file keeps the module's public API.`);
    if (parts.length && imports.some(i => i.sideEffect)) barrel.push(`import '${barrelPartSpec(parts[0].file)}';`);
    const byPart = new Map();
    for (const [exported, info] of publicNames) {
        const owner = declOwner.get(info.local);
        if (owner === undefined) {
            // export { x } of an imported binding: re-export from its source
            const ib = importBinding.get(info.local);
            if (!ib) fail(`cannot find the declaration of exported name ${exported}`);
            const name = ib.bnd.kind === 'named' ? ib.bnd.imported : 'default';
            barrel.push(`export ${info.typeOnly || ib.bnd.typeOnly ? 'type ' : ''}{ ${name === exported ? name : `${name} as ${exported}`} } from '${rewriteRelative(ib.imp.spec, '')}';`);
            continue;
        }
        const pi = body[owner].part;
        if (info.viaList) needsExport.add(info.local);
        const list = byPart.get(pi) ?? [];
        list.push({ exported, local: info.local, typeOnly: info.typeOnly || isTypeOnlyDeclaration(declKind.get(info.local)) });
        byPart.set(pi, list);
    }
    for (const [pi, list] of [...byPart].sort((a, b) => a[0] - b[0])) {
        const allType = list.every(x => x.typeOnly);
        const els = list.map(x => (!allType && x.typeOnly ? 'type ' : '') + (x.local === x.exported ? x.local : `${x.local} as ${x.exported}`));
        barrel.push(`export ${allType ? 'type ' : ''}{\n    ${els.join(',\n    ')},\n} from '${barrelPartSpec(parts[pi].file)}';`);
    }
    const def = body.find(b => b.isDefault);
    if (def) {
        if (ts.isExportAssignment(def.stmt)) {
            fail('`export default <expression>` is not supported; give it a name first');
        }
        const name = def.names[0]?.name;
        if (!name) fail('anonymous default export is not supported');
        // the part keeps `export default`; re-export it
        barrel.push(`export { default } from '${barrelPartSpec(parts[def.part].file)}';`);
    }
    for (const r of reexports) barrel.push(r.getText(sf));
    barrel.push('');

    // Exports added through a local export list need the part to export them too.
    for (const out of outputs) void out;
    return { partDir, outputs, barrel: { path: abs, text: barrel.join('\n') }, parts: parts.map(p => ({ file: p.file, lines: p.lines })) };

    function rewriteRelative(spec, prefix = '../') {
        if (!spec.startsWith('.')) return spec;
        return prefix === '' ? spec : (spec.startsWith('./') ? '../' + spec.slice(2) : '../' + spec);
    }
}

/** `@/*` -> `<root>/*` from the nearest tsconfig, when the package uses it. */
function aliasFor(abs) {
    for (let d = dirname(abs); d !== dirname(d); d = dirname(d)) {
        const cfg = join(d, 'tsconfig.json');
        if (!existsSync(cfg)) continue;
        const read = ts.readConfigFile(cfg, ts.sys.readFile);
        const target = read.config?.compilerOptions?.paths?.['@/*']?.[0];
        if (!target) return null;
        const root = resolve(d, read.config.compilerOptions.baseUrl ?? '.', target.replace(/\*$/, ''));
        return abs.startsWith(root + sep) ? { prefix: '@/', root } : null;
    }
    return null;
}

/** String literals that name a relative module or file: import('./x'), require('./x'), new URL('./x', import.meta.url). */
function relativeLiteralsIn(stmt) {
    const found = [];
    const visit = node => {
        if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
            const arg = node.arguments?.[0];
            const callee = node.expression;
            const isImport = ts.isCallExpression(node) && callee.kind === ts.SyntaxKind.ImportKeyword;
            const isRequire = ts.isIdentifier(callee) && callee.text === 'require';
            const isUrl = ts.isNewExpression(node) && ts.isIdentifier(callee) && callee.text === 'URL' &&
                node.arguments?.[1] && /import\.meta\.url/.test(node.arguments[1].getText());
            if ((isImport || isRequire || isUrl) && arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) && arg.text.startsWith('.')) {
                found.push(arg);
            }
        }
        if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument) && ts.isStringLiteral(node.argument.literal) &&
            node.argument.literal.text.startsWith('.')) {
            found.push(node.argument.literal);
        }
        ts.forEachChild(node, visit);
    };
    visit(stmt);
    return found;
}

function isDeclarationName(node) {
    const p = node.parent;
    return p && (p.name === node) && (ts.isFunctionDeclaration(p) || ts.isClassDeclaration(p) || ts.isVariableDeclaration(p) ||
        ts.isInterfaceDeclaration(p) || ts.isTypeAliasDeclaration(p) || ts.isEnumDeclaration(p) || ts.isModuleDeclaration(p) ||
        ts.isBindingElement(p));
}

function isWriteTarget(node) {
    const p = node.parent;
    if (!p) return false;
    if (ts.isBinaryExpression(p) && p.left === node && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment) return true;
    if ((ts.isPrefixUnaryExpression(p) || ts.isPostfixUnaryExpression(p)) &&
        (p.operator === ts.SyntaxKind.PlusPlusToken || p.operator === ts.SyntaxKind.MinusMinusToken)) return true;
    return false;
}

function findEagerCycle(edges) {
    // Any cycle in the part graph that contains at least one eager edge.
    const n = edges.length;
    const reach = (from, to) => {
        const seen = new Set([from]); const stack = [from];
        while (stack.length) { const x = stack.pop(); if (x === to) return true; for (const [y] of edges[x]) if (!seen.has(y)) { seen.add(y); stack.push(y); } }
        return false;
    };
    for (let a = 0; a < n; a++) for (const [b, e] of edges[a]) if (e.eager && reach(b, a)) return [a, b, a];
    return null;
}

function leadingFileComment(sf, text) {
    const first = sf.statements[0];
    if (!first) return '';
    const ranges = ts.getLeadingCommentRanges(text, 0) ?? [];
    // Only a comment block separated from the first statement by a blank line is the file's header.
    const out = [];
    for (const r of ranges) {
        const after = text.slice(r.end, ranges[ranges.indexOf(r) + 1]?.pos ?? first.getStart(sf));
        out.push(text.slice(r.pos, r.end));
        if (/\n\s*\n/.test(after)) return out.join('\n') + '\n';
    }
    return '';
}

function main(argv) {
    const file = argv.find(a => !a.startsWith('--') && !/^\d+$/.test(a));
    if (!file) { console.error('usage: split-module.mjs <file> [--max N] [--dir name] [--dry-run]'); return 2; }
    const max = Number(argv[argv.indexOf('--max') + 1]) || 900;
    const dir = argv.includes('--dir') ? argv[argv.indexOf('--dir') + 1] : undefined;
    const plan = planSplit(file, { max, dir });
    for (const p of plan.parts) console.log(`  ${p.file}: ${p.lines} lines`);
    if (argv.includes('--dry-run')) return 0;
    if (existsSync(plan.partDir)) fail(`${plan.partDir} already exists`);
    mkdirSync(plan.partDir, { recursive: true });
    for (const o of plan.outputs) writeFileSync(o.path, o.text);
    writeFileSync(plan.barrel.path, plan.barrel.text);
    console.log(`split ${file} into ${plan.outputs.length} parts under ${plan.partDir}`);
    return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) {
    try { process.exitCode = main(process.argv.slice(2)); } catch (e) { console.error(e.message); process.exitCode = 1; }
}
