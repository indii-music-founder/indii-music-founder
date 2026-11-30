import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const QUOTA = 'Quota exceeded for total allowable CPU per project per region.';

// Structural test of the retry decision. `gcloud` is a local stand-in, so this
// proves the control flow only, not Cloud Run behaviour.
function run(outcomes, { previousMessage = 'Deploying revision succeeded' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'worker-deploy-'));
  const state = join(dir, 'state.json');
  writeFileSync(state, JSON.stringify({ outcomes, deploys: [], revision: 0, messages: { 'rev-0': previousMessage } }));
  writeFileSync(join(dir, 'gcloud'), `#!/usr/bin/env node
const fs = require('node:fs');
const file = ${JSON.stringify(state)};
const s = JSON.parse(fs.readFileSync(file, 'utf8'));
const a = process.argv.slice(2);
let code = 0;
if (a[1] === 'deploy') {
  const outcome = s.outcomes[s.deploys.length] ?? 'ok';
  s.deploys.push(a);
  if (outcome !== 'build-failed') {
    s.revision += 1;
    s.messages['rev-' + s.revision] = outcome;
  }
  code = outcome === 'ok' ? 0 : 1;
} else if (a[1] === 'services') {
  console.log('rev-' + s.revision);
} else if (a[1] === 'revisions') {
  console.log(s.messages[a[3]] ?? '');
}
fs.writeFileSync(file, JSON.stringify(s));
process.exit(code);
`);
  chmodSync(join(dir, 'gcloud'), 0o755);
  try {
    const result = spawnSync('bash', [join(import.meta.dirname, 'deploy-cloud-run-worker.sh'), 'engine-dsp', '--cpu', '2', '--update-env-vars', 'A=1,B=two words'], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, WORKER_QUOTA_BACKOFF_SECONDS: '0' },
    });
    return { ...result, deploys: JSON.parse(readFileSync(state, 'utf8')).deploys };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('deploys once and passes the flags through unchanged', () => {
  const r = run(['ok']);
  assert.equal(r.status, 0);
  assert.equal(r.deploys.length, 1);
  assert.deepEqual(r.deploys[0], ['run', 'deploy', 'engine-dsp', '--project', 'indii-music-founder', '--region', 'us-central1', '--cpu', '2', '--update-env-vars', 'A=1,B=two words', '--quiet']);
});

test('retries a CPU quota refusal until it deploys', () => {
  const r = run([QUOTA, QUOTA, 'ok']);
  assert.equal(r.status, 0);
  assert.equal(r.deploys.length, 3);
});

test('fails after three quota refusals', () => {
  const r = run([QUOTA, QUOTA, QUOTA, 'ok']);
  assert.equal(r.status, 1);
  assert.equal(r.deploys.length, 3);
  assert.match(r.stdout, /still refused for regional CPU quota/);
});

test('does not retry a container that fails to start', () => {
  const r = run(['The user-provided container failed to start.', 'ok']);
  assert.equal(r.status, 1);
  assert.equal(r.deploys.length, 1);
  assert.match(r.stdout, /container failed to start/);
});

test('does not mistake an earlier refusal for a build failure', () => {
  const r = run(['build-failed', 'ok'], { previousMessage: QUOTA });
  assert.equal(r.status, 1);
  assert.equal(r.deploys.length, 1);
});
