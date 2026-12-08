import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    callable: vi.fn(),
    httpsCallable: vi.fn(),
    initiateOAuth: vi.fn(),
    auth: { currentUser: { uid: 'artist-1' } as { uid: string } | null },
}));

vi.mock('@/services/firebase', () => ({ functions: 'mock-functions', auth: mocks.auth }));
vi.mock('firebase/functions', () => ({ httpsCallable: mocks.httpsCallable }));
vi.mock('@/services/analytics/InstagramAnalyticsService', () => ({
    instagramAnalyticsService: { initiateOAuth: mocks.initiateOAuth },
}));

import { connectMetaAdAccount, getMetaAdAccountStatus } from '@/services/marketing/MetaAdConnectionService';
import { readMetaOAuthReturn, rememberMetaOAuthReturn } from '@/services/analytics/metaOAuthReturn';

describe('MetaAdConnectionService (ISSUE-1776)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        window.sessionStorage.clear();
        mocks.auth.currentUser = { uid: 'artist-1' };
        mocks.httpsCallable.mockReturnValue(mocks.callable);
    });

    it('reports the ad account the server stored on the Meta connection', async () => {
        mocks.callable.mockResolvedValue({ data: { connected: true, adAccountId: '998877', instagramUsername: 'indii' } });
        await expect(getMetaAdAccountStatus()).resolves.toEqual({ kind: 'connected', adAccountId: '998877', instagramUsername: 'indii' });
        expect(mocks.httpsCallable).toHaveBeenCalledWith('mock-functions', 'analyticsGetConnectionStatus');
        expect(mocks.callable).toHaveBeenCalledWith({ platform: 'instagram' });
    });

    it('tells a connection without an ad account apart from no connection and an expired one', async () => {
        mocks.callable.mockResolvedValueOnce({ data: { connected: true } });
        await expect(getMetaAdAccountStatus()).resolves.toEqual({ kind: 'no_ad_account' });
        mocks.callable.mockResolvedValueOnce({ data: { connected: false } });
        await expect(getMetaAdAccountStatus()).resolves.toEqual({ kind: 'not_connected' });
        mocks.callable.mockResolvedValueOnce({ data: { connected: false, reason: 'authorization_expired' } });
        await expect(getMetaAdAccountStatus()).resolves.toEqual({ kind: 'expired' });
    });

    it('says unavailable, not "not connected", when the check itself fails', async () => {
        mocks.callable.mockRejectedValue(new Error('internal'));
        await expect(getMetaAdAccountStatus()).resolves.toEqual({ kind: 'unavailable' });
    });

    it('does not call the server when signed out', async () => {
        mocks.auth.currentUser = null;
        await expect(getMetaAdAccountStatus()).resolves.toEqual({ kind: 'signed_out' });
        expect(mocks.callable).not.toHaveBeenCalled();
    });

    it('connects with ad permissions and asks to come back to Ad Buying', async () => {
        mocks.initiateOAuth.mockResolvedValue(undefined);
        await connectMetaAdAccount();
        expect(mocks.initiateOAuth).toHaveBeenCalledWith({ extraScopes: ['ads_management', 'ads_read'], returnTo: 'ad-buying' });
    });

    it('forgets the way back when Meta could not be opened', async () => {
        mocks.initiateOAuth.mockImplementation(async () => {
            rememberMetaOAuthReturn('ad-buying');
            throw new Error('Sign in before connecting Instagram.');
        });
        await expect(connectMetaAdAccount()).rejects.toThrow('Sign in');
        expect(readMetaOAuthReturn()).toBeNull();
    });
});
