import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { test } from 'node:test';
import ts from 'typescript';

import { BUILT_DEPENDENCIES, buildConfig, generatedConfigPath, missingBuiltDependencies, pinnedDefaults, PROJECTS, REPO_ROOT, scratchDir, TS5_DEFAULTS } from './typecheck.mjs';

const readConfig = path => {
    const { config, error } = ts.readConfigFile(path, file => readFileSync(file, 'utf8'));
    assert.equal(error, undefined, `${path} could not be read`);
    return config;
};

/** The project a `references` entry of `fromConfig` points at, as a repo-relative config path. */
const referencedConfig = (fromConfig, referencePath) => {
    const target = resolve(dirname(join(REPO_ROOT, fromConfig)), referencePath);
    return relative(REPO_ROOT, target.endsWith('.json') ? target : join(target, 'tsconfig.json')).split('\\').join('/');
};

test('every project names a config that exists, once', () => {
    const names = PROJECTS.map(project => project.name);
    assert.equal(new Set(names).size, names.length, 'project names must be unique');
    for (const project of PROJECTS) {
        assert.ok(existsSync(join(REPO_ROOT, project.config)), `${project.config} is missing`);
    }
});

test('covers every project the tsc 5.9 run checks', () => {
    const { scripts } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    const covered = new Set(PROJECTS.map(project => dirname(project.config)));
    const built = [...scripts['typecheck:tsc'].matchAll(/tsc -b (packages\/[\w-]+)/g)].map(match => match[1]);
    const workspaces = [...scripts['typecheck:tsc'].matchAll(/npm run typecheck -w (packages\/[\w-]+)/g)].map(match => match[1]);
    assert.ok(built.length >= 8 && workspaces.length >= 2, 'typecheck:tsc no longer has the shape this test reads');
    for (const directory of [...built, ...workspaces]) {
        assert.ok(covered.has(directory), `${directory} is checked by typecheck:tsc but not by scripts/typecheck.mjs`);
    }
    assert.match(scripts['typecheck:tsc'], /typecheck:firebase-tests/);
    assert.match(scripts['typecheck:firebase-tests'], /packages\/firebase\/tsconfig\.test\.json/);
    assert.ok(PROJECTS.some(project => project.config === 'packages/firebase/tsconfig.test.json'));
});

test('each project repeats the references and composite setting of its real config', () => {
    for (const project of PROJECTS) {
        const real = readConfig(join(REPO_ROOT, project.config));
        const expected = (real.references ?? []).map(reference => referencedConfig(project.config, reference.path)).sort();
        const actual = (project.references ?? [])
            .map(name => PROJECTS.find(candidate => candidate.name === name)?.config)
            .sort();
        assert.deepEqual(actual, expected, `${project.name}: references differ from ${project.config}`);

        const parsed = ts.parseJsonConfigFileContent(real, ts.sys, dirname(join(REPO_ROOT, project.config)));
        assert.equal(Boolean(project.composite), Boolean(parsed.options.composite), `${project.name}: composite differs from ${project.config}`);
    }
});

test('a generated config extends the real one and keeps every output in its scratch directory', () => {
    for (const project of PROJECTS) {
        const dir = scratchDir(project);
        const config = buildConfig(project);
        assert.equal(resolve(dir, config.extends), join(REPO_ROOT, project.config));
        assert.match(dir, /node_modules[\\/]\.tmp[\\/]typecheck/);

        const { compilerOptions } = config;
        assert.deepEqual(compilerOptions.plugins, []);
        for (const key of ['outDir', 'tsBuildInfoFile']) {
            if (compilerOptions[key] === undefined) continue;
            const target = resolve(dir, compilerOptions[key]);
            const inside = relative(dir, target);
            assert.ok(!inside.startsWith('..') && !isAbsolute(inside), `${project.name}: ${key} leaves the scratch directory`);
        }
        if (project.composite) {
            assert.equal(compilerOptions.emitDeclarationOnly, true);
            assert.equal(compilerOptions.outDir, './out');
            assert.equal(compilerOptions.noEmit, undefined);
        } else {
            assert.equal(compilerOptions.noEmit, true);
            assert.equal(compilerOptions.outDir, undefined);
        }
        for (const reference of config.references ?? []) {
            const target = resolve(dir, reference.path);
            assert.ok(PROJECTS.some(candidate => generatedConfigPath(candidate) === target), `${project.name}: reference leaves the generated graph`);
        }
    }
});

test('only the firebase projects change a compiler option, and only module resolution', () => {
    for (const project of PROJECTS) {
        if (project.config.startsWith('packages/firebase/')) {
            assert.deepEqual(project.options, { moduleResolution: 'bundler' });
        } else {
            assert.equal(project.options, undefined, `${project.name} must check under its real compiler options`);
        }
    }
});

test('pins the TypeScript 5.9 default for exactly the changed-default options a project leaves unset', () => {
    for (const project of PROJECTS) {
        const real = readConfig(join(REPO_ROOT, project.config));
        const { options } = ts.parseJsonConfigFileContent(real, ts.sys, dirname(join(REPO_ROOT, project.config)));
        const unset = Object.keys(TS5_DEFAULTS).filter(option => options[option] === undefined).sort();
        const pinned = pinnedDefaults(project);
        assert.deepEqual(
            Object.keys(pinned).sort(),
            unset,
            `${project.name}: ${project.config} leaves [${unset}] unset, but scripts/typecheck.mjs pins [${Object.keys(pinned).sort()}]`,
        );
        const { compilerOptions } = buildConfig(project);
        for (const option of unset) assert.deepEqual(compilerOptions[option], TS5_DEFAULTS[option]);
    }
    assert.throws(() => pinnedDefaults({ name: 'x', unset: ['target'] }), /no TypeScript 5\.9 default/);
});

test('refuses a reference to an unknown or non-composite project', () => {
    const projects = [
        { name: 'library', config: 'packages/library/tsconfig.json' },
        { name: 'app', config: 'packages/app/tsconfig.json', references: ['library'] },
        { name: 'orphan', config: 'packages/orphan/tsconfig.json', references: ['missing'] },
    ];
    assert.throws(() => buildConfig(projects[1], '/repo', projects), /not composite/);
    assert.throws(() => buildConfig(projects[2], '/repo', projects), /unknown project "missing"/);
});

test('builds the declarations of a package consumed by name only when they are missing', () => {
    const { scripts } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
    for (const { script } of BUILT_DEPENDENCIES) assert.ok(scripts[script], `package.json has no "${script}" script`);
    for (const { declarations } of BUILT_DEPENDENCIES) {
        const manifest = JSON.parse(readFileSync(join(REPO_ROOT, dirname(dirname(declarations)), 'package.json'), 'utf8'));
        assert.equal(manifest.types, `dist/${declarations.split('/dist/')[1]}`, `${declarations} is not the package's declared types entry`);
    }
    const missing = missingBuiltDependencies('/nonexistent-root');
    assert.deepEqual(missing.map(d => d.script), BUILT_DEPENDENCIES.map(d => d.script));
    assert.deepEqual(missingBuiltDependencies(REPO_ROOT, [{ declarations: 'package.json', script: 'x' }]), []);
});
