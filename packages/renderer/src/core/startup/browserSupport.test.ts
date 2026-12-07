import { afterEach, describe, expect, it } from 'vitest';
import { isBrowserSupported, readModuleFeatures, renderUnsupportedBrowserNotice } from '@/core/startup/browserSupport';

describe('browserSupport (ISSUE-1796)', () => {
    afterEach(() => {
        document.body.innerHTML = '';
    });

    it('needs both import maps and import.meta.resolve', () => {
        expect(isBrowserSupported({ importMap: true, importMetaResolve: true })).toBe(true);
        expect(isBrowserSupported({ importMap: false, importMetaResolve: true })).toBe(false);
        expect(isBrowserSupported({ importMap: true, importMetaResolve: false })).toBe(false);
    });

    it('reads import-map support from HTMLScriptElement.supports', () => {
        const original = Object.getOwnPropertyDescriptor(HTMLScriptElement, 'supports');
        try {
            Object.defineProperty(HTMLScriptElement, 'supports', { configurable: true, value: (type: string) => type === 'importmap' });
            expect(readModuleFeatures().importMap).toBe(true);
            Object.defineProperty(HTMLScriptElement, 'supports', { configurable: true, value: undefined });
            expect(readModuleFeatures().importMap).toBe(false);
        } finally {
            if (original) Object.defineProperty(HTMLScriptElement, 'supports', original);
            else delete (HTMLScriptElement as { supports?: unknown }).supports;
        }
    });

    it('tells the visitor to update the browser, without a reload button', () => {
        document.body.innerHTML = '<div id="boot-splash"></div><div id="root"></div>';
        renderUnsupportedBrowserNotice();
        const root = document.getElementById('root')!;
        expect(root.textContent).toContain('This browser is too old to run indii.music.');
        expect(root.textContent).toContain('Update Chrome, Edge, Safari or Firefox');
        expect(root.querySelector('#startup-reload')).toBeNull();
        expect(document.getElementById('boot-splash')).toBeNull();
    });
});
