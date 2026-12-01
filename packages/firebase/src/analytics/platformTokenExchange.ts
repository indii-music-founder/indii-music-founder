/**
 * platformTokenExchange — Cloud Functions
 *
 * Server-side OAuth token operations for analytics platform integrations.
 * Client secrets are NEVER exposed to the browser — all secret-dependent
 * operations go through these functions.
 *
 * Platforms:
 *   - Spotify  (Authorization Code + PKCE; secret needed only for refresh)
 *   - TikTok   (OAuth 2.0; secret required for exchange + refresh)
 *
 * YouTube uses the Firebase/Google OAuth token directly on the client via
 * the YouTube Analytics API — no server-side exchange needed.
 *
 * Token storage: Firestore `users/{uid}/analyticsTokens/{platform}`
 */

import { onCall, HttpsError, type CallableRequest } from "firebase-functions/v2/https";
import { logger } from "firebase-functions/v2";
import * as admin from "firebase-admin";
import { randomUUID } from 'node:crypto';
import { validateAppCheckV2 } from "../middleware/appCheck";
import { protectAuthenticatedApiRequest } from "../functions/security/arcjet";
import {
    arcjetKey,
    spotifyClientId,
    spotifyClientSecret,
    tiktokClientKey,
    tiktokClientSecret,
    metaAppId,
    metaAppSecret,
} from "../config/secrets";
import {
    MetaInstagramConnectionError,
    type FacebookInstagramConnection,
    type InstagramPageOption,
    assertSameMetaApp,
    resolveFacebookInstagramConnection,
} from './instagramGraphConnection';

// ── Secrets (imported from centralized config/secrets.ts) ─────────────────────
const ALL_SECRETS = [
    arcjetKey,
    spotifyClientId, spotifyClientSecret,
    tiktokClientKey, tiktokClientSecret,
    metaAppId, metaAppSecret,
];

// ── Firestore collection path ─────────────────────────────────────────────────
const tokenPath = (uid: string, platform: string) =>
    admin.firestore().collection("users").doc(uid).collection("analyticsTokens").doc(platform);
const pendingInstagramIntentPath = (uid: string, intentId: string) =>
    admin.firestore().collection('users').doc(uid).collection('serverSocialConnectionIntents').doc(intentId);
const PENDING_INSTAGRAM_INTENT_TTL_MS = 10 * 60 * 1000;
const INSTAGRAM_CONTENT_SCOPES = [
    'instagram_basic',
    'instagram_content_publish',
    'pages_show_list',
    'pages_read_engagement',
];
const ANALYTICS_PLATFORMS = ['spotify', 'tiktok', 'instagram'] as const;
type AnalyticsPlatform = typeof ANALYTICS_PLATFORMS[number];

function parseAnalyticsPlatform(value: unknown): AnalyticsPlatform {
    if (typeof value === 'string' && ANALYTICS_PLATFORMS.includes(value as AnalyticsPlatform)) {
        return value as AnalyticsPlatform;
    }
    throw new HttpsError('invalid-argument', 'platform must be spotify, tiktok, or instagram.');
}

// ─────────────────────────────────────────────────────────────────────────────
// Helper: validate the exact redirect URI used to mint the authorization code
// ─────────────────────────────────────────────────────────────────────────────

export function resolveAnalyticsOAuthRedirectUri(
    platform: AnalyticsPlatform,
    requestedRedirectUri: unknown,
): string {
    if (typeof requestedRedirectUri !== 'string') {
        throw new HttpsError('invalid-argument', 'Missing OAuth redirect URI.');
    }

    let requested: URL;
    try {
        requested = new URL(requestedRedirectUri);
    } catch {
        throw new HttpsError('invalid-argument', 'OAuth redirect URI is invalid.');
    }

    const expectedPath = `/auth/${platform}/callback`;
    if (requested.pathname !== expectedPath || requested.search || requested.hash || requested.username || requested.password) {
        throw new HttpsError('invalid-argument', 'OAuth redirect URI does not match the platform callback.');
    }

    const allowedOrigins = new Set(['https://app.indii.music']);
    const configuredAppUrl = process.env.APP_URL;
    if (configuredAppUrl) {
        try {
            const configured = new URL(configuredAppUrl);
            if (configured.protocol === 'https:' && configured.pathname === '/' && !configured.search && !configured.hash) {
                allowedOrigins.add(configured.origin);
            }
        } catch {
            console.warn('[AnalyticsToken] Ignoring invalid APP_URL configuration.');
        }
    }

    if (process.env.FUNCTIONS_EMULATOR === 'true'
        && requested.protocol === 'http:'
        && (requested.hostname === 'localhost' || requested.hostname === '127.0.0.1')) {
        return `${requested.origin}${expectedPath}`;
    }

    if (!allowedOrigins.has(requested.origin)) {
        throw new HttpsError('invalid-argument', 'OAuth redirect URI is not an authorized Studio origin.');
    }

    return `${requested.origin}${expectedPath}`;
}

