import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { scope } from './ci-scope.mjs';

const { packages } = JSON.parse(readFileSync(new URL('../package-lock.json', import.meta.url)));
test('docs and ignored metadata skip heavy jobs', () => {
    assert.equal(scope(['docs/index.html', '.gitignore', 'packages/sdk/README.md'], packages).code, false);
});
test('isolated workspaces skip desktop packaging and browser shards', () => {
    for (const name of ['sdk', 'admin-dashboard', 'render-worker', 'rights-session-broker']) {
        const result = scope([`packages/${name}/src/index.ts`], packages);
        assert.deepEqual(result.workspaces, [`packages/${name}`]);
        assert.equal(result.desktop || result.browser, false);
    }
});
test('shared code reaches dependent applications', () => {
    const result = scope(['packages/shared/src/index.ts'], packages);
    assert.ok(result.browser && result.desktop && result.workspaces.includes('packages/render-worker'));
});
test('renames retain the old path and root changes fail open', () => {
    assert.ok(scope(['docs/a.md', 'packages/main/a.ts'], packages).desktop);
    for (const files of [null, ['package-lock.json'], ['unknown/file']]) {
        const result = scope(files, packages);
        assert.ok(result.browser && result.desktop && result.shared);
    }
});
