import { beforeEach, describe, expect, it } from 'vitest';
import {
    clearMetaOAuthReturn,
    metaOAuthReturnPath,
    readMetaOAuthReturn,
    rememberMetaOAuthReturn,
} from '@/services/analytics/metaOAuthReturn';

describe('Meta connection return (ISSUE-1776)', () => {
    beforeEach(() => window.sessionStorage.clear());

    it('returns to Analytics unless a connection asked for Ad Buying', () => {
        expect(metaOAuthReturnPath()).toBe('/analytics');
        rememberMetaOAuthReturn('ad-buying');
        expect(readMetaOAuthReturn()).toBe('ad-buying');
        expect(metaOAuthReturnPath()).toBe('/marketing');
    });

    it('a later connection without a destination clears the old one', () => {
        rememberMetaOAuthReturn('ad-buying');
        rememberMetaOAuthReturn(null);
        expect(metaOAuthReturnPath()).toBe('/analytics');
    });

    it('ignores anything else found in storage', () => {
        window.sessionStorage.setItem('indii_meta_oauth_return', 'https://evil.example');
        expect(readMetaOAuthReturn()).toBeNull();
        expect(metaOAuthReturnPath()).toBe('/analytics');
        rememberMetaOAuthReturn('ad-buying');
        clearMetaOAuthReturn();
        expect(readMetaOAuthReturn()).toBeNull();
    });
});