// ── Helper: make authenticated assertion ─────────────────────────────────────
function assertAuth(request: CallableRequest): string {
    if (!request.auth) {
        throw new HttpsError("unauthenticated", "Authentication required.");
    }
    if (request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
        throw new HttpsError('permission-denied', 'Anonymous accounts may not perform analytics token operations.');
    }
    if (request.auth.token?.email_verified !== true) {
        throw new HttpsError('permission-denied', 'Verified email is required for analytics token operations.');
    }
    return request.auth.uid;
}

// ─────────────────────────────────────────────────────────────────────────────
// analyticsExchangeToken
// Exchange an OAuth authorization code for access + refresh tokens.
// ─────────────────────────────────────────────────────────────────────────────

export const analyticsExchangeToken = onCall(
    { enforceAppCheck: false, secrets: ALL_SECRETS, timeoutSeconds: 30, memory: '512MiB', cpu: 'gcf_gen1', concurrency: 1 },
    async (request) => {
        validateAppCheckV2(request);
        const uid = assertAuth(request);
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: uid,
                policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
                operationId: `analyticsExchangeToken:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        const { platform, code, redirectUri, codeVerifier, facebookPageId, clientAppId } = (request.data ?? {}) as {
            platform: string;
            code: string;
            redirectUri: string;
            codeVerifier?: string;
            facebookPageId?: string;
            clientAppId?: string;
        };

        if (!platform || !code || !redirectUri) {
            throw new HttpsError("invalid-argument", "platform, code, and redirectUri are required.");
        }

        const targetPlatform = parseAnalyticsPlatform(platform);
        const validatedRedirectUri = resolveAnalyticsOAuthRedirectUri(targetPlatform, redirectUri);

        let tokenRes: SpotifyTokenResponse | TikTokTokenResponse;

        if (targetPlatform === "spotify") {
            tokenRes = await exchangeSpotifyCode(code, validatedRedirectUri, codeVerifier);
            await storeToken(uid, "spotify", {
                accessToken: tokenRes.access_token,
                refreshToken: tokenRes.refresh_token,
                expiresAt: Date.now() + (tokenRes.expires_in ?? 3600) * 1000,
                scope: tokenRes.scope,
            });
            return { ok: true, expiresIn: tokenRes.expires_in };
        }

        if (targetPlatform === "tiktok") {
            tokenRes = await exchangeTikTokCode(code, validatedRedirectUri) as TikTokTokenResponse;
            await storeToken(uid, "tiktok", {
                accessToken: tokenRes.access_token,
                refreshToken: tokenRes.refresh_token,
                expiresAt: Date.now() + (tokenRes.expires_in ?? 86400) * 1000,
                openId: (tokenRes as TikTokTokenResponse).open_id,
            });
            return { ok: true, expiresIn: tokenRes.expires_in };
        }

        if (targetPlatform === "instagram") {
            let resolution;
            try {
                assertSameMetaApp(clientAppId, metaAppId.value());
                resolution = await resolveFacebookInstagramConnection({
                    code,
                    redirectUri: validatedRedirectUri,
                    appId: metaAppId.value(),
                    appSecret: metaAppSecret.value(),
                });
            } catch (error) {
                if (error instanceof MetaInstagramConnectionError) {
                    logger.error('[analyticsExchangeToken] Instagram connection failed', {
                        reason: error.code,
                        meta: error.provider,
                        ...(error.diagnostics ? { pageLookup: error.diagnostics } : {}),
                    });
                    throw metaConnectionError(error);
                }
                throw error;
            }
            if (!facebookPageId && resolution.pages.length > 1) {
                const intentId = await createPendingInstagramIntent(
                    uid,
                    resolution.accessToken,
                    resolution.expiresIn,
                    resolution.pages,
                    resolution.adAccountId,
                );
                return { ok: true, requiresPageSelection: true, intentId, pages: resolution.pages };
            }
            const selectedPage = facebookPageId
                ? resolution.pages.find(page => page.facebookPageId === facebookPageId)
                : resolution.pages[0];
            if (!selectedPage) {
                throw metaConnectionError(new MetaInstagramConnectionError(
                    'INVALID_FACEBOOK_PAGE_SELECTION',
                    'The selected Facebook Page is not linked to an authorized Instagram professional account.',
                    resolution.pages,
                ));
            }
            const connection = connectionFromPage(resolution.accessToken, resolution.expiresIn, selectedPage, resolution.adAccountId);
            await storeInstagramConnection(uid, connection);
            return instagramConnectionResponse(connection);
        }

        throw new HttpsError("invalid-argument", `Unsupported platform: ${platform}`);
    });

/** Finalize one short-lived server-only Meta Page selection without reusing an OAuth code. */
export const analyticsFinalizeInstagramConnection = onCall(
    { enforceAppCheck: false, secrets: ALL_SECRETS, timeoutSeconds: 15, memory: '512MiB', cpu: 'gcf_gen1', concurrency: 1 },
    async (request) => {
        validateAppCheckV2(request);
        const uid = assertAuth(request);
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: uid,
                policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
                operationId: `analyticsFinalizeInstagramConnection:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        const { intentId, facebookPageId } = (request.data ?? {}) as { intentId?: string; facebookPageId?: string };
        if (!isSafeIdentifier(intentId) || !isSafeIdentifier(facebookPageId)) {
            throw new HttpsError('invalid-argument', 'intentId and facebookPageId are required safe identifiers.');
        }
        const intent = await consumePendingInstagramIntent(uid, intentId);
        const page = Array.isArray(intent.pages) && intent.pages.find(candidate => candidate.facebookPageId === facebookPageId);
        if (!page || !intent.accessToken || !Number.isFinite(intent.tokenExpiresIn)) {
            throw new HttpsError('failed-precondition', 'The selected Facebook Page is not available for this Instagram connection.');
        }
        const connection = connectionFromPage(intent.accessToken, intent.tokenExpiresIn, page, intent.adAccountId);
        await storeInstagramConnection(uid, connection);
        return instagramConnectionResponse(connection);
    });

