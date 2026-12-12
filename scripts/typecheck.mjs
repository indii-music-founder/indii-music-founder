#!/usr/bin/env node
/**
 * `npm run typecheck`: type-checks every TypeScript project in the repository
 * in one parallel build with the native TypeScript 7 compiler.
 *
 * The slow way (`npm run typecheck:tsc`) runs `tsc` 5.9 over the same projects
 * one after another. This runner checks the same sources under the same
 * compiler options, with three deliberate differences:
 *
 *   1. Nothing is written into a package's real output directory. `tsc -b`
 *      emits `packages/shared/dist` and friends, which CI caches and the
 *      worker images ship. Each project here is checked through a generated
 *      config that extends the real one and redirects every output under
 *      `<package>/node_modules/.tmp/typecheck/`.
 *   2. `packages/firebase` resolves modules with `bundler`. Its real config
 *      uses `node` (node10), which TypeScript 7 removed; 5.9 in turn refuses
 *      `bundler` for a CommonJS project, so the two cannot share a setting.
 *   3. Language-service plugins are off, as they are for `tsc` on the command
 *      line, so only compiler diagnostics are reported.
 *
 * TypeScript 7 also changed three defaults (`strict` and
 * `noUncheckedSideEffectImports` are now on, `types` is now empty). Where a
 * project leaves one of them unset, its generated config pins the 5.9 default,
 * so both compilers check the project under the same rules.
 *
 * Packages that import `@indii/shared` or `@indii/video-compiler` by name read
 * their built declarations (each package's `dist`), which `npm install` builds and
 * the tsc 5.9 run rebuilt as a side effect. When one is missing (an install
 * with `--ignore-scripts`, a fresh clone), it is built first with the same
 * command `npm install` uses.
 *
 * Usage: node scripts/typecheck.mjs [--force] [--verbose] [--list]
 * CI forces recompilation unless the dedicated typecheck cache was restored.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Every project `npm run typecheck:tsc` checks, in the same order.
 *
 * `references` repeats the project's own `references` (an extending config
 * does not inherit them); scripts/typecheck.test.mjs fails if the two drift.
 * `composite` projects must emit declarations for the projects that reference
 * them, so they emit declarations only, into the scratch directory.
 * `unset` names the options in TS5_DEFAULTS the project does not set.
 */
export const PROJECTS = [
    { name: 'shared', config: 'packages/shared/tsconfig.json', composite: true },
    { name: 'video-compiler', config: 'packages/video-compiler/tsconfig.json', composite: true, references: ['shared'] },
    { name: 'main', config: 'packages/main/tsconfig.json', references: ['shared', 'video-compiler'], unset: ['types'] },
    { name: 'renderer', config: 'packages/renderer/tsconfig.json', references: ['shared'] },
    { name: 'firebase', config: 'packages/firebase/tsconfig.json', composite: true, unset: ['types'], options: { moduleResolution: 'bundler' } },
    { name: 'render-worker', config: 'packages/render-worker/tsconfig.json', composite: true, references: ['shared', 'video-compiler'] },
    { name: 'sdk', config: 'packages/sdk/tsconfig.json' },
    { name: 'admin-dashboard-app', config: 'packages/admin-dashboard/tsconfig.app.json', unset: ['strict'] },
    { name: 'admin-dashboard-node', config: 'packages/admin-dashboard/tsconfig.node.json', unset: ['strict'] },
    { name: 'firebase-tests', config: 'packages/firebase/tsconfig.test.json', unset: ['types'], options: { moduleResolution: 'bundler' } },
    { name: 'rights-session-broker', config: 'packages/rights-session-broker/tsconfig.json', unset: ['types'] },
    { name: 'rights-browser-worker', config: 'packages/rights-browser-worker/tsconfig.json', unset: ['types'] },
];

/**
 * What TypeScript 5.9 assumes for an option a project leaves unset, where
 * TypeScript 7 assumes something else. No project sets
 * `noUncheckedSideEffectImports`, so it is pinned for all of them; `unset`
 * lists the others a project leaves out. scripts/typecheck.test.mjs reads each
 * real config and fails when `unset` no longer matches it.
 */
export const TS5_DEFAULTS = {
    strict: false,
    types: ['*'],
    noUncheckedSideEffectImports: false,
};
export const ALWAYS_UNSET = ['noUncheckedSideEffectImports'];

export function pinnedDefaults(project) {
    return Object.fromEntries(
        [...ALWAYS_UNSET, ...(project.unset ?? [])].map(option => {
            if (!(option in TS5_DEFAULTS)) throw new Error(`typecheck: no TypeScript 5.9 default recorded for "${option}"`);
            return [option, TS5_DEFAULTS[option]];
        }),
    );
}

const toPosix = path => path.split(sep).join('/');

/** Where a project's generated config and its outputs live. */
export function scratchDir(project, root = REPO_ROOT) {
    return join(root, dirname(project.config), 'node_modules', '.tmp', 'typecheck', project.name);
}

