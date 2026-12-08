import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@/utils/async', async (orig) => ({ ...(await orig<typeof import('@/utils/async')>()), delay: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/services/firebase', () => ({ auth: { currentUser: null }, appCheck: null }));

const { GeminiRetrieval } = await import('@/services/rag/GeminiRetrievalService');

const reply = (status: number, body: string) => new Response(body, { status, statusText: String(status) });

describe('GeminiRetrieval.listFiles (ISSUE-1800)', () => {
    const fetchMock = vi.fn();
    beforeEach(() => { fetchMock.mockReset(); vi.stubGlobal('fetch', fetchMock); });
    afterEach(() => vi.unstubAllGlobals());

    it('returns no legacy files after one call when the proxy is switched off', async () => {
        fetchMock.mockImplementation(async () => reply(503, JSON.stringify({ code: 'VERTEX_RAG_MIGRATION_REQUIRED', error: 'off' })));

        await expect(GeminiRetrieval.listFiles()).resolves.toEqual({ files: [] });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('retries another 5xx three times in total, not again as a network error', async () => {
        fetchMock.mockImplementation(async () => reply(500, 'boom'));

        await expect(GeminiRetrieval.listFiles()).rejects.toThrow('500');
        expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('still retries a network failure', async () => {
        fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockImplementationOnce(async () => reply(200, JSON.stringify({ files: [] })));

        await expect(GeminiRetrieval.listFiles()).resolves.toEqual({ files: [] });
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });
});