/** Return connection metadata only; OAuth tokens never leave the backend. */
export const analyticsGetConnectionStatus = onCall(
    { enforceAppCheck: false, secrets: [arcjetKey], timeoutSeconds: 15, memory: '512MiB', cpu: 'gcf_gen1', concurrency: 1 },
    async (request) => {
        validateAppCheckV2(request);
        const uid = assertAuth(request);
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: uid,
                policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
                operationId: `analyticsGetConnectionStatus:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        const platform = parseAnalyticsPlatform((request.data as { platform?: unknown } | undefined)?.platform);
        const snapshot = await tokenPath(uid, platform).get();
        if (!snapshot.exists) {
            return { platform, connected: false, authorized: false, liveSyncOk: false, cacheOnly: false };
        }
        const token = snapshot.data() as StoredToken;
        const expiresAt = typeof token.expiresAt === 'number' ? token.expiresAt : undefined;
        if (!token.accessToken || !expiresAt || expiresAt <= Date.now()) {
            return {
                platform,
                connected: false,
                authorized: false,
                liveSyncOk: false,
                cacheOnly: false,
                reason: token.accessToken ? 'authorization_expired' : 'missing_access_token',
                ...(expiresAt ? { expiresAt } : {}),
            };
        }
        return {
            platform,
            connected: true,
            authorized: true,
            liveSyncOk: false,
            cacheOnly: false,
            expiresAt,
            ...(typeof token.igUserId === 'string' ? { igUserId: token.igUserId } : {}),
            ...(typeof token.facebookPageId === 'string' ? { facebookPageId: token.facebookPageId } : {}),
            ...(typeof token.instagramUsername === 'string' ? { instagramUsername: token.instagramUsername } : {}),
            ...(typeof token.adAccountId === 'string' ? { adAccountId: token.adAccountId } : {}),
        };
    });

/** Thorough connection health audit for Instagram connection & scope inspection. */
export const auditInstagramConnectionCallable = onCall(
    { enforceAppCheck: false, secrets: ALL_SECRETS, timeoutSeconds: 15, memory: '512MiB', cpu: 'gcf_gen1', concurrency: 1 },
    async (request) => {
        validateAppCheckV2(request);
        const uid = assertAuth(request);
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: uid,
                policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
                operationId: `auditInstagramConnectionCallable:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        const snapshot = await tokenPath(uid, 'instagram').get();
        if (!snapshot.exists) {
            return {
                status: 'RECONNECT_REQUIRED',
                connected: false,
                permissions: [],
                missingPermissions: INSTAGRAM_CONTENT_SCOPES,
                lastCheckedAt: Date.now(),
            };
        }
        const token = snapshot.data() as StoredToken;
        const expiresAt = typeof token.expiresAt === 'number' ? token.expiresAt : undefined;
        const isExpired = !!expiresAt && expiresAt <= Date.now();

        const requiredScopes = INSTAGRAM_CONTENT_SCOPES;

        let activePermissions: string[] = Array.isArray(token.permissions) ? (token.permissions as string[]) : [];

        if (token.accessToken && !isExpired && activePermissions.length === 0) {
            try {
                const res = await fetch(`https://graph.facebook.com/v23.0/me/permissions?access_token=${encodeURIComponent(token.accessToken)}`, {
                    signal: AbortSignal.timeout(15_000),
                });
                if (res.ok) {
                    const body = await res.json() as { data?: Array<{ permission?: string; status?: string }> };
                    activePermissions = (body.data ?? [])
                        .filter(p => p.status === 'granted' && p.permission)
                        .map(p => p.permission!);
                    // Update stored permissions array
                    await tokenPath(uid, 'instagram').set({ permissions: activePermissions }, { merge: true });
                }
            } catch (e) {
                logger.warn('[auditInstagramConnectionCallable] Permission check failed:', e);
            }
        }

        const missingPermissions = requiredScopes.filter(scope => !activePermissions.includes(scope));

        let status: 'HEALTHY' | 'RECONNECT_REQUIRED' | 'MISSING_PERMISSIONS' | 'EXPIRED' = 'HEALTHY';
        if (isExpired) status = 'EXPIRED';
        else if (!token.accessToken) status = 'RECONNECT_REQUIRED';
        else if (missingPermissions.length > 0) status = 'MISSING_PERMISSIONS';

        return {
            status,
            connected: status === 'HEALTHY' || status === 'MISSING_PERMISSIONS',
            igUserId: typeof token.igUserId === 'string' ? token.igUserId : undefined,
            facebookPageId: typeof token.facebookPageId === 'string' ? token.facebookPageId : undefined,
            instagramUsername: typeof token.instagramUsername === 'string' ? token.instagramUsername : undefined,
            permissions: activePermissions,
            missingPermissions,
            expiresAt,
            lastCheckedAt: Date.now(),
        };
    });

