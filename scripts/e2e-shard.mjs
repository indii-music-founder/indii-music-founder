#!/usr/bin/env node
/**
 * Splits the structural Playwright suite across CI shards by recorded run time.
 *
 *   node scripts/e2e-shard.mjs <index> <total> [workers]
 *     Prints the spec files shard <index> (1-based) of <total> runs on <workers>
 *     Playwright workers (default 2), one per line,
 *     as patterns for the Playwright command line (which reads each argument as a
 *     regular expression over the file path, so `v1.spec.ts` would also match
 *     `v10.spec.ts`): dots escaped, anchored at the end. The file list comes from
 *     `npm run test:e2e -- --list`, so a shard runs exactly what
 *     `npm run test:e2e` would select, and every selected file is in exactly one shard.
 *
 *   node scripts/e2e-shard.mjs --update <playwright-json-report>...
 *     Updates e2e/shard-durations.json from the JSON reports of one run: each file's
 *     time becomes the mean of its recorded time and this run's, so older runs weigh
 *     half as much at every update. One run alone misleads: between two green runs
 *     single files took 30-40 s more or less (a slow runner, a cold dev-server
 *     compile), and a split fitted to one run put 136 s on one shard and 41 s on
 *     another in the next. Files the run did not report are dropped. After making a
 *     file's tests faster, delete its entry first, so the run's time stands alone.
 *     Every CI e2e shard
 *     uploads one as the artifact e2e-timings-<shard>, so from a green run:
 *       gh run download <run-id> -p 'e2e-timings-*' -D /tmp/e2e-timings
 *       node scripts/e2e-shard.mjs --update $(find /tmp/e2e-timings -name '*.json')
 *     Locally: `npm run test:e2e -- --reporter=json > report.json`.
 *
 * Playwright's own `--shard` splits by test count, so one shard drew the 4-minute
 * onboarding journey and the 2-minute Boardroom scenario while another drew
 * one-second checks. Files are assigned longest first, each to the shard that would
 * then finish soonest, simulating how Playwright hands files to its workers in path
 * order (so a long file is not placed where it would start late). A file with no
 * recorded time counts as its number of tests times the median recorded time per test.
 */
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DURATIONS_PATH = path.join(root, 'e2e', 'shard-durations.json');

/** Each spec file (relative to the repo root) with its number of selected tests, from a Playwright JSON report. */
export function testsPerFile(report) {
    const counts = new Map();
    const visit = (suite) => {
        for (const spec of suite.specs ?? []) {
            const file = path.posix.join('e2e', spec.file);
            counts.set(file, (counts.get(file) ?? 0) + spec.tests.length);
        }
        for (const child of suite.suites ?? []) visit(child);
    };
    for (const suite of report.suites ?? []) visit(suite);
    return counts;
}

/**
 * Seconds each spec file took in a Playwright JSON report (last attempt of each test).
 * Skipped tests count too: one that calls test.skip() after loading the page has run
 * for as long as that took (campaign, marketplace and social do ~10 s each).
 */
export function secondsPerFile(report) {
    const seconds = new Map();
    const visit = (suite) => {
        for (const spec of suite.specs ?? []) {
            const file = path.posix.join('e2e', spec.file);
            for (const test of spec.tests) {
                const last = test.results.at(-1);
                if (!last) continue;
                seconds.set(file, (seconds.get(file) ?? 0) + last.duration / 1000);
            }
        }
        for (const child of suite.suites ?? []) visit(child);
    };
    for (const suite of report.suites ?? []) visit(suite);
    return seconds;
}

/**
 * The recorded times after one more run: each file reported by the run gets the mean
 * of its recorded seconds and the run's (the run's alone if it had none); files the
 * run did not report are dropped, as no longer selected. Seconds rounded to 0.1.
 * @param {{ files?: Record<string, number> }} previous the current shard-durations.json
 * @param {Map<string, number>} seconds the run's seconds per file
 * @param {Map<string, number>} counts the run's tests per file
 */
export function blendRecorded(previous, seconds, counts) {
    const files = {};
    for (const [file, runSeconds] of seconds) {
        const before = previous.files?.[file];
        const blended = before === undefined ? runSeconds : (before + runSeconds) / 2;
        files[file] = Math.round(blended * 10) / 10;
    }
    const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
    return { files: sorted(files), testsPerFile: sorted(Object.fromEntries(counts)) };
}

/**
 * Seconds a shard takes on `workers` Playwright workers. Playwright hands spec files
 * out in path order, each to the first free worker; the tests of a parallel-mode file
 * go out one at a time. A long file late in the order therefore starts late.
 * @param {{ file: string, seconds: number, tests: number, parallel: boolean }[]} units
 */
