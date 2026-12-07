import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assignShards, blendRecorded, exactFilePattern, secondsPerFile, shardSeconds, testsPerFile } from './e2e-shard.mjs';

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

test('every selected file goes to exactly one shard; on one worker, longest first to the least-loaded shard', () => {
    const counts = new Map([['e2e/long.spec.ts', 1], ['e2e/mid.spec.ts', 3], ['e2e/s1.spec.ts', 2], ['e2e/s2.spec.ts', 2], ['e2e/new.spec.ts', 2]]);
    const recorded = {
        files: { 'e2e/long.spec.ts': 100, 'e2e/mid.spec.ts': 60, 'e2e/s1.spec.ts': 20, 'e2e/s2.spec.ts': 20, 'e2e/gone.spec.ts': 500 },
        testsPerFile: { 'e2e/long.spec.ts': 1, 'e2e/mid.spec.ts': 3, 'e2e/s1.spec.ts': 2, 'e2e/s2.spec.ts': 2, 'e2e/gone.spec.ts': 1 },
    };
    const shards = assignShards(counts, recorded, 2, { workers: 1 });
    assert.deepEqual(shards.flat().sort(), [...counts.keys()].sort());
    // long 100 → 1; mid 60 → 2; new (unrecorded: 2 tests × the 20 s median per test) 40 → 2;
    // s1 20 → 1 (100 = 100, the earlier shard wins a tie); s2 20 → 2.
    assert.deepEqual(shards, [['e2e/long.spec.ts', 'e2e/s1.spec.ts'], ['e2e/mid.spec.ts', 'e2e/new.spec.ts', 'e2e/s2.spec.ts']]);
});

test('a shard runs files in path order, each to the first free worker', () => {
    const unit = (file, seconds, tests = 1, parallel = false) => ({ file, seconds, tests, parallel });
    // a (10) and b (10) start together; z (100) waits for the first free worker: 10 + 100.
    assert.equal(shardSeconds([unit('e2e/z.spec.ts', 100), unit('e2e/a.spec.ts', 10), unit('e2e/b.spec.ts', 10)], 2), 110);
    // z first in path order starts at once; a and b run on the other worker.
    assert.equal(shardSeconds([unit('e2e/a-z.spec.ts', 100), unit('e2e/b.spec.ts', 10), unit('e2e/c.spec.ts', 10)], 2), 100);
    // A parallel-mode file's tests go to both workers.
    assert.equal(shardSeconds([unit('e2e/p.spec.ts', 100, 4, true)], 2), 50);
    assert.equal(shardSeconds([unit('e2e/p.spec.ts', 100, 4, false)], 2), 100);
    assert.equal(shardSeconds([], 2), 0);
});

test('on two workers, a long file is not placed behind files that would delay its start', () => {
    const counts = new Map([['e2e/z-long.spec.ts', 1], ['e2e/a.spec.ts', 1], ['e2e/b.spec.ts', 1], ['e2e/c.spec.ts', 1]]);
    const recorded = {
        files: { 'e2e/z-long.spec.ts': 100, 'e2e/a.spec.ts': 60, 'e2e/b.spec.ts': 50, 'e2e/c.spec.ts': 40 },
        testsPerFile: { 'e2e/z-long.spec.ts': 1, 'e2e/a.spec.ts': 1, 'e2e/b.spec.ts': 1, 'e2e/c.spec.ts': 1 },
    };
    const shards = assignShards(counts, recorded, 2);
    // z-long 100 -> 1. a 60 -> 2 (finishes at 60, not 100). b 50 -> 2 (a and b in parallel: 60).
    // c 40 -> 1: in shard 1 it starts with z-long (100); in shard 2 it waits for b (90).
    // Shard 2 finishes sooner (90 < 100), so c goes there.
    assert.deepEqual(shards, [['e2e/z-long.spec.ts'], ['e2e/a.spec.ts', 'e2e/b.spec.ts', 'e2e/c.spec.ts']]);
    const parallel = assignShards(new Map([['e2e/p.spec.ts', 4], ['e2e/q.spec.ts', 1]]),
        { files: { 'e2e/p.spec.ts': 100, 'e2e/q.spec.ts': 50 }, testsPerFile: { 'e2e/p.spec.ts': 4, 'e2e/q.spec.ts': 1 } },
        1, { parallelFiles: new Set(['e2e/p.spec.ts']) });
    assert.deepEqual(parallel, [['e2e/p.spec.ts', 'e2e/q.spec.ts']]);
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

test('an update takes the mean of the recorded and the new run, keeps new files, drops unreported ones', () => {
    const previous = { files: { 'e2e/a.spec.ts': 40, 'e2e/gone.spec.ts': 12 }, testsPerFile: { 'e2e/a.spec.ts': 2, 'e2e/gone.spec.ts': 1 } };
    const seconds = new Map([['e2e/b.spec.ts', 7.25], ['e2e/a.spec.ts', 70]]);
    const counts = new Map([['e2e/b.spec.ts', 1], ['e2e/a.spec.ts', 3]]);
    assert.deepEqual(blendRecorded(previous, seconds, counts), {
        files: { 'e2e/a.spec.ts': 55, 'e2e/b.spec.ts': 7.3 },
        testsPerFile: { 'e2e/a.spec.ts': 3, 'e2e/b.spec.ts': 1 },
    });
    assert.deepEqual(Object.keys(blendRecorded(previous, seconds, counts).files), ['e2e/a.spec.ts', 'e2e/b.spec.ts']);
});