/** Authenticated server-side proxy for Instagram Graph API analytics calls. */
export const instagramAnalyticsProxy = onCall(
    { enforceAppCheck: false, secrets: ALL_SECRETS, timeoutSeconds: 30, memory: '512MiB', cpu: 'gcf_gen1', concurrency: 1 },
    async (request) => {
        validateAppCheckV2(request);
        const uid = assertAuth(request);
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: uid,
                policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
                operationId: `instagramAnalyticsProxy:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }

        const snap = await tokenPath(uid, 'instagram').get();
        if (!snap.exists) {
            throw new HttpsError('not-found', 'Instagram account is not connected.');
        }

        const stored = snap.data() as StoredToken;
        if (!stored.accessToken) {
            throw new HttpsError('failed-precondition', 'Instagram account has no valid access token. Please reconnect.');
        }

        if (typeof stored.expiresAt === 'number' && stored.expiresAt <= Date.now()) {
            throw new HttpsError('unauthenticated', 'Instagram token expired — please reconnect.');
        }

        const { endpoint, params } = (request.data ?? {}) as {
            endpoint?: string;
            params?: {
                igUserId?: string;
                limit?: number;
                mediaId?: string;
                since?: number;
                until?: number;
            };
        };

        if (!endpoint || typeof endpoint !== 'string') {
            throw new HttpsError('invalid-argument', 'Missing endpoint.');
        }

        const token = stored.accessToken;
        const defaultIgUserId = typeof stored.igUserId === 'string' ? stored.igUserId : '';

        let targetUrl: string;

        switch (endpoint) {
            case 'getUserProfile': {
                const targetIgId = params?.igUserId || defaultIgUserId;
                if (!targetIgId) throw new HttpsError('invalid-argument', 'Missing Instagram user ID.');
                targetUrl = `https://graph.facebook.com/v23.0/${encodeURIComponent(targetIgId)}?fields=id,username,name,biography,followers_count,follows_count,media_count,profile_picture_url,website&access_token=${encodeURIComponent(token)}`;
                break;
            }
            case 'getReels': {
                const targetIgId = params?.igUserId || defaultIgUserId;
                if (!targetIgId) throw new HttpsError('invalid-argument', 'Missing Instagram user ID.');
                const limit = Math.min(Math.max(Number(params?.limit) || 20, 1), 100);
                const fields = 'id,media_type,media_product_type,caption,timestamp,permalink,thumbnail_url,like_count,comments_count';
                targetUrl = `https://graph.facebook.com/v23.0/${encodeURIComponent(targetIgId)}/media?fields=${fields}&limit=${limit}&access_token=${encodeURIComponent(token)}`;
                break;
            }
            case 'getReelInsights': {
                const mediaId = params?.mediaId;
                if (!mediaId || typeof mediaId !== 'string') throw new HttpsError('invalid-argument', 'mediaId is required.');
                const metrics = 'plays,reach,impressions,likes,comments,shares,saved';
                targetUrl = `https://graph.facebook.com/v23.0/${encodeURIComponent(mediaId)}/insights?metric=${metrics}&period=lifetime&access_token=${encodeURIComponent(token)}`;
                break;
            }
            case 'getAccountDailyInsights': {
                const targetIgId = params?.igUserId || defaultIgUserId;
                if (!targetIgId) throw new HttpsError('invalid-argument', 'Missing Instagram user ID.');
                const since = Number(params?.since) || Math.floor(Date.now() / 1000) - 30 * 24 * 3600;
                const until = Number(params?.until) || Math.floor(Date.now() / 1000);
                const metrics = 'impressions,reach,profile_views';
                targetUrl = `https://graph.facebook.com/v23.0/${encodeURIComponent(targetIgId)}/insights?metric=${metrics}&period=day&since=${since}&until=${until}&access_token=${encodeURIComponent(token)}`;
                break;
            }
            default:
                throw new HttpsError('invalid-argument', `Unsupported Instagram analytics endpoint: ${endpoint}`);
        }

        const res = await fetch(targetUrl, { signal: AbortSignal.timeout(15_000) });
        if (res.status === 401 || res.status === 190) {
            throw new HttpsError('unauthenticated', 'Instagram token expired — please reconnect.');
        }
        if (res.status === 429) {
            throw new HttpsError('resource-exhausted', 'Instagram API rate limit hit. Please wait before retrying.');
        }
        if (!res.ok) {
            const err = await res.text().catch(() => res.statusText);
            throw new HttpsError('internal', `Instagram Graph API error ${res.status}: ${err}`);
        }

        const data = await res.json();
        return { ok: true, data };
    }
);

