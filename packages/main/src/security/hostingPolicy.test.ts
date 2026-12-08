import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

interface HostingHeader {
    key: string;
    value: string;
}

interface HostingRule {
    source: string;
    headers: HostingHeader[];
}

interface HostingTarget {
    target: string;
    headers: HostingRule[];
}

const firebaseConfig = JSON.parse(
    // Resolve relative to THIS file (src/security), so the suite behaves
    // identically from the repo root and from the main package directory.
    readFileSync(resolve(__dirname, '../../../..', 'firebase.json'), 'utf8'),
) as { hosting: HostingTarget[] };

function target(name: string): HostingTarget {
    const found = firebaseConfig.hosting.find(entry => entry.target === name);
    if (!found) throw new Error(`Missing Firebase Hosting target: ${name}`);
    return found;
}

function header(rule: HostingRule, key: string): string {
    const found = rule.headers.find(entry => entry.key === key);
    if (!found) throw new Error(`Missing ${key} header for ${rule.source}`);
    return found.value;
}

describe('Studio Firebase Hosting policy', () => {
    it('allows same-origin device features only on the Studio target', () => {
        const studio = target('app');
        for (const source of ['/creative', '/creative/**', '**']) {
            const rule = studio.headers.find(entry => entry.source === source);
            expect(rule, `missing Studio header rule for ${source}`).toBeDefined();
            expect(header(rule!, 'Permissions-Policy')).toBe(
                'camera=(self), microphone=(self), geolocation=(self), payment=()',
            );
        }

        const landingRule = target('landing').headers.find(entry => entry.source === '**');
        expect(landingRule).toBeDefined();
        expect(header(landingRule!, 'Permissions-Policy')).toBe(
            'camera=(), microphone=(), geolocation=(), payment=()',
        );
    });

    it('allows each direct renderer integration endpoint in Studio CSP', () => {
        const studioCatchAll = target('app').headers.find(entry => entry.source === '**');
        expect(studioCatchAll).toBeDefined();
        const csp = header(studioCatchAll!, 'Content-Security-Policy');

        for (const origin of [
            'https://api.frankfurter.dev',
            'https://api.spotify.com',
            'https://graph.facebook.com',
            'https://open.tiktokapis.com',
            'https://www.googleapis.com',
            'https://youtubeanalytics.googleapis.com',
            'https://gmail.googleapis.com',
            'https://graph.microsoft.com',
        ]) {
            expect(csp).toContain(origin);
        }
    });

    it('allows no distributor API host that does not exist (ISSUE-1772)', () => {
        for (const rule of target('app').headers) {
            const csp = rule.headers.find(entry => entry.key === 'Content-Security-Policy')?.value ?? '';
            for (const host of ['api.believemusic.com', 'api.onerpm.com', 'api.tunecore.com', 'api.unitedmasters.com']) {
                expect(csp).not.toContain(host);
            }
        }
    });

    it('lets Firebase Auth load its Google sign-in helper in every Studio CSP', () => {
        // Re-authentication and YouTube Analytics open Google popups; Firebase loads
        // apis.google.com/js/api.js and an iframe from the auth domain first, and Safari
        // loads them at start-up. Without these the popups cannot open.
        for (const rule of target('app').headers) {
            const csp = rule.headers.find(entry => entry.key === 'Content-Security-Policy')?.value;
            if (!csp) continue;
            const directive = (name: string) => csp.split(';').map(part => part.trim().split(/\s+/)).find(parts => parts[0] === name) ?? [];
            expect(directive('script-src'), rule.source).toContain('https://apis.google.com');
            expect(directive('frame-src'), rule.source).toContain('https://indii-music-founder.firebaseapp.com');
        }
    });

    it('lets the landing page load the Google sign-in helper /login-bridge needs (ISSUE-1804)', () => {
        // /login-bridge signs in with a Google popup; getAuth() loads apis.google.com/js/api.js
        // and an iframe from the auth domain. The landing CSP blocked both.
        const rule = target('landing').headers.find(entry => entry.source === '**');
        const csp = header(rule!, 'Content-Security-Policy');
        const directive = (name: string) => csp.split(';').map(part => part.trim().split(/\s+/)).find(parts => parts[0] === name) ?? [];
        expect(directive('script-src')).toContain('https://apis.google.com');
        expect(directive('frame-src')).toContain('https://indii-music-founder.firebaseapp.com');
    });

    it('caches only content-hashed files as immutable (ISSUE-1797)', () => {
        // Firebase Hosting applies every matching rule in order; for the same header the
        // last match wins. Only /assets/** has content hashes in its file names.
        const rules = target('app').headers;
        const cacheOf = (source: string) => header(rules.find(entry => entry.source === source)!, 'Cache-Control');
        const index = (source: string) => rules.findIndex(entry => entry.source === source);
        expect(cacheOf('/assets/**')).toBe('max-age=31536000, immutable');
        expect(cacheOf('**/*.@(js|mjs|css|wasm)')).toBe('no-cache');
        expect(index('/assets/**')).toBeGreaterThan(index('**/*.@(js|mjs|css|wasm)'));
        expect(index('/assets/**')).toBeGreaterThan(index('**/*.@(png|jpg|jpeg|gif|svg|webp|ico|woff|woff2|ttf|eot)'));
        for (const rule of rules) {
            if (rule.source === '/assets/**') continue;
            const cache = rule.headers.find(entry => entry.key === 'Cache-Control')?.value ?? '';
            expect(cache, rule.source).not.toContain('immutable');
        }
    });
});
