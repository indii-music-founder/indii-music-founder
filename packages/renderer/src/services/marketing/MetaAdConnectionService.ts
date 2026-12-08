/**
 * The artist's Meta ad account connection (ISSUE-1776).
 *
 * The ad account comes from the Meta connection itself: when the artist
 * connects with ad permissions, the server reads their ad accounts and stores
 * the first one on `users/{uid}/analyticsTokens/instagram` (`adAccountId`),
 * which is the same record `createAdCampaign` reads. This service only reports
 * that record and starts the connection; tokens never reach the browser.
 */

import { httpsCallable } from 'firebase/functions';
import { auth, functions } from '@/services/firebase';
import { instagramAnalyticsService } from '@/services/analytics/InstagramAnalyticsService';
import { clearMetaOAuthReturn, META_AD_SCOPES } from '@/services/analytics/metaOAuthReturn';
import { logger } from '@/utils/logger';

export type MetaAdAccountStatus =
    | { kind: 'signed_out' }
    | { kind: 'not_connected' }
    | { kind: 'expired' }
    | { kind: 'no_ad_account'; instagramUsername?: string }
    | { kind: 'connected'; adAccountId: string; instagramUsername?: string }
    | { kind: 'unavailable' };

interface ConnectionStatusResponse {
    connected?: boolean;
    reason?: string;
    adAccountId?: string;
    instagramUsername?: string;
}

/** Reads the server's record of the Meta connection and its ad account. */
export async function getMetaAdAccountStatus(): Promise<MetaAdAccountStatus> {
    if (!auth.currentUser) return { kind: 'signed_out' };
    try {
        const statusFn = httpsCallable<{ platform: 'instagram' }, ConnectionStatusResponse>(
            functions,
            'analyticsGetConnectionStatus',
        );
        const { data } = await statusFn({ platform: 'instagram' });
        const instagramUsername = typeof data?.instagramUsername === 'string' ? data.instagramUsername : undefined;
        if (data?.connected !== true) {
            return data?.reason === 'authorization_expired' ? { kind: 'expired' } : { kind: 'not_connected' };
        }
        if (typeof data.adAccountId === 'string' && data.adAccountId) {
            return { kind: 'connected', adAccountId: data.adAccountId, ...(instagramUsername ? { instagramUsername } : {}) };
        }
        return { kind: 'no_ad_account', ...(instagramUsername ? { instagramUsername } : {}) };
    } catch (error: unknown) {
        logger.warn('[MetaAdConnection] Connection status could not be read', error);
        return { kind: 'unavailable' };
    }
}

/**
 * Sends the artist to Meta to connect with ad permissions, returning to
 * Marketing → Ad Buying. Reconnecting keeps the Instagram permissions too.
 */
export async function connectMetaAdAccount(): Promise<void> {
    try {
        await instagramAnalyticsService.initiateOAuth({ extraScopes: META_AD_SCOPES, returnTo: 'ad-buying' });
    } catch (error) {
        clearMetaOAuthReturn();
        throw error;
    }
}
