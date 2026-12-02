import { describe, expect, it, vi } from 'vitest';

import { MetaInstagramConnectionError, assertSameMetaApp, exchangeFacebookInstagramConnection, resolveFacebookInstagramConnection } from './instagramGraphConnection.js';

const input = {
    code: 'authorization-code',
    redirectUri: 'https://app.indii.music/auth/instagram/callback',
    appId: 'meta-app-id',
    appSecret: 'meta-app-secret',
};

function okJson(body: unknown) {
    return { ok: true, json: vi.fn().mockResolvedValue(body), text: vi.fn() } as never;
}

describe('exchangeFacebookInstagramConnection', () => {
    it('uses the Facebook Graph token and Page graph to resolve the publishing account', async () => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(okJson({ access_token: 'short-token', expires_in: 3600 }))
            .mockResolvedValueOnce(okJson({ access_token: 'long-token', expires_in: 5_184_000 }))
            .mockResolvedValueOnce(okJson({ data: [{ id: 'page-1', name: 'indii', instagram_business_account: { id: 'ig-1', username: 'indii_music' } }] }));

        const result = await exchangeFacebookInstagramConnection(input, fetcher);

        expect(result).toMatchObject({
            accessToken: 'long-token',
            facebookPageId: 'page-1',
            igUserId: 'ig-1',
            instagramUsername: 'indii_music',
            expiresIn: 5_184_000,
        });
        expect(fetcher.mock.calls.map(([url]) => String(url))).toEqual([
            expect.stringContaining('graph.facebook.com/v23.0/oauth/access_token'),
            expect.stringContaining('graph.facebook.com/v23.0/oauth/access_token?grant_type=fb_exchange_token'),
            expect.stringContaining('graph.facebook.com/v23.0/me/accounts'),
            expect.stringContaining('graph.facebook.com/v23.0/me/adaccounts'),
        ]);
    });

    it('requires an explicit Page choice when more than one linked account is available', async () => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(okJson({ access_token: 'short-token' }))
            .mockResolvedValueOnce(okJson({ access_token: 'long-token', expires_in: 5_184_000 }))
            .mockResolvedValueOnce(okJson({ data: [
                { id: 'page-1', name: 'indii', instagram_business_account: { id: 'ig-1', username: 'indii_music' } },
                { id: 'page-2', name: 'another', instagram_business_account: { id: 'ig-2', username: 'another_music' } },
            ] }));

        await expect(exchangeFacebookInstagramConnection(input, fetcher)).rejects.toMatchObject({
            code: 'PAGE_SELECTION_REQUIRED',
            pages: [
                { facebookPageId: 'page-1', facebookPageName: 'indii', instagramBusinessAccountId: 'ig-1', instagramUsername: 'indii_music' },
                { facebookPageId: 'page-2', facebookPageName: 'another', instagramBusinessAccountId: 'ig-2', instagramUsername: 'another_music' },
            ],
        } satisfies Partial<MetaInstagramConnectionError>);
    });

    it('keeps the token server-side while returning only safe Page choices for a deferred selection', async () => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(okJson({ access_token: 'short-token' }))
            .mockResolvedValueOnce(okJson({ access_token: 'long-token', expires_in: 5_184_000 }))
            .mockResolvedValueOnce(okJson({ data: [
                { id: 'page-1', name: 'indii', instagram_business_account: { id: 'ig-1', username: 'indii_music' } },
                { id: 'page-2', name: 'another', instagram_business_account: { id: 'ig-2', username: 'another_music' } },
            ] }));

        const result = await resolveFacebookInstagramConnection(input, fetcher);

        expect(result.accessToken).toBe('long-token');
        expect(result.pages).toEqual([
            { facebookPageId: 'page-1', facebookPageName: 'indii', instagramBusinessAccountId: 'ig-1', instagramUsername: 'indii_music' },
            { facebookPageId: 'page-2', facebookPageName: 'another', instagramBusinessAccountId: 'ig-2', instagramUsername: 'another_music' },
        ]);
    });

    it('fails closed when no selected Page is linked to an Instagram professional account', async () => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(okJson({ access_token: 'short-token' }))
            .mockResolvedValueOnce(okJson({ access_token: 'long-token', expires_in: 5_184_000 }))
            .mockResolvedValueOnce(okJson({ data: [{ id: 'page-1', name: 'indii' }] }));

        await expect(exchangeFacebookInstagramConnection({ ...input, facebookPageId: 'page-1' }, fetcher))
            .rejects.toMatchObject({
                code: 'NO_LINKED_INSTAGRAM_BUSINESS_ACCOUNT',
                diagnostics: { pageCount: 1, pagesWithInstagramId: 0, hasMorePages: false },
            } satisfies Partial<MetaInstagramConnectionError>);
    });

    it('distinguishes an empty Page list from a linked-account lookup failure without logging credentials', async () => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(okJson({ access_token: 'short-token' }))
            .mockResolvedValueOnce(okJson({ access_token: 'long-token' }))
            .mockResolvedValueOnce(okJson({ data: [], paging: { next: 'https://example.com/?access_token=long-token' } }))
            .mockResolvedValueOnce(okJson({ data: [
                { permission: 'pages_show_list', status: 'declined' },
                { permission: 'pages_read_engagement', status: 'granted' },
                { permission: 'instagram_basic', status: 'granted' },
                { permission: 'instagram_content_publish', status: 'granted' },
            ] }));

        const failure = await resolveFacebookInstagramConnection(input, fetcher).catch((error: unknown) => error);

        expect(failure).toMatchObject({
            code: 'NO_LINKED_INSTAGRAM_BUSINESS_ACCOUNT',
            diagnostics: {
                pageCount: 0,
                pagesWithInstagramId: 0,
                hasMorePages: true,
                missingScopes: ['pages_show_list', 'business_management'],
            },
        });
        expect(JSON.stringify(failure)).not.toContain('long-token');
    });

    it.each([false, true])('offers business Page authorization only when that scope is missing (granted: %s)', async (businessScopeGranted) => {
        const scopes = ['pages_show_list', 'pages_read_engagement', 'instagram_basic', 'instagram_content_publish'];
        if (businessScopeGranted) scopes.push('business_management');
        const fetcher = vi.fn()
            .mockResolvedValueOnce(okJson({ access_token: 'short-token' }))
            .mockResolvedValueOnce(okJson({ access_token: 'long-token' }))
            .mockResolvedValueOnce(okJson({ data: [] }))
            .mockResolvedValueOnce(okJson({ data: scopes.map(permission => ({ permission, status: 'granted' })) }));

        await expect(resolveFacebookInstagramConnection(input, fetcher)).rejects.toMatchObject({
            code: businessScopeGranted ? 'NO_LINKED_INSTAGRAM_BUSINESS_ACCOUNT' : 'META_BUSINESS_PAGE_PERMISSION_REQUIRED',
        });
    });

    it('resolves and links adAccountId when present from /me/adaccounts', async () => {
        const fetcher = vi.fn()
            .mockResolvedValueOnce(okJson({ access_token: 'short-token', expires_in: 3600 }))
            .mockResolvedValueOnce(okJson({ access_token: 'long-token', expires_in: 5_184_000 }))
            .mockResolvedValueOnce(okJson({ data: [{ id: 'page-1', name: 'indii', instagram_business_account: { id: 'ig-1', username: 'indii_music' } }] }))
            .mockResolvedValueOnce(okJson({ data: [{ id: 'act_1234567890', account_id: '1234567890', name: 'indii Ads' }] }));

        const result = await exchangeFacebookInstagramConnection(input, fetcher);

        expect(result).toMatchObject({
            accessToken: 'long-token',
            facebookPageId: 'page-1',
            igUserId: 'ig-1',
            adAccountId: '1234567890',
        });
        expect(fetcher).toHaveBeenCalledWith(expect.stringContaining('/me/adaccounts'), expect.anything());
    });
});

describe('assertSameMetaApp (ISSUE-1746)', () => {
    it('stops before the exchange when the Studio and the server use different Meta apps', () => {
        expect(() => assertSameMetaApp('111', '222')).toThrow(expect.objectContaining({ code: 'META_APP_MISMATCH' }));
    });

    it('allows the same app, and older clients that do not send one', () => {
        expect(() => assertSameMetaApp('111', '111')).not.toThrow();
        expect(() => assertSameMetaApp(undefined, '222')).not.toThrow();
    });
});

describe('Meta exchange failure (ISSUE-1746)', () => {
    it("keeps only Meta's error numbers", async () => {
        const fetcher = vi.fn().mockResolvedValueOnce({
            ok: false, status: 400, text: vi.fn(),
            json: vi.fn().mockResolvedValue({ error: { code: 100, error_subcode: 36008, message: 'contains authorization-code' } }),
        } as never);

        const failure = await resolveFacebookInstagramConnection(input, fetcher).catch((error: unknown) => error);

        expect(failure).toMatchObject({ code: 'META_TOKEN_EXCHANGE_FAILED', provider: { status: 400, code: 100, subcode: 36008 } });
        expect(JSON.stringify(failure)).not.toContain(input.code);
    });
});