// ─────────────────────────────────────────────────────────────────────────────
// analyticsRefreshToken
// Refresh an expired access token using the stored refresh token.
// ─────────────────────────────────────────────────────────────────────────────

export const analyticsRefreshToken = onCall(
    { enforceAppCheck: false, secrets: ALL_SECRETS, timeoutSeconds: 30, memory: '512MiB', cpu: 'gcf_gen1', concurrency: 1 },
    async (request) => {
        validateAppCheckV2(request);
        const uid = assertAuth(request);
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: uid,
                policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
                operationId: `analyticsRefreshToken:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        const platform = parseAnalyticsPlatform((request.data as { platform?: unknown } | undefined)?.platform);

        const snap = await tokenPath(uid, platform).get();
        if (!snap.exists) {
            throw new HttpsError("not-found", `No token stored for platform: ${platform}`);
        }

        const stored = snap.data() as StoredToken;
        if (!stored.refreshToken) {
            throw new HttpsError("failed-precondition", "No refresh token available — user must re-authenticate.");
        }

        // Check if still valid (5-min buffer)
        if (stored.expiresAt && stored.expiresAt > Date.now() + 5 * 60 * 1000) {
            return { ok: true, accessToken: stored.accessToken, expiresAt: stored.expiresAt };
        }

        let newAccess: string;
        let newExpiry: number;
        let newRefresh: string | undefined;

        if (platform === "spotify") {
            const r = await refreshSpotifyToken(stored.refreshToken);
            newAccess  = r.access_token;
            newExpiry  = Date.now() + (r.expires_in ?? 3600) * 1000;
            newRefresh = r.refresh_token ?? stored.refreshToken; // Spotify may rotate
        } else if (platform === "tiktok") {
            const r = await refreshTikTokToken(stored.refreshToken);
            newAccess  = r.access_token;
            newExpiry  = Date.now() + (r.expires_in ?? 86400) * 1000;
            newRefresh = r.refresh_token ?? stored.refreshToken;
        } else if (platform === "instagram") {
            throw new HttpsError(
                'failed-precondition',
                'Instagram Graph access requires reconnecting before the Facebook token expires.',
            );
        } else {
            throw new HttpsError('invalid-argument', 'Unsupported analytics platform.');
        }

        // The provider may rotate the refresh token. Two concurrent refreshes
        // (overlapping scheduled syncs + a user-triggered refresh) would both
        // read the old token; the loser's write could store an already-
        // invalidated credential last and permanently disconnect the account.
        // Compare-and-swap the rotated token inside a transaction: if another
        // refresh already rotated it while this call was in flight, keep the
        // newer stored token and only update the short-lived access token.
        const tokenRef = tokenPath(uid, platform);
        const refreshTokenWon = await admin.firestore().runTransaction(async (tx) => {
            const fresh = await tx.get(tokenRef);
            if (!fresh.exists) return false;
            const current = fresh.data() as StoredToken;
            const refreshTokenStillCurrent = current.refreshToken === stored.refreshToken;
            const update = {
                accessToken: newAccess,
                expiresAt: newExpiry,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                ...(refreshTokenStillCurrent ? { refreshToken: newRefresh } : {}),
            };
            if (!refreshTokenStillCurrent) {
                console.warn(`[analyticsRefreshToken] Concurrent refresh already rotated ${platform} tokens — keeping the newer stored refresh token.`);
            }
            tx.update(tokenRef, update);
            return refreshTokenStillCurrent;
        });

        // Mirror the same outcome to socialTokens (ISSUE-766 dual-write).
        // When another refresh won the rotation, the stored credential stays
        // authoritative — writing our stale token anywhere would break the
        // posting path too. Only the short-lived access token is refreshed
        // on both copies in that case.
        if (refreshTokenWon) {
            await storeToken(uid, platform, {
                ...stored,
                accessToken: newAccess,
                refreshToken: newRefresh,
                expiresAt: newExpiry,
            });
        } else {
            const postingPlatforms = ['instagram', 'tiktok', 'youtube'];
            if (postingPlatforms.includes(platform)) {
                await admin.firestore()
                    .collection('users')
                    .doc(uid)
                    .collection('socialTokens')
                    .doc(platform)
                    .set({
                        accessToken: newAccess,
                        expiresAt: newExpiry,
                        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
                    }, { merge: true });
            }
        }

        return { ok: true, accessToken: newAccess, expiresAt: newExpiry };
    });

// ─────────────────────────────────────────────────────────────────────────────
// analyticsRevokeToken
// Disconnect a platform — deletes stored tokens from Firestore.
// ─────────────────────────────────────────────────────────────────────────────

export const analyticsRevokeToken = onCall(
    { enforceAppCheck: false, secrets: ALL_SECRETS, timeoutSeconds: 15, memory: '512MiB', cpu: 'gcf_gen1', concurrency: 1 },
    async (request) => {
        validateAppCheckV2(request);
        const uid = assertAuth(request);
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: uid,
                policy: request.auth?.token?.admin ? 'admin' : 'verified-free',
                operationId: `analyticsRevokeToken:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        const platform = parseAnalyticsPlatform((request.data as { platform?: unknown } | undefined)?.platform);

        // Best-effort revocation at the platform's API
        const snap = await tokenPath(uid, platform).get();
        if (snap.exists) {
            const stored = snap.data() as StoredToken;
            if (platform === "spotify" && stored.accessToken) {
                await revokeSpotifyToken(stored.accessToken).catch((err: unknown) => {
                    logger.warn(`[analyticsRevokeToken] Spotify token revocation failed for user ${uid}:`, err);
                });
            }
            if (platform === 'instagram' && typeof stored.igUserId === 'string') {
                const registryRef = admin.firestore().collection('socialChannelRegistry').doc(`instagram_${stored.igUserId}`);
                const registry = await registryRef.get();
                if (registry.exists && registry.get('ownerId') === uid) await registryRef.delete();
            }
        }

        await tokenPath(uid, platform).delete();
        await admin.firestore().collection('users').doc(uid).collection('socialTokens').doc(platform).delete();
        return { ok: true };
    });

