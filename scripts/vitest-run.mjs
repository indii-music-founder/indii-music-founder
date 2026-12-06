#!/usr/bin/env node
/**
 * `npm test` entry point.
 *
 * Watch mode, coverage runs and anything else are passed straight to Vitest.
 * A one-off run (`npm test -- --run …`, CI) runs in two passes:
 *
 * 1. Every file, in worker processes reused from file to file
 *    (vitest.recycling-runner.ts). This is what makes the suite ~5x faster.
 * 2. Only if some files failed: those files again, each in a fresh process
 *    (`isolate: true`), the way the suite used to run everything.
 *
 * The run's result is the second pass's. A real failure fails both passes; a
 * file that fails only after another file ran in the same process is a leak
 * between test files, not a product bug, and is listed so it can be fixed.
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const vitestBin = path.join(root, 'node_modules', 'vitest', 'vitest.mjs');
const args = process.argv.slice(2);

const runVitest = (vitestArgs, env = {}) =>
    spawnSync(process.execPath, [vitestBin, ...vitestArgs], {
        cwd: root,
        stdio: 'inherit',
        env: { ...process.env, ...env },
    }).status ?? 1;

const isOneOffRun = args.includes('--run') || args[0] === 'run';
const twoPass = isOneOffRun && !args.some((arg) => arg === '--coverage' || arg.startsWith('--coverage.'));
if (!twoPass) process.exit(runVitest(args));

// Flags whose value is the next argument, so it is not mistaken for a file filter.
const VALUED_FLAGS = new Set([
    '--shard', '--project', '--reporter', '--config', '-c', '--outputFile', '--testNamePattern', '-t',
    '--maxWorkers', '--testTimeout', '--hookTimeout', '--bail', '--environment', '--pool', '--root', '-r',
    '--dir', '--mode', '--exclude', '--retry', '--sequence.seed', '--teardownTimeout',
]);
const flagName = (arg) => arg.split('=')[0];

const filters = [];
const flags = [];
for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === 'run' && i === 0) continue;
    if (arg.startsWith('-')) {
        flags.push(arg);
        if (!arg.includes('=') && VALUED_FLAGS.has(arg) && i + 1 < args.length) flags.push(args[++i]);
    } else {
        filters.push(arg);
    }
}

// Pass 1 must see every file: no early stop, and a JSON report to read back.
const pass1Flags = [];
for (let i = 0; i < flags.length; i++) {
    const name = flagName(flags[i]);
    const takesNext = !flags[i].includes('=') && VALUED_FLAGS.has(name);
    if (name === '--bail') {
        if (takesNext) i++;
        continue;
    }
    pass1Flags.push(flags[i]);
    if (takesNext) pass1Flags.push(flags[++i]);
}
const hasReporter = pass1Flags.some((arg) => flagName(arg) === '--reporter');
const reportDir = mkdtempSync(path.join(tmpdir(), 'indii-vitest-'));
const reportFile = path.join(reportDir, 'pass1.json');

let failedFiles;
try {
    const status = runVitest([
        'run',
        ...filters,
        ...pass1Flags,
        ...(hasReporter ? [] : ['--reporter=default']),
        '--reporter=json',
        `--outputFile.json=${reportFile}`,
    ]);
    let report;
    try {
        report = JSON.parse(readFileSync(reportFile, 'utf8'));
    } catch {
        console.error('\n[vitest-run] The shared-worker pass wrote no report; its result stands.');
        process.exit(status || 1);
    }
    failedFiles = report.testResults
        .filter((file) => file.status === 'failed')
        .map((file) => path.relative(root, file.name));
    if (status === 0 || failedFiles.length === 0) process.exit(status);
} finally {
    rmSync(reportDir, { recursive: true, force: true });
}

console.log(`\n[vitest-run] ${failedFiles.length} file(s) failed in shared workers. Running each again in a fresh worker:`);
for (const file of failedFiles) console.log(`  ${file}`);
console.log('');

const pass2Flags = flags.filter((arg, i) => {
    const previous = flags[i - 1];
    // Each failed file is named directly, so the shard split no longer applies.
    if (flagName(arg) === '--shard') return false;
    if (previous === '--shard') return false;
    return true;
});
const status = runVitest(['run', ...failedFiles, ...pass2Flags], { VITEST_ISOLATE: '1' });
if (status === 0) {
    console.log('\n[vitest-run] All of them pass in a fresh worker: they fail only after another test file ran in the');
    console.log('same process, which means some file leaks state. The run passes; the list above shows where to look.');
}
process.exit(status);
