#!/usr/bin/env node
/**
 * Splits the structural Playwright suite across CI shards by recorded run time.
 *
 *   node scripts/e2e-shard.mjs <index> <total>
 *     Prints the spec files shard <index> (1-based) of <total> runs, one per line,
 *     as patterns for the Playwright command line (which reads each argument as a
 *     regular expression over the file path, so `v1.spec.ts` would also match
 *     `v10.spec.ts`): dots escaped, anchored at the end. The file list comes from
 *     `npm run test:e2e -- --list`, so a shard runs exactly what
 *     `npm run test:e2e` would select, and every selected file is in exactly one shard.
 *
 *   node scripts/e2e-shard.mjs --update <playwright-json-report>...
 *     Rewrites e2e/shard-durations.json from JSON reports. Every CI e2e shard
 *     uploads one as the artifact e2e-timings-<shard>, so from a green run:
 *       gh run download <run-id> -p 'e2e-timings-*' -D /tmp/e2e-timings
 *       node scripts/e2e-shard.mjs --update $(find /tmp/e2e-timings -name '*.json')
 *     Locally: `npm run test:e2e -- --reporter=json > report.json`.
 *
 * Playwright's own `--shard` splits by test count, so one shard drew the 4-minute
 * onboarding journey and the 2-minute Boardroom scenario while another drew
 * one-second checks. Files are assigned longest first, each to the shard with the
 * least time so far. A file with no recorded time counts as its number of tests
 * times the median recorded time per test.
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
 * Splits files across `total` shards, longest first, each to the least-loaded shard.
 * @param {Map<string, number>} testCounts selected tests per file
 * @param {{ files: Record<string, number>, testsPerFile?: Record<string, number> }} recorded
 * @returns {string[][]} files per shard, shard 1 first
 */
export function assignShards(testCounts, recorded, total) {
    const perTest = Object.entries(recorded.files)
        .filter(([file]) => (recorded.testsPerFile?.[file] ?? 0) > 0)
        .map(([file, seconds]) => seconds / recorded.testsPerFile[file])
        .sort((a, b) => a - b);
    const medianPerTest = perTest.length > 0 ? perTest[Math.floor(perTest.length / 2)] : 5;
    const weighted = [...testCounts.entries()]
        .map(([file, count]) => ({ file, seconds: recorded.files[file] ?? count * medianPerTest }))
        .sort((a, b) => b.seconds - a.seconds || a.file.localeCompare(b.file));
    const shards = Array.from({ length: total }, () => ({ seconds: 0, files: [] }));
    for (const { file, seconds } of weighted) {
        let target = shards[0];
        for (const shard of shards) if (shard.seconds < target.seconds) target = shard;
        target.files.push(file);
        target.seconds += seconds;
    }
    return shards.map((shard) => shard.files.sort());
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
        const files = {};
        const counts = {};
        for (const reportPath of argv.slice(1)) {
            const report = JSON.parse(readFileSync(reportPath, 'utf8'));
            for (const [file, seconds] of secondsPerFile(report)) files[file] = (files[file] ?? 0) + seconds;
            for (const [file, count] of testsPerFile(report)) counts[file] = (counts[file] ?? 0) + count;
        }
        const sorted = (record) => Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b)));
        const rounded = Object.fromEntries(Object.entries(files).map(([file, s]) => [file, Math.round(s * 10) / 10]));
        writeFileSync(DURATIONS_PATH, `${JSON.stringify({ files: sorted(rounded), testsPerFile: sorted(counts) }, null, 2)}\n`);
        console.log(`Recorded ${Object.keys(files).length} spec files in ${path.relative(root, DURATIONS_PATH)}.`);
        return;
    }
    const index = Number(argv[0]);
    const total = Number(argv[1]);
    if (!Number.isInteger(index) || !Number.isInteger(total) || index < 1 || index > total) {
        throw new Error('Usage: node scripts/e2e-shard.mjs <index> <total>');
    }
    const recorded = JSON.parse(readFileSync(DURATIONS_PATH, 'utf8'));
    const files = assignShards(listSelectedTests(), recorded, total)[index - 1];
    console.log(files.map(exactFilePattern).join('\n'));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    main(process.argv.slice(2));
}
