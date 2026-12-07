import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { getCSPPolicy, applyCSP, buildCSPDirectives, generateNonce, inlineScriptHashes, setupCSPReporting, securityHeaders } from './csp';
import { session } from 'electron';
import log from 'electron-log';

// Mock electron session and log
vi.mock('electron', () => ({
    session: {
        defaultSession: {
            webRequest: {
                onHeadersReceived: vi.fn()
            }
        }
    }
}));

vi.mock('electron-log', () => ({
    default: {
        info: vi.fn(),
        error: vi.fn()
    }
}));

describe('Content Security Policy', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    describe('getCSPPolicy', () => {
        it('should generate a valid CSP string', () => {
            const policy = getCSPPolicy();
            expect(typeof policy).toBe('string');
            expect(policy).toContain("default-src 'self'");
            expect(policy).toContain("script-src 'self' 'wasm-unsafe-eval'");
            expect(policy).not.toContain("'unsafe-eval'");
            expect(policy).toContain("img-src 'self' data: blob:");
            expect(policy).toContain("font-src 'self' data:");
            expect(policy).toContain("media-src 'self' blob:");
            expect(policy).toContain("object-src 'none'");
            expect(policy).toContain("https://*.sentry.io");
            expect(policy).toContain("https://*.ingest.sentry.io");
        });
    });

    describe('securityHeaders', () => {
        it('should contain correct download headers', () => {
            expect(securityHeaders.download).toBeDefined();
            expect(securityHeaders.download['Content-Disposition']).toBe('attachment');
            expect(securityHeaders.download['X-Content-Type-Options']).toBe('nosniff');
        });
        it('should contain correct api headers', () => {
            expect(securityHeaders.api).toBeDefined();
            expect(securityHeaders.api['Content-Type']).toBe('application/json');
            expect(securityHeaders.api['X-Content-Type-Options']).toBe('nosniff');
        });
    });

    describe('generateNonce', () => {
        it('should return a 24-character base64 string (16 bytes)', () => {
            const nonce = generateNonce();
            expect(nonce).toBeDefined();
            expect(typeof nonce).toBe('string');
            // 16 bytes in base64 is 24 characters
            expect(nonce.length).toBe(24);
        });

        it('should generate unique nonces', () => {
            const nonce1 = generateNonce();
            const nonce2 = generateNonce();
            expect(nonce1).not.toBe(nonce2);
        });
    });

    describe('setupCSPReporting', () => {
        it('should not log to console if no reportUri provided in non-dev', () => {
            // isDev depends on NODE_ENV='development' during module load.
            // Vitest by default sets it to 'test', so isDev is false.
            setupCSPReporting();
            expect(log.info).not.toHaveBeenCalled();
        });

        it('should log the reportUri if provided', () => {
            setupCSPReporting('https://example.com/report');
            expect(log.info).toHaveBeenCalledWith(expect.stringContaining('https://example.com/report'));
        });
    });

    describe('import map hash (ISSUE-1796)', () => {
        const map = '{"imports":{"@c/a":"./assets/a-AAAAAAAA.js"}}';
        const expected = `'sha256-${createHash('sha256').update(map).digest('base64')}'`;

        it('hashes the inline import map of the renderer page', () => {
            expect(inlineScriptHashes(`<head><meta charset="UTF-8" /><script type="importmap">${map}</script></head>`)).toEqual([expected]);
            expect(inlineScriptHashes('<head></head>')).toEqual([]);
        });

        it('allows the hash in the production script-src only', () => {
            expect(buildCSPDirectives(false, [expected])['script-src']).toContain(expected);
            expect(buildCSPDirectives(false)['script-src']).not.toContain("'unsafe-inline'");
        });

        it('reads the hash from the packaged index.html when applying the CSP', () => {
            const dir = mkdtempSync(join(tmpdir(), 'csp-'));
            const indexPath = join(dir, 'index.html');
            writeFileSync(indexPath, `<head><script type="importmap">${map}</script></head>`);
            applyCSP(indexPath);
            type HeadersListener = (details: { responseHeaders: Record<string, string[]> }, cb: (r: Record<string, unknown>) => void) => void;
            const callback = vi.mocked(session.defaultSession.webRequest.onHeadersReceived).mock.calls[0][0] as unknown as HeadersListener;
            const cbFn = vi.fn();
            callback({ responseHeaders: {} }, cbFn);
            const [policy] = cbFn.mock.calls[0][0].responseHeaders['Content-Security-Policy'];
            expect(policy).toMatch(new RegExp(`script-src 'self' ${expected.replace(/[+/=]/g, '\\$&')} `));
        });
    });

    describe('applyCSP', () => {
        it('should register webRequest.onHeadersReceived', () => {
            applyCSP();
            expect(session.defaultSession.webRequest.onHeadersReceived).toHaveBeenCalled();
        });

        it('should add CSP headers to responses', () => {
            applyCSP();

            // Get the registered callback — onHeadersReceived is always called by applyCSP
            const mockedFn = vi.mocked(session.defaultSession.webRequest.onHeadersReceived);
            expect(mockedFn).toHaveBeenCalled();
            // Use a typed cast matching Electron's listener signature to satisfy strict TS
            type HeadersListener = (details: { responseHeaders: Record<string, string[]> }, cb: (r: Record<string, unknown>) => void) => void;
            const callback = mockedFn.mock.calls[0][0] as unknown as HeadersListener;

            // Simulate a request
            const cbFn = vi.fn();
            callback({ responseHeaders: { 'X-Test': ['test'] } }, cbFn);

            expect(cbFn).toHaveBeenCalled();
            const response = cbFn.mock.calls[0][0];
            expect(response.responseHeaders).toBeDefined();
            expect(response.responseHeaders['Content-Security-Policy']).toBeDefined();
            expect(response.responseHeaders['X-Content-Type-Options']).toEqual(['nosniff']);
            expect(response.responseHeaders['X-Test']).toEqual(['test']);
        });

        it('applies explicit non-wildcard CORS headers and null origin for file:// Firestore requests', () => {
            applyCSP();

            const mockedFn = vi.mocked(session.defaultSession.webRequest.onHeadersReceived);
            type HeadersListener = (
                details: { url?: string; method?: string; initiator?: string; responseHeaders: Record<string, string[]> },
                cb: (r: Record<string, unknown>) => void,
            ) => void;
            const callback = mockedFn.mock.calls[0][0] as unknown as HeadersListener;

            const cbFn = vi.fn();
            callback(
                {
                    url: 'https://firestore.googleapis.com/v1/projects/test/databases/(default)/documents:commit',
                    method: 'POST',
                    initiator: 'file://',
                    responseHeaders: { 'access-control-allow-origin': ['https://indii.music'] },
                },
                cbFn,
            );

            expect(cbFn).toHaveBeenCalled();
            const response = cbFn.mock.calls[0][0] as { responseHeaders: Record<string, string[]> };
            const allowHeaders = response.responseHeaders['access-control-allow-headers'][0].split(', ');
            expect(response.responseHeaders['access-control-allow-origin']).toEqual(['null']);
            expect(response.responseHeaders['access-control-allow-credentials']).toEqual(['true']);
            expect(allowHeaders).toContain('authorization');
            expect(allowHeaders).toContain('x-firebase-appcheck');
            expect(allowHeaders).not.toContain('*');
        });
    });
});