export function generatedConfigPath(project, root = REPO_ROOT) {
    return join(scratchDir(project, root), 'tsconfig.json');
}

/** The config the native compiler is pointed at for one project. */
export function buildConfig(project, root = REPO_ROOT, projects = PROJECTS) {
    const dir = scratchDir(project, root);
    const relativeTo = target => {
        const path = toPosix(relative(dir, target));
        return path.startsWith('.') ? path : `./${path}`;
    };
    const outputs = project.composite
        ? { emitDeclarationOnly: true, declarationMap: false, sourceMap: false, outDir: './out' }
        : { noEmit: true, incremental: true };
    const references = (project.references ?? []).map(name => {
        const target = projects.find(candidate => candidate.name === name);
        if (!target) throw new Error(`typecheck: project "${project.name}" references unknown project "${name}"`);
        if (!target.composite) throw new Error(`typecheck: project "${project.name}" references "${name}", which is not composite`);
        return { path: relativeTo(generatedConfigPath(target, root)) };
    });
    return {
        extends: relativeTo(join(root, project.config)),
        compilerOptions: {
            ...outputs,
            tsBuildInfoFile: './tsconfig.tsbuildinfo',
            plugins: [],
            ...pinnedDefaults(project),
            ...(project.options ?? {}),
        },
        ...(references.length > 0 ? { references } : {}),
    };
}

export function writeConfigs(root = REPO_ROOT, projects = PROJECTS) {
    return projects.map(project => {
        const path = generatedConfigPath(project, root);
        const content = `${JSON.stringify(buildConfig(project, root, projects), null, 2)}\n`;
        // Rewriting an unchanged config would make every project look out of date.
        if (!existsSync(path) || readFileSync(path, 'utf8') !== content) {
            mkdirSync(dirname(path), { recursive: true });
            writeFileSync(path, content);
        }
        return path;
    });
}

function nativeCompilerCommand() {
    const require = createRequire(join(REPO_ROOT, 'package.json'));
    try {
        const manifest = require('@effect/tsgo/package.json');
        const bin = join(dirname(require.resolve('@effect/tsgo/package.json')), manifest.bin['effect-tsgo']);
        return [process.execPath, [bin, 'tsc']];
    } catch (error) {
        throw new Error(
            'typecheck: the native TypeScript compiler (@effect/tsgo) is not installed. '
            + 'Run `npm ci`, or use `npm run typecheck:tsc` for the tsc 5.9 run.',
            { cause: error },
        );
    }
}

/** Packages consumed through their built `dist` by name, and the npm script that builds each. */
export const BUILT_DEPENDENCIES = [
    { declarations: 'packages/shared/dist/index.d.ts', script: 'build:shared' },
    { declarations: 'packages/video-compiler/dist/index.d.ts', script: 'build:video-compiler' },
];

export function missingBuiltDependencies(root = REPO_ROOT, dependencies = BUILT_DEPENDENCIES) {
    return dependencies.filter(dependency => !existsSync(join(root, dependency.declarations)));
}

function buildMissingDependencies() {
    for (const { script, declarations } of missingBuiltDependencies()) {
        // --force: a build-info file left beside deleted output would otherwise report the package up to date.
        console.log(`typecheck: ${declarations} is missing; running npm run ${script}`);
        const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
        const result = spawnSync(npm, ['run', script, '--', '--force'], { cwd: REPO_ROOT, stdio: 'inherit' });
        if (result.error) throw result.error;
        if (result.status !== 0) throw new Error(`typecheck: npm run ${script} failed`);
    }
}

function main(argv) {
    if (argv.includes('--list')) {
        for (const project of PROJECTS) console.log(`${project.name}\t${project.config}`);
        return 0;
    }
    buildMissingDependencies();
    const workspaces = JSON.parse(process.env.CI_WORKSPACES || '[]');
    const allConfigs = writeConfigs();
    const selected = allConfigs.filter((_, index) =>
        workspaces.some(path => PROJECTS[index].config.startsWith(path + '/')));
    const configs = selected.length ? selected : allConfigs;
    const [command, prefix] = nativeCompilerCommand();
    const args = [...prefix, '--build', ...configs];
    // A CI runner may restore node_modules from a cache; never trust build state it did not produce.
    if (argv.includes('--force') || (process.env.CI && process.env.CI_TYPECHECK_CACHE !== 'true')) args.push('--force');
    if (argv.includes('--verbose')) args.push('--verbose');
    const started = Date.now();
    const result = spawnSync(command, args, { cwd: REPO_ROOT, stdio: 'inherit' });
    if (result.error) throw result.error;
    const seconds = ((Date.now() - started) / 1000).toFixed(1);
    const status = result.status ?? 1;
    console.log(status === 0
        ? `typecheck: ${configs.length} projects, no errors (${seconds}s)`
        : `typecheck: failed (${seconds}s)`);
    return status;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
    try {
        process.exit(main(process.argv.slice(2)));
    } catch (error) {
        console.error(error instanceof Error ? error.message : error);
        process.exit(1);
    }
}
