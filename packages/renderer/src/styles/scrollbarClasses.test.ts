import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

// ISSUE-1729: class names that nothing defines leave the browser's default
// (white) scrollbar. Use `no-scrollbar` or `custom-scrollbar`.
const UNDEFINED_CLASS = /(?<![\w-])(?:scrollbar-hide|hide-scrollbar|scrollbar-none)(?![\w-])/;
const root = path.resolve(__dirname, '..');

describe('scrollbar classes', () => {
    it('components use only scrollbar classes that scrollbar.css defines', () => {
        const offenders = (readdirSync(root, { recursive: true }) as string[])
            .filter(file => file.endsWith('.tsx'))
            .filter(file => UNDEFINED_CLASS.test(readFileSync(path.join(root, file), 'utf8')));
        expect(offenders).toEqual([]);
    });

    it('scrollbar.css defines both supported classes', () => {
        const css = readFileSync(path.join(root, 'styles/scrollbar.css'), 'utf8');
        expect(css).toContain('.no-scrollbar');
        expect(css).toContain('.custom-scrollbar');
    });

    // ISSUE-1736: a scroll area without either class must not show the white bar.
    it('scrollbar.css gives every scroll area a default in a layer the classes override', () => {
        const css = readFileSync(path.join(root, 'styles/scrollbar.css'), 'utf8');
        const base = css.indexOf('@layer base');
        expect(base).toBeGreaterThanOrEqual(0);
        expect(base).toBeLessThan(css.indexOf('@layer utilities'));
        expect(css.slice(base, css.indexOf('@layer utilities'))).toContain('*::-webkit-scrollbar-thumb');
    });
});
