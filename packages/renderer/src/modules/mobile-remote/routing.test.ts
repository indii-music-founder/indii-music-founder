import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    buildMobileRemotePairingUrl,
    buildMobileRemoteUrl,
    isIpadOrTabletDevice,
    isMobileRemoteHost,
    isMobileRemotePath,
    isRemoteSurfaceDevice,
    isStudioExecutorSurface,
    parseMobileShortcutAction,
    shouldUseMobileRemoteSurface,
} from '@/modules/mobile-remote/routing';

describe('mobile remote routing contract', () => {
    it('accepts only recognized quick capture and vault actions', () => {
        expect(parseMobileShortcutAction('?action=photo')).toBe('photo');
        expect(parseMobileShortcutAction('?action=voice')).toBe('voice');
        expect(parseMobileShortcutAction('?code=abc&action=vault')).toBe('vault');
        expect(parseMobileShortcutAction('?action=delete')).toBeNull();
    });
    it('uses app.indii.music as the canonical Controller origin', () => {
        expect(buildMobileRemoteUrl()).toBe('https://app.indii.music/mobile-remote');
        expect(buildMobileRemoteUrl('?code=abc', '#pair')).toBe(
            'https://app.indii.music/mobile-remote?code=abc#pair'
        );
    });

    it('builds an encoded one-click pairing link on the Controller origin', () => {
        const code = 'a'.repeat(64);
        expect(buildMobileRemotePairingUrl(code)).toBe(
            `https://app.indii.music/mobile-remote?code=${code}`
        );
        expect(buildMobileRemotePairingUrl('code with spaces', 'http://localhost:5173')).toBe(
            'http://localhost:5173/mobile-remote?code=code+with+spaces'
        );
    });

    it('recognizes only the dedicated Controller host', () => {
        expect(isMobileRemoteHost('app.indii.music')).toBe(true);
        expect(isMobileRemoteHost('indii.music')).toBe(false);
        expect(isMobileRemoteHost('founder.indii.music')).toBe(false);
    });

    it('recognizes the remote route with or without a trailing slash', () => {
        expect(isMobileRemotePath('/mobile-remote')).toBe(true);
        expect(isMobileRemotePath('/mobile-remote/')).toBe(true);
        expect(isMobileRemotePath('/legal')).toBe(false);
    });
});

describe('remote surface device and executor boundaries', () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it('routes phones to the Controller and tablets to the Web Studio', () => {
        expect(isRemoteSurfaceDevice({
            isAnyPhone: true,
            isTablet: false,
            isTouchDevice: true,
        })).toBe(true);
        expect(isRemoteSurfaceDevice({
            isAnyPhone: false,
            isTablet: true,
            isTouchDevice: true,
        })).toBe(false);
        expect(isIpadOrTabletDevice({
            isTablet: true,
            isTouchDevice: true,
        })).toBe(true);
    });

    it('never lets a Controller surface become a Studio executor', () => {
        expect(isStudioExecutorSurface('mobile-remote', false)).toBe(false);
        expect(isStudioExecutorSurface('dashboard', true)).toBe(false);
        expect(isStudioExecutorSurface('dashboard', false)).toBe(true);
    });

    it('identifies touch-capable iPadOS browser as iPad and routes away from phone remote', () => {
        vi.stubGlobal('navigator', {
            userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)',
            platform: 'MacIntel',
            maxTouchPoints: 5,
        });

        expect(isIpadOrTabletDevice({
            isTablet: true,
            isTouchDevice: true,
        })).toBe(true);
        expect(isRemoteSurfaceDevice({
            isAnyPhone: false,
            isTablet: true,
            isTouchDevice: true,
        })).toBe(false);
    });

    it.each([
        ['Android phone', 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Mobile Safari/537.36'],
        ['iPhone', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'],
    ])('treats %s emulation on a Mac (platform MacIntel, touch) as a phone, not an iPad', (_name, userAgent) => {
        vi.stubGlobal('navigator', { userAgent, platform: 'MacIntel', maxTouchPoints: 5 });

        const phone = { isAnyPhone: true, isTablet: false, isTouchDevice: true };
        expect(isIpadOrTabletDevice(phone)).toBe(false);
        expect(isRemoteSurfaceDevice(phone)).toBe(true);
    });

    it('still treats an Android tablet in the tablet range as a tablet', () => {
        vi.stubGlobal('navigator', {
            userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/156.0.0.0 Safari/537.36',
            platform: 'Linux armv8l',
            maxTouchPoints: 10,
        });

        expect(isIpadOrTabletDevice({ isTablet: true, isTouchDevice: true })).toBe(true);
    });

    it('routes mobile phone devices to Controller and tablets/computer browsers to regular Studio app on app.indii.music', () => {
        expect(shouldUseMobileRemoteSurface({
            hostname: 'app.indii.music',
            pathname: '/dashboard',
            isElectron: false,
            isRemoteDevice: true,
        })).toBe(true);
        expect(shouldUseMobileRemoteSurface({
            hostname: 'app.indii.music',
            pathname: '/dashboard',
            isElectron: false,
            isRemoteDevice: false,
        })).toBe(false);
        expect(shouldUseMobileRemoteSurface({
            hostname: 'indii.music',
            pathname: '/mobile-remote',
            isElectron: false,
            isRemoteDevice: false,
        })).toBe(true);
        expect(shouldUseMobileRemoteSurface({
            hostname: '',
            pathname: '/',
            isElectron: true,
            isRemoteDevice: true,
        })).toBe(false);
    });

    it.each([
        '/privacy',
        '/privacy/',
        '/legal/privacy',
        '/terms',
        '/legal/terms',
        '/tax-form-upload',
        '/login',
        '/signin',
        '/signup',
        '/register',
        '/auth/instagram/callback',
        '/auth/spotify/callback',
        '/presave/campaign-123',
    ])('keeps the public or authentication route %s out of the Controller on phones', pathname => {
        expect(shouldUseMobileRemoteSurface({
            hostname: 'app.indii.music',
            pathname,
            isElectron: false,
            isRemoteDevice: true,
        })).toBe(false);
    });
});