// ─────────────────────────────────────────────────────────────────────────────
// Platform-specific token operations
// ─────────────────────────────────────────────────────────────────────────────

interface SpotifyTokenResponse {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    scope: string;
    token_type: string;
}

interface TikTokTokenResponse {
    access_token: string;
    refresh_token: string;
    expires_in: number;
    open_id: string;
    scope: string;
}

interface StoredToken {
    accessToken: string;
    refreshToken?: string;
    expiresAt?: number;
    scope?: string;
    openId?: string;
    [key: string]: unknown;
}

interface PendingInstagramIntent {
    platform: 'instagram';
    accessToken: string;
    tokenExpiresIn: number;
    pages: InstagramPageOption[];
    adAccountId?: string;
    expiresAt: admin.firestore.Timestamp;
}

function isSafeIdentifier(value: unknown): value is string {
    return typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);
}

function metaConnectionError(error: MetaInstagramConnectionError): HttpsError {
    const status = error.code === 'META_TOKEN_EXCHANGE_FAILED' ? 'internal' : 'failed-precondition';
    return new HttpsError(status, error.message, {
        code: error.code,
        pages: error.pages,
    });
}

async function createPendingInstagramIntent(
    uid: string,
    accessToken: string,
    tokenExpiresIn: number,
    pages: InstagramPageOption[],
    adAccountId?: string,
): Promise<string> {
    const intentId = randomUUID();
    await pendingInstagramIntentPath(uid, intentId).create({
        platform: 'instagram',
        accessToken,
        tokenExpiresIn,
        pages,
        ...(adAccountId ? { adAccountId } : {}),
        expiresAt: admin.firestore.Timestamp.fromMillis(Date.now() + PENDING_INSTAGRAM_INTENT_TTL_MS),
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return intentId;
}

async function consumePendingInstagramIntent(uid: string, intentId: string): Promise<PendingInstagramIntent> {
    const intentRef = pendingInstagramIntentPath(uid, intentId);
    const intent = await admin.firestore().runTransaction(async transaction => {
        const snapshot = await transaction.get(intentRef);
        if (!snapshot.exists) return undefined;
        const candidate = snapshot.data() as PendingInstagramIntent;
        if (candidate.platform !== 'instagram' || !candidate.expiresAt || candidate.expiresAt.toMillis() <= Date.now()) {
            transaction.delete(intentRef);
            return undefined;
        }
        transaction.delete(intentRef);
        return candidate;
    });
    if (!intent) {
        throw new HttpsError('not-found', 'Instagram Page selection has expired or was already used. Reconnect Instagram and try again.');
    }
    return intent;
}

function connectionFromPage(
    accessToken: string,
    expiresIn: number,
    page: InstagramPageOption,
    adAccountId?: string,
): FacebookInstagramConnection {
    return {
        accessToken,
        expiresIn,
        facebookPageId: page.facebookPageId,
        igUserId: page.instagramBusinessAccountId,
        ...(page.instagramUsername ? { instagramUsername: page.instagramUsername } : {}),
        ...(adAccountId ? { adAccountId } : {}),
    };
}

async function storeInstagramConnection(uid: string, connection: FacebookInstagramConnection): Promise<void> {
    // Content/analytics OAuth does not authorize messaging. Persist the genuine
    // connection without subscribing to messaging webhooks or creating an inbox
    // routing registry. Messaging requires its own explicitly authorized setup.
    await storeToken(uid, 'instagram', {
        accessToken: connection.accessToken,
        expiresAt: Date.now() + connection.expiresIn * 1000,
        igUserId: connection.igUserId,
        facebookPageId: connection.facebookPageId,
        ...(connection.instagramUsername ? { instagramUsername: connection.instagramUsername } : {}),
        ...(connection.adAccountId ? { adAccountId: connection.adAccountId } : {}),
    });
}

function instagramConnectionResponse(connection: FacebookInstagramConnection) {
    return {
        ok: true,
        expiresIn: connection.expiresIn,
        facebookPageId: connection.facebookPageId,
        ...(connection.instagramUsername ? { instagramUsername: connection.instagramUsername } : {}),
        ...(connection.adAccountId ? { adAccountId: connection.adAccountId } : {}),
    };
}

async function exchangeSpotifyCode(
    code: string,
    redirectUri: string,
    codeVerifier?: string
): Promise<SpotifyTokenResponse> {
    const params = new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
        client_id: spotifyClientId.value(),
        ...(codeVerifier
            ? { code_verifier: codeVerifier }                     // PKCE path
            : { client_secret: spotifyClientSecret.value() }),    // Auth code path
    });

    const res = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
        signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
        const err = await res.text();
        throw new HttpsError("internal", `Spotify token exchange failed: ${err}`);
    }
    return res.json() as Promise<SpotifyTokenResponse>;
}

