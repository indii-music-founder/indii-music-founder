// A GitHub Actions cache is found only when both its `path` list and its `key` match the ones
// it was saved with, so the copies of each in the workflows and composite actions must agree.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import YAML from 'yaml';

const read = (file) => YAML.parse(readFileSync(new URL(`../${file}`, import.meta.url), 'utf8'));
const nodeDeps = read('.github/actions/node-deps/action.yml');
const saveLean = read('.github/actions/save-lean-deps/action.yml');
const deploy = read('.github/workflows/deploy.yml');
const build = read('.github/workflows/build.yml');

const cacheOf = (step) => ({ path: step.with.path.trim(), key: step.with.key });
const stepNamed = (steps, name) => {
    const step = steps.find((entry) => entry.name === name);
    assert.ok(step, `step "${name}" not found`);
    return step;
};

test('the full node_modules cache has the same path and key in deploy.yml and node-deps', () => {
    const saved = cacheOf(stepNamed(deploy.jobs.setup.steps, 'Cache node_modules'));
    const restored = cacheOf(stepNamed(nodeDeps.runs.steps, 'Restore node_modules cache'));
    assert.deepEqual(restored, saved);
});

test('the cache without native binaries has the same path and key wherever it is saved or restored', () => {
    const restored = cacheOf(stepNamed(nodeDeps.runs.steps, 'Restore node_modules cache without native binaries'));
    const looked = cacheOf(stepNamed(saveLean.runs.steps, 'Look for the cache without native binaries'));
    const saved = cacheOf(stepNamed(saveLean.runs.steps, 'Save the cache without native binaries'));
    assert.deepEqual(looked, restored);
    assert.deepEqual(saved, restored);
    const full = cacheOf(stepNamed(deploy.jobs.setup.steps, 'Cache node_modules'));
    assert.equal(restored.path, full.path, 'same folders as the full cache');
    assert.notEqual(restored.key, full.key, 'a key of its own, or it would be read as the full cache');
    // save-lean-deps runs after node_modules is restored, when `**/package-lock.json` alone would
    // also hash the lockfiles inside node_modules and give a key no restore ever asks for.
    assert.ok(restored.key.includes("'!**/node_modules/**'"), 'the key must not hash lockfiles inside node_modules');
});

test('the Playwright browser cache has the same path and key in build.yml and deploy.yml', () => {
    const saved = cacheOf(stepNamed(deploy.jobs['e2e-staging'].steps, 'Cache Playwright browsers'));
    const restored = cacheOf(stepNamed(build.jobs['e2e-and-integration'].steps, 'Restore Playwright browsers'));
    assert.deepEqual(restored, saved);
    // Both run after node_modules is restored, where any `**` pattern walks the whole tree (8-12 s
    // per job, even with node_modules excluded). The root lockfile pins Playwright's browsers.
    assert.equal(restored.key, "playwright-chromium-${{ hashFiles('package-lock.json') }}");
    const branchSave = stepNamed(build.jobs['e2e-and-integration'].steps, 'Save Playwright browsers');
    assert.equal(branchSave.with.path.trim(), restored.path);
    assert.equal(branchSave.with.key, '${{ steps.playwright-cache.outputs.cache-primary-key }}');
});

test('the native binaries are out of node_modules while that cache is saved, and back afterwards', () => {
    // actions/cache ignores a `!` exclusion below a folder it saves: with exclusions alone the
    // "smaller" cache was 1,027 MB against 1,008 MB for the full one.
    const steps = saveLean.runs.steps;
    const index = (name) => steps.indexOf(stepNamed(steps, name));
    const save = stepNamed(steps, 'Save the cache without native binaries');
    assert.doesNotMatch(save.with.path, /^\s*!/m, 'exclusions below a saved folder do nothing');
    const out = stepNamed(steps, 'Move the native binaries out of node_modules');
    const back = stepNamed(steps, 'Put the native binaries back');
    assert.ok(index(out.name) < index(save.name) && index(save.name) < index(back.name));
    const folders = (run) => run.match(/node_modules\/[\w./-]+/g).filter((folder) => !folder.includes('$')).sort();
    assert.deepEqual(folders(back.run), folders(out.run), 'every folder moved out is moved back');
    assert.ok(folders(out.run).includes('node_modules/electron/dist'));
    assert.match(back.if, /always\(\)/, 'put back even when the save fails');
    assert.equal(out.if, save.if);
    const kept = restored.path.split('\n').filter((line) => !line.startsWith('!'));
    assert.deepEqual(kept, full.path.split('\n'), 'same folders as the full cache, minus the excluded binaries');
    assert.ok(restored.path.includes('!node_modules/electron/dist'));
});

test('main saves the cache without native binaries', () => {
    assert.ok(deploy.jobs.setup.steps.some((step) => step.uses === './.github/actions/save-lean-deps'));
});

test('only jobs that never run the native binaries restore the cache without them', () => {
    const lean = Object.entries(build.jobs)
        .filter(([, job]) => (job.steps ?? []).some((step) => step.uses === './.github/actions/node-deps'
            && step.with?.['native-binaries'] === 'false'))
        .map(([name]) => name)
        .sort();
    assert.deepEqual(lean, ['e2e-and-integration', 'lint-and-format', 'typecheck']);
});

test('the pull-request packaging config is electron-builder.json without the renderer output', () => {
    const require = createRequire(import.meta.url);
    const base = require('../electron-builder.json');
    const verify = require('../electron-builder.verify.cjs');
    assert.deepEqual({ ...verify, files: base.files }, base);
    assert.deepEqual(verify.files, [...base.files, '!dist/renderer/**']);
});
