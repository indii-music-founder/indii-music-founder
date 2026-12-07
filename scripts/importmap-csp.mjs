#!/usr/bin/env node
/**
 * Puts the hash of the Studio's import map into the hosting CSP (ISSUE-1796).
 *
 * `index.html` carries an inline `<script type="importmap">`
 * (`scripts/import-map-chunks.mjs`), and the hosting CSP allows no inline
 * scripts, so every `script-src` of the `app` target must list the map's
 * sha256. The map changes with every build, and the Firebase CLI reads
 * firebase.json before it runs predeploy hooks, so this runs before each
 * hosting deploy of the Studio:
 *
 *   node scripts/importmap-csp.mjs dist/renderer/index.html          # write the hash into firebase.json
 *   node scripts/importmap-csp.mjs --check dist/renderer/index.html  # fail unless firebase.json has it (app predeploy)
 *
 * Run it after `normalize-hosted-entry-assets.mjs`, which rewrites the map.
 * A hash from an earlier build is replaced, not kept. Leave the change to
 * firebase.json out of commits; the deploy writes it each time.
 */
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { importMapText } from './import-map-chunks.mjs';

export const APP_TARGET = 'app';

export function importMapHash(html) {
    const text = importMapText(html);
    if (text === null) throw new Error('index.html has no import map');
    return `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;
}

const cspHeaders = (config) => {
    const targets = Array.isArray(config.hosting) ? config.hosting : [config.hosting];
    const app = targets.find((target) => target?.target === APP_TARGET);
    if (!app) throw new Error(`firebase.json has no hosting target "${APP_TARGET}"`);
    const headers = (app.headers ?? []).flatMap((rule) => (rule.headers ?? []).filter((header) => header.key.toLowerCase() === 'content-security-policy'));
    if (headers.length === 0) throw new Error(`hosting target "${APP_TARGET}" sets no Content-Security-Policy`);
    return headers;
};

const withScriptHash = (policy, hash) => policy.split(';').map((directive) => {
    const parts = directive.trim().split(/\s+/);
    if (parts[0] !== 'script-src') return directive;
    const kept = parts.slice(1).filter((source) => !/^'sha256-[A-Za-z0-9+/=]+'$/.test(source));
    const self = kept.indexOf("'self'");
    kept.splice(self === -1 ? 0 : self + 1, 0, hash);
    return `${directive.match(/^\s*/)[0]}script-src ${kept.join(' ')}`;
}).join(';');

/**
 * Where hosting target `index` sits in firebase.json's text: [start, end) of its object.
 * Scans JSON structure (strings, nesting) so only that target's text is edited.
 */
function hostingTargetSpan(raw, index) {
    const hostingKey = raw.indexOf('"hosting"');
    let i = raw.indexOf('[', hostingKey);
    if (hostingKey === -1 || i === -1) throw new Error('firebase.json "hosting" is not an array');
    let depth = 0;
    let element = -1;
    let start = -1;
    for (i += 1; i < raw.length; i += 1) {
        const ch = raw[i];
        if (ch === '"') {
            for (i += 1; raw[i] !== '"'; i += 1) if (raw[i] === '\\') i += 1;
        } else if (ch === '{' || ch === '[') {
            if (depth === 0) {
                element += 1;
                if (element === index) start = i;
            }
            depth += 1;
        } else if (ch === '}' || ch === ']') {
            if (depth === 0) break;
            depth -= 1;
            if (depth === 0 && element === index) return [start, i + 1];
        }
    }
    throw new Error(`firebase.json hosting target ${index} not found`);
}

/**
 * Returns firebase.json's text with `hash` as the only script hash in every app CSP. Only the
 * app target's CSP strings change, so the rest of the file keeps its formatting.
 */
export function patchConfigText(raw, hash) {
    const config = JSON.parse(raw);
    const targets = Array.isArray(config.hosting) ? config.hosting : null;
    if (!targets) throw new Error('firebase.json "hosting" is not an array');
    const [start, end] = hostingTargetSpan(raw, targets.findIndex((target) => target?.target === APP_TARGET));
    let text = raw.slice(start, end);
    // Several rules can share one policy; each distinct policy is replaced once, everywhere in the target.
    for (const value of new Set(cspHeaders(config).map((header) => header.value))) {
        if (!/(^|;)\s*script-src\s/.test(value)) throw new Error(`a CSP of "${APP_TARGET}" has no script-src: ${value.slice(0, 80)}`);
        const from = JSON.stringify(value);
        if (!text.includes(from)) throw new Error('a Studio CSP is not written as a plain JSON string in firebase.json');
        text = text.split(from).join(JSON.stringify(withScriptHash(value, hash)));
    }
    const next = raw.slice(0, start) + text + raw.slice(end);
    if (JSON.stringify(cspHeaders(JSON.parse(next)).map((header) => header.value)) !== JSON.stringify(cspHeaders(config).map((header) => withScriptHash(header.value, hash)))) {
        throw new Error('firebase.json changed in an unexpected way while adding the import map hash');
    }
    return next;
}

/** The app CSPs whose script-src does not list `hash`. */
export function missingHash(config, hash) {
    return cspHeaders(config).filter((header) => {
        const scriptSrc = header.value.split(';').map((d) => d.trim()).find((d) => d.startsWith('script-src '));
        return !scriptSrc?.split(/\s+/).includes(hash);
    });
}

function main(argv) {
    const check = argv.includes('--check');
    const htmlPath = argv.find((arg) => !arg.startsWith('--'));
    if (!htmlPath) throw new Error('Usage: importmap-csp.mjs [--check] <dist/renderer/index.html>');
    const configPath = fileURLToPath(new URL('../firebase.json', import.meta.url));
    const raw = readFileSync(configPath, 'utf8');
    const config = JSON.parse(raw);
    const hash = importMapHash(readFileSync(htmlPath, 'utf8'));
    if (check) {
        const missing = missingHash(config, hash);
        if (missing.length) {
            console.error(`ISSUE-1796: ${missing.length} Studio CSP header(s) do not allow this build's import map ${hash}. Run node scripts/importmap-csp.mjs ${htmlPath} before deploying.`);
            process.exit(1);
        }
        // Write to stderr: --check runs as a Firebase Hosting predeploy hook, so stdout would corrupt `firebase ... --json`.
        console.error(`Studio CSP allows the import map (${hash}).`);
        return;
    }
    const next = patchConfigText(raw, hash);
    if (next !== raw) writeFileSync(configPath, next);
    console.log(`Studio CSP now allows the import map (${hash}).`);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main(process.argv.slice(2));
