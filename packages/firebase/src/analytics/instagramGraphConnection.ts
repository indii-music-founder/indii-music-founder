export const META_GRAPH_API_BASE = 'https://graph.facebook.com/v23.0';

export interface InstagramPageOption {
    facebookPageId: string;
    facebookPageName: string;
    instagramBusinessAccountId: string;
    instagramUsername?: string;
}

export interface FacebookInstagramConnection {
    accessToken: string;
    expiresIn: number;
    facebookPageId: string;
    igUserId: string;
    instagramUsername?: string;
    adAccountId?: string;
}

export interface FacebookInstagramResolution {
    accessToken: string;
    expiresIn: number;
    pages: InstagramPageOption[];
    adAccountId?: string;
}

export interface MetaErrorNumbers {
    status?: number;
    code?: number;
    subcode?: number;
}

const INSTAGRAM_CONNECTION_SCOPES = [
    'instagram_basic',
    'instagram_content_publish',
    'pages_show_list',
    'pages_read_engagement',
    'business_management',
] as const;

interface MetaConnectionDiagnostics {
    pageCount: number;
    pagesWithInstagramId: number;
    hasMorePages: boolean;
    missingScopes?: Array<(typeof INSTAGRAM_CONNECTION_SCOPES)[number]>;
}

export class MetaInstagramConnectionError extends Error {
    constructor(
        readonly code: 'META_APP_MISMATCH' | 'META_TOKEN_EXCHANGE_FAILED' | 'NO_LINKED_INSTAGRAM_BUSINESS_ACCOUNT' | 'META_BUSINESS_PAGE_PERMISSION_REQUIRED' | 'PAGE_SELECTION_REQUIRED' | 'INVALID_FACEBOOK_PAGE_SELECTION',
        message: string,
        readonly pages: InstagramPageOption[] = [],
        /** Meta's own error numbers. Never carries a code, token or secret. */
        readonly provider: MetaErrorNumbers = {},
        readonly diagnostics?: MetaConnectionDiagnostics,
    ) {
        super(message);
        this.name = 'MetaInstagramConnectionError';
    }
}

interface FetchResponse {
    ok: boolean;
    status?: number;
    json(): Promise<unknown>;
    text(): Promise<string>;
}

export type GraphFetcher = (url: string, init?: RequestInit) => Promise<FetchResponse>;

interface GraphTokenResponse {
    access_token?: string;
    expires_in?: number;
}

interface FacebookPageResponse {
    paging?: { next?: string };
    data?: Array<{
        id?: string;
        name?: string;
        instagram_business_account?: { id?: string; username?: string };
    }>;
}

