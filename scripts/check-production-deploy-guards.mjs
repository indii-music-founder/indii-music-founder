import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = process.cwd();
const manifests = [];

function collectManifests(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const path = join(directory, entry.name);
    if (entry.isDirectory()) collectManifests(path);
    if (entry.isFile() && entry.name === 'package.json') manifests.push(path);
  }
}

collectManifests(root);

const guard = /^npm(?:\s+--prefix\s+\S+)?\s+run repo:assert-canonical &&/;
const deployScripts = manifests.flatMap((manifest) => {
  const { scripts = {} } = JSON.parse(readFileSync(manifest, 'utf8'));
  return Object.entries(scripts)
    .filter(([, command]) => typeof command === 'string' && /\bfirebase\s+deploy\b/.test(command))
    .map(([name, command]) => ({ manifest: relative(root, manifest) || 'package.json', name, command }));
});

const missing = deployScripts.filter(({ command }) => !guard.test(command));
if (missing.length) {
  throw new Error(`Missing canonical guards: ${missing.map(({ manifest, name }) => `${manifest}:${name}`).join(', ')}`);
}

const productionWorkflow = readFileSync(join(root, '.github/workflows/deploy.yml'), 'utf8');
if (/\b(?:firebase\s+functions:delete|gcloud\s+functions\s+delete)\b/.test(productionWorkflow)) {
  throw new Error('Ordinary production deployment must not delete Cloud Functions; use a separately reviewed migration.');
}

// ISSUE-1728: gcloud projections are not JMESPath. `[?name=='X']` silently yields an empty value.
const jmesPathProjections = productionWorkflow.split('\n').filter((line) => /--format=.*\[\?/.test(line));
if (jmesPathProjections.length) {
  throw new Error(`gcloud --format does not support JMESPath filters; use filter()/extract(): ${jmesPathProjections.map((line) => line.trim()).join(' | ')}`);
}

console.log(`Verified canonical-repository guards on ${deployScripts.length} production deploy scripts across ${manifests.length} manifests.`);
