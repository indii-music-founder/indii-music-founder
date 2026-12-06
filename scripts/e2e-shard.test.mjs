import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignShards, exactFilePattern, secondsPerFile, testsPerFile } from './e2e-shard.mjs';

const report = {
    suites: [{
        specs: [
            { file: 'a.spec.ts', tests: [{ status: 'expected', results: [{ duration: 4000 }] }] },
            { file: 'a.spec.ts', tests: [{ status: 'flaky', results: [{ duration: 9000 }, { duration: 2000 }] }] },
        ],
        suites: [{
            specs: [
                { file: 'b.spec.ts', tests: [{ status: 'skipped', results: [] }] },
                { file: 'c.spec.ts', tests: [{ status: 'skipped', results: [{ duration: 11000 }] }] },
            ],
        }],
    }],
};

test('reads tests and seconds per file from a Playwright JSON report', () => {
    assert.deepEqual([...testsPerFile(report)], [['e2e/a.spec.ts', 2], ['e2e/b.spec.ts', 1], ['e2e/c.spec.ts', 1]]);
    // The last attempt counts. A test skipped before it starts takes no time; one that
    // skips itself after loading the page (test.skip() in its body) takes as long as it ran.
    assert.deepEqual([...secondsPerFile(report)], [['e2e/a.spec.ts', 6], ['e2e/c.spec.ts', 11]]);
});

test('every selected file goes to exactly one shard, longest first to the least-loaded shard', () => {
    const counts = new Map([['e2e/long.spec.ts', 1], ['e2e/mid.spec.ts', 3], ['e2e/s1.spec.ts', 2], ['e2e/s2.spec.ts', 2], ['e2e/new.spec.ts', 2]]);
    const recorded = {
        files: { 'e2e/long.spec.ts': 100, 'e2e/mid.spec.ts': 60, 'e2e/s1.spec.ts': 20, 'e2e/s2.spec.ts': 20, 'e2e/gone.spec.ts': 500 },
        testsPerFile: { 'e2e/long.spec.ts': 1, 'e2e/mid.spec.ts': 3, 'e2e/s1.spec.ts': 2, 'e2e/s2.spec.ts': 2, 'e2e/gone.spec.ts': 1 },
    };
    const shards = assignShards(counts, recorded, 2);
    assert.deepEqual(shards.flat().sort(), [...counts.keys()].sort());
    // long 100 → 1; mid 60 → 2; new (unrecorded: 2 tests × the 20 s median per test) 40 → 2;
    // s1 20 → 1 (100 = 100, the earlier shard wins a tie); s2 20 → 2.
    assert.deepEqual(shards, [['e2e/long.spec.ts', 'e2e/s1.spec.ts'], ['e2e/mid.spec.ts', 'e2e/new.spec.ts', 'e2e/s2.spec.ts']]);
});

test('more shards than files leaves the extra shards empty', () => {
    const shards = assignShards(new Map([['e2e/only.spec.ts', 1]]), { files: {}, testsPerFile: {} }, 3);
    assert.deepEqual(shards, [['e2e/only.spec.ts'], [], []]);
});

test('a file pattern matches its own file only', () => {
    const pattern = new RegExp(exactFilePattern('e2e/mega-stress-test-v1.spec.ts'));
    assert.match('/repo/e2e/mega-stress-test-v1.spec.ts', pattern);
    assert.doesNotMatch('/repo/e2e/mega-stress-test-v10.spec.ts', pattern);
    assert.doesNotMatch('/repo/e2e/mega-stress-test-v1xspec.ts', pattern);
});