export function shardSeconds(units, workers) {
    const free = Array.from({ length: workers }, () => 0);
    const ordered = [...units].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
    for (const unit of ordered) {
        const jobs = unit.parallel && unit.tests > 1
            ? Array.from({ length: unit.tests }, () => unit.seconds / unit.tests)
            : [unit.seconds];
        for (const job of jobs) {
            const worker = free.indexOf(Math.min(...free));
            free[worker] += job;
        }
    }
    return Math.max(0, ...free);
}

/**
 * Splits files across `total` shards of `workers` Playwright workers each: longest
 * file first, each to the shard that would then finish soonest (shardSeconds), the
 * smaller total breaking ties, then the earlier shard.
 * @param {Map<string, number>} testCounts selected tests per file
 * @param {{ files: Record<string, number>, testsPerFile?: Record<string, number> }} recorded
 * @param {number} total shards
 * @param {{ workers?: number, parallelFiles?: Set<string> }} [options]
 *   parallelFiles: files whose tests run in parallel mode (test.describe.configure)
 * @returns {string[][]} files per shard, shard 1 first
 */
export function assignShards(testCounts, recorded, total, { workers = 2, parallelFiles = new Set() } = {}) {
    const perTest = Object.entries(recorded.files)
        .filter(([file]) => (recorded.testsPerFile?.[file] ?? 0) > 0)
        .map(([file, seconds]) => seconds / recorded.testsPerFile[file])
        .sort((a, b) => a - b);
    const medianPerTest = perTest.length > 0 ? perTest[Math.floor(perTest.length / 2)] : 5;
    const weighted = [...testCounts.entries()]
        .map(([file, count]) => ({
            file,
            seconds: recorded.files[file] ?? count * medianPerTest,
            tests: count,
            parallel: parallelFiles.has(file),
        }))
        .sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file));
    const shards = Array.from({ length: total }, () => ({ units: [], seconds: 0 }));
    for (const unit of weighted) {
        let target = null;
        let targetFinish = Infinity;
        for (const shard of shards) {
            const finish = shardSeconds([...shard.units, unit], workers);
            if (finish < targetFinish || (finish === targetFinish && shard.seconds < target.seconds)) {
                target = shard;
                targetFinish = finish;
            }
        }
        target.units.push(unit);
        target.seconds += unit.seconds;
    }
    return shards.map((shard) => shard.units.map((unit) => unit.file).sort());
}

/** Spec files (relative to the repo root) that put their tests in parallel mode. */
function filesInParallelMode(files) {
    return new Set(files.filter((file) =>
        /describe\.configure\(\s*\{[^}]*mode:\s*['"]parallel['"]/.test(readFileSync(path.join(root, file), 'utf8'))));
}

/** A Playwright command-line filter that matches this one file (relative to the repo root) and no other. */
export function exactFilePattern(file) {
    return `${file.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`;
}

function listSelectedTests() {
    const listed = spawnSync('npm', ['run', '-s', 'test:e2e', '--', '--list', '--reporter=json'], {
        cwd: root,
        encoding: 'utf8',
        maxBuffer: 64 * 1024 * 1024,
        env: { ...process.env, FORCE_COLOR: '0' },
    });
    if (listed.status !== 0) {
        process.stderr.write(listed.stderr);
        throw new Error(`Listing the e2e suite failed (exit ${listed.status}).`);
    }
    return testsPerFile(JSON.parse(listed.stdout.slice(listed.stdout.indexOf('{'))));
}

function main(argv) {
    if (argv[0] === '--update') {
        const seconds = new Map();
        const counts = new Map();
        for (const reportPath of argv.slice(1)) {
            const report = JSON.parse(readFileSync(reportPath, 'utf8'));
            for (const [file, s] of secondsPerFile(report)) seconds.set(file, (seconds.get(file) ?? 0) + s);
            for (const [file, count] of testsPerFile(report)) counts.set(file, (counts.get(file) ?? 0) + count);
        }
        const previous = JSON.parse(readFileSync(DURATIONS_PATH, 'utf8'));
        const recorded = blendRecorded(previous, seconds, counts);
        writeFileSync(DURATIONS_PATH, `${JSON.stringify(recorded, null, 2)}\n`);
        console.log(`Recorded ${seconds.size} spec files in ${path.relative(root, DURATIONS_PATH)}.`);
        return;
    }
    const index = Number(argv[0]);
    const total = Number(argv[1]);
    const workers = Number(argv[2] ?? 2);
    if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total
        || !Number.isInteger(workers) || workers < 1) {
        throw new Error('Usage: node scripts/e2e-shard.mjs <index> <total> [workers, default 2]');
    }
    const recorded = JSON.parse(readFileSync(DURATIONS_PATH, 'utf8'));
    const selected = listSelectedTests();
    const parallelFiles = filesInParallelMode([...selected.keys()]);
    const files = assignShards(selected, recorded, total, { workers, parallelFiles })[index - 1];
    console.log(files.map(exactFilePattern).join('\n'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2));
}
