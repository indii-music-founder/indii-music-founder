// ISSUE-1796: run with `node --test scripts/importmap-csp.test.mjs` (part of `npm run check:stable-chunks`).
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { importMapHash, missingHash, patchConfigText } from './importmap-csp.mjs';

const policy = "default-src 'self'; script-src 'self' 'unsafe-eval' https://maps.googleapis.com; style-src 'self'";
const config = (studio, landing = policy) => `{
  "hosting": [
    { "target": "landing", "headers": [ { "source": "**", "headers": [ { "key": "Content-Security-Policy", "value": ${JSON.stringify(landing)} } ] } ] },
    {
      "target": "app",
      "headers": [
        { "source": "**", "headers": [ { "key": "Content-Security-Policy", "value": ${JSON.stringify(studio)} } ] },
        { "source": "/creative", "headers": [ { "key": "Content-Security-Policy", "value": ${JSON.stringify(studio)} } ] }
      ],
      "rewrites": [ { "function": { "functionId": "sdkApi" }, "source": "/api/**" } ]
    }
  ]
}
`;
const page = (map) => `<head><meta charset="UTF-8">\n    <script type="importmap">${map}</script></head>`;

test('the hash covers the import map text exactly', () => {
    const hash = importMapHash(page('{"imports":{}}'));
    assert.match(hash, /^'sha256-[A-Za-z0-9+/]{43}='$/);
    assert.notEqual(importMapHash(page('{"imports":{"@c/a":"/assets/a.js"}}')), hash);
    assert.throws(() => importMapHash('<head></head>'), /no import map/);
});

test('every Studio script-src gets the hash after self; the landing page and formatting are untouched', () => {
    const raw = config(policy);
    const out = patchConfigText(raw, "'sha256-NEW='");
    const parsed = JSON.parse(out);
    for (const rule of parsed.hosting[1].headers) {
        assert.match(rule.headers[0].value, /script-src 'self' 'sha256-NEW=' 'unsafe-eval' https:\/\/maps\.googleapis\.com;/);
    }
    assert.equal(parsed.hosting[0].headers[0].headers[0].value, policy);
    assert.ok(out.includes('"function": { "functionId": "sdkApi" }'));
    assert.deepEqual(missingHash(parsed, "'sha256-NEW='"), []);
    assert.equal(missingHash(JSON.parse(raw), "'sha256-NEW='").length, 2);
});

test('a later build replaces the earlier hash instead of piling up', () => {
    const once = patchConfigText(config(policy), "'sha256-OLD='");
    const twice = patchConfigText(once, "'sha256-NEW='");
    assert.ok(!twice.includes('OLD'));
    assert.equal(patchConfigText(twice, "'sha256-NEW='"), twice);
});

test('the hosted entry rewrite makes import map files root-based', () => {
    const dir = mkdtempSync(join(tmpdir(), 'importmap-'));
    const html = join(dir, 'index.html');
    writeFileSync(html, `<head><meta charset="UTF-8">
    <script type="importmap">{"imports":{"@c/a":"./assets/a-AAAAAAAA.js","@c/b.css":"./assets/b-BBBBBBBB.css"}}</script>
    <script type="module" crossorigin src="./assets/index-CCCCCCCC.js"></script>
    <script src="./bootstrap.js" defer></script></head>`);
    const script = fileURLToPath(new URL('./normalize-hosted-entry-assets.mjs', import.meta.url));
    execFileSync(process.execPath, [script, html]);
    const out = readFileSync(html, 'utf8');
    assert.ok(out.includes('{"imports":{"@c/a":"/assets/a-AAAAAAAA.js","@c/b.css":"/assets/b-BBBBBBBB.css"}}'));
    assert.ok(out.includes('src="/assets/index-CCCCCCCC.js"'));
    execFileSync(process.execPath, [script, html]);
    assert.equal(readFileSync(html, 'utf8'), out);
});