function graphUrl(path: string, params: Record<string, string>): string {
    const url = new URL(path.replace(/^\//, ''), `${META_GRAPH_API_BASE}/`);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
}

async function readMetaErrorNumbers(response: FetchResponse): Promise<MetaErrorNumbers> {
    const numbers: MetaErrorNumbers = {};
    if (typeof response.status === 'number') numbers.status = response.status;
    const body = await response.json().catch(() => null) as { error?: { code?: unknown; error_subcode?: unknown } } | null;
    if (typeof body?.error?.code === 'number') numbers.code = body.error.code;
    if (typeof body?.error?.error_subcode === 'number') numbers.subcode = body.error.error_subcode;
    return numbers;
}

/**
 * An authorization code only works for the Meta app that issued it. When the
 * Studio and the server are configured with different apps every reconnect
 * fails, so say so instead of asking the artist to try again.
 */
export function assertSameMetaApp(clientAppId: unknown, serverAppId: string): void {
    if (typeof clientAppId !== 'string' || !clientAppId || clientAppId === serverAppId) return;
    throw new MetaInstagramConnectionError(
        'META_APP_MISMATCH',
        'Instagram connection is misconfigured on our side, so trying again will not help. Please contact support.',
    );
}

async function readGraphToken(fetcher: GraphFetcher, url: string, stage: string): Promise<GraphTokenResponse> {
    const response = await fetcher(url, { signal: AbortSignal.timeout(15_000) });
    if (!response.ok) {
        throw new MetaInstagramConnectionError(
            'META_TOKEN_EXCHANGE_FAILED',
            `Meta ${stage} failed. Reconnect Instagram and try again.`,
            [],
            await readMetaErrorNumbers(response),
        );
    }
    const body = await response.json() as GraphTokenResponse;
    if (!body.access_token) {
        throw new MetaInstagramConnectionError('META_TOKEN_EXCHANGE_FAILED', `Meta ${stage} returned no access token.`);
    }
    return body;
}

function linkedPageOptions(body: FacebookPageResponse): InstagramPageOption[] {
    return (body.data ?? []).flatMap(page => {
        const account = page.instagram_business_account;
        if (!page.id || !page.name || !account?.id) return [];
        return [{
            facebookPageId: page.id,
            facebookPageName: page.name,
            instagramBusinessAccountId: account.id,
            ...(account.username ? { instagramUsername: account.username } : {}),
        }];
    });
}

/**
 * Resolves Facebook Login into the Page-linked Instagram professional account
 * used by the Graph content-publishing endpoints. It never returns a token to
 * the browser; callers persist the result server-side only.
 */
export async function exchangeFacebookInstagramConnection(
    input: { code: string; redirectUri: string; appId: string; appSecret: string; facebookPageId?: string },
    fetcher: GraphFetcher = fetch,
): Promise<FacebookInstagramConnection> {
    const resolution = await resolveFacebookInstagramConnection(input, fetcher);
    if (!input.facebookPageId && resolution.pages.length > 1) {
        throw new MetaInstagramConnectionError('PAGE_SELECTION_REQUIRED', 'Choose the Facebook Page connected to the Instagram account to publish from.', resolution.pages);
    }
    const selected = input.facebookPageId
        ? resolution.pages.find(page => page.facebookPageId === input.facebookPageId)
        : resolution.pages[0];
    if (!selected) {
        throw new MetaInstagramConnectionError('INVALID_FACEBOOK_PAGE_SELECTION', 'The selected Facebook Page is not linked to an authorized Instagram professional account.', resolution.pages);
    }
    return {
        accessToken: resolution.accessToken,
        expiresIn: resolution.expiresIn,
        facebookPageId: selected.facebookPageId,
        igUserId: selected.instagramBusinessAccountId,
        ...(selected.instagramUsername ? { instagramUsername: selected.instagramUsername } : {}),
        ...(resolution.adAccountId ? { adAccountId: resolution.adAccountId } : {}),
    };
}

/** Read only the known scopes and omit diagnostics when Meta cannot report them. */
async function readMissingInstagramScopes(
    fetcher: GraphFetcher,
    accessToken: string,
): Promise<MetaConnectionDiagnostics['missingScopes']> {
    try {
        const response = await fetcher(graphUrl('/me/permissions', { access_token: accessToken }), {
            signal: AbortSignal.timeout(2_000),
        });
        if (!response.ok) return undefined;
        const body = await response.json() as { data?: Array<{ permission: string; status: string }> };
        if (!Array.isArray(body?.data)) return undefined;
        const granted = new Set(body.data.filter(entry => entry.status === 'granted').map(entry => entry.permission));
        return INSTAGRAM_CONNECTION_SCOPES.filter(scope => !granted.has(scope));
    } catch {
        return undefined;
    }
}

/** Resolve the token, Page options, and Ad Account without exposing the token to a client. */
export async function resolveFacebookInstagramConnection(
    input: { code: string; redirectUri: string; appId: string; appSecret: string },
    fetcher: GraphFetcher = fetch,
): Promise<FacebookInstagramResolution> {
    const shortLived = await readGraphToken(fetcher, graphUrl('/oauth/access_token', {
        client_id: input.appId,
        client_secret: input.appSecret,
        redirect_uri: input.redirectUri,
        code: input.code,
    }), 'authorization-code exchange');
    const longLived = await readGraphToken(fetcher, graphUrl('/oauth/access_token', {
        grant_type: 'fb_exchange_token',
        client_id: input.appId,
        client_secret: input.appSecret,
        fb_exchange_token: shortLived.access_token!,
    }), 'long-lived token exchange');
    const pagesResponse = await fetcher(graphUrl('/me/accounts', {
        fields: 'id,name,instagram_business_account{id,username}',
        access_token: longLived.access_token!,
    }), { signal: AbortSignal.timeout(15_000) });
    if (!pagesResponse.ok) {
        throw new MetaInstagramConnectionError(
            'META_TOKEN_EXCHANGE_FAILED',
            'Meta Page lookup failed. Reconnect Instagram and try again.',
            [],
            await readMetaErrorNumbers(pagesResponse),
        );
    }
    const pageResponse = await pagesResponse.json() as FacebookPageResponse;
    const pages = linkedPageOptions(pageResponse);
    if (pages.length === 0) {
        const missingScopes = await readMissingInstagramScopes(fetcher, longLived.access_token!);
        const pageCount = pageResponse.data?.length ?? 0;
        const hasMorePages = Boolean(pageResponse.paging?.next);
        // Meta omits business-owned Pages from /me/accounts without this scope.
        const offerBusinessRetry = pageCount === 0 && !hasMorePages
            && missingScopes?.length === 1 && missingScopes[0] === 'business_management';
        throw new MetaInstagramConnectionError(
            offerBusinessRetry ? 'META_BUSINESS_PAGE_PERMISSION_REQUIRED' : 'NO_LINKED_INSTAGRAM_BUSINESS_ACCOUNT',
            offerBusinessRetry
                ? 'Meta did not return any Facebook Pages. If your Page belongs to a Meta business portfolio, try connecting with business access.'
                : 'No Facebook Page linked to an Instagram professional account was found.',
            [],
            {},
            {
                pageCount,
                pagesWithInstagramId: pageResponse.data?.filter(page => page.instagram_business_account?.id).length ?? 0,
                hasMorePages,
                ...(missingScopes ? { missingScopes } : {}),
            },
        );
    }

    let adAccountId: string | undefined;
    try {
        const adAccountsResponse = await fetcher(graphUrl('/me/adaccounts', {
            fields: 'id,account_id,name',
            access_token: longLived.access_token!,
        }), { signal: AbortSignal.timeout(15_000) });
        if (adAccountsResponse.ok) {
            const body = await adAccountsResponse.json() as {
                data?: Array<{ id?: string; account_id?: string; name?: string }>;
            };
            const firstAccount = body.data?.[0];
            if (firstAccount) {
                const rawId = firstAccount.account_id || (firstAccount.id ? firstAccount.id.replace(/^act_/, '') : '');
                if (rawId) {
                    adAccountId = rawId;
                }
            }
        }
    } catch {
        // Optional / graceful fallback if user has no ad accounts or permissions
    }

    return {
        accessToken: longLived.access_token!,
        expiresIn: longLived.expires_in ?? 5_184_000,
        pages,
        ...(adAccountId ? { adAccountId } : {}),
    };
}
