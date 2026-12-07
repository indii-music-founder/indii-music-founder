import { describe, expect, it } from 'vitest';
import { moduleForPath } from '@/hooks/useURLSync';

describe('moduleForPath', () => {
    it('lands on the dashboard at the root', () => {
        expect(moduleForPath('/')).toBe('dashboard');
        expect(moduleForPath('')).toBe('dashboard');
    });

    it('reads the module from the first path segment', () => {
        expect(moduleForPath('/files')).toBe('files');
        expect(moduleForPath('/legal/collaborations')).toBe('legal');
    });

    it('follows route aliases the URL sync applies', () => {
        expect(moduleForPath('/video')).toBe('creative');
        expect(moduleForPath('/remote')).toBe('mobile-remote');
    });

    it('names no module for public pages or unknown paths', () => {
        expect(moduleForPath('/privacy')).toBeNull();
        expect(moduleForPath('/not-a-module')).toBeNull();
    });
});