async function refreshSpotifyToken(refreshToken: string): Promise<SpotifyTokenResponse> {
    const params = new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: refreshToken,
        client_id: spotifyClientId.value(),
        client_secret: spotifyClientSecret.value(),
    });

    const res = await fetch("https://accounts.spotify.com/api/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: params.toString(),
        signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
        const err = await res.text();
        throw new HttpsError("internal", `Spotify refresh failed: ${err}`);
    }
    return res.json() as Promise<SpotifyTokenResponse>;
}

async function revokeSpotifyToken(accessToken: string): Promise<void> {
    await fetch(`https://accounts.spotify.com/api/token`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${accessToken}` },
        signal: AbortSignal.timeout(15_000),
    }).catch((err: unknown) => {
        logger.warn('[revokeSpotifyToken] Network request failed for Spotify token deletion:', err);
    });
}

async function exchangeTikTokCode(code: string, redirectUri: string): Promise<TikTokTokenResponse> {
    const res = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            client_key: tiktokClientKey.value(),
            client_secret: tiktokClientSecret.value(),
            code,
            grant_type: "authorization_code",
            redirect_uri: redirectUri,
        }).toString(),
        signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
        const err = await res.text();
        throw new HttpsError("internal", `TikTok token exchange failed: ${err}`);
    }

    const body = await res.json() as { data: TikTokTokenResponse };
    return body.data;
}

async function refreshTikTokToken(refreshToken: string): Promise<TikTokTokenResponse> {
    const res = await fetch("https://open.tiktokapis.com/v2/oauth/token/", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            client_key: tiktokClientKey.value(),
            client_secret: tiktokClientSecret.value(),
            grant_type: "refresh_token",
            refresh_token: refreshToken,
        }).toString(),
        signal: AbortSignal.timeout(15_000),
    });

    if (!res.ok) {
        const err = await res.text();
        throw new HttpsError("internal", `TikTok refresh failed: ${err}`);
    }
    const body = await res.json() as { data: TikTokTokenResponse };
    return body.data;
}

// ─────────────────────────────────────────────────────────────────────────────
// Instagram Graph API token operations
// ─────────────────────────────────────────────────────────────────────────────

// ── Firestore helpers ─────────────────────────────────────────────────────────

async function storeToken(uid: string, platform: string, token: StoredToken): Promise<void> {
    const tokenData = {
        ...token,
        platform,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        connectedAt: admin.firestore.FieldValue.serverTimestamp(),
    };

    await tokenPath(uid, platform).set(tokenData, { merge: true });

    // Dual-write to socialTokens for platforms that support posting (ISSUE-766 Layer 1 fix)
    const postingPlatforms = ['instagram', 'tiktok', 'youtube'];
    if (postingPlatforms.includes(platform)) {
        const socialTokenPath = admin.firestore()
            .collection('users')
            .doc(uid)
            .collection('socialTokens')
            .doc(platform);
        await socialTokenPath.set(tokenData, { merge: true });
    }
}
