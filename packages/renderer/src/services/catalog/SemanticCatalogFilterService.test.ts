import { describe, expect, it, vi, beforeEach } from 'vitest';
import { judgeSemanticCatalogFilter, type TrackSearchItem } from '@/config/typesafeJudgments';
import { filterCatalogWithStatus } from '@/services/catalog/SemanticCatalogFilterService';

vi.mock('@/config/typesafeJudgments', () => ({ judgeSemanticCatalogFilter: vi.fn() }));
const tracks: TrackSearchItem[] = Array.from({ length: 45 }, (_, index) => ({ id: String(index), title: `Track ${index}`, genre: 'Soul', moodTags: ['calm'] }));

describe('catalog meaning search', () => {
    beforeEach(() => vi.resetAllMocks());
    it('evaluates tracks beyond the first twenty and only returns supplied ids', async () => {
        vi.mocked(judgeSemanticCatalogFilter).mockImplementation(async (_query, batch) => batch.some(item => item.id === '44') ? ['44', 'not-in-catalog'] : []);
        const result = await filterCatalogWithStatus('quiet evening', tracks);
        expect(judgeSemanticCatalogFilter).toHaveBeenCalledTimes(3);
        expect(result.items.map(item => item.id)).toEqual(['44']);
        expect(result.usedFallback).toBe(false);
    });
    it('keeps a valid no-match answer distinct from service unavailability', async () => {
        vi.mocked(judgeSemanticCatalogFilter).mockResolvedValue([]);
        expect(await filterCatalogWithStatus('Soul', tracks.slice(0, 2))).toEqual({ items: [], usedFallback: false });
        vi.mocked(judgeSemanticCatalogFilter).mockResolvedValue(null);
        expect((await filterCatalogWithStatus('Soul', tracks.slice(0, 2))).items).toHaveLength(2);
        expect((await filterCatalogWithStatus('Soul', tracks.slice(0, 2))).usedFallback).toBe(true);
    });
    it('does not schedule later batches after cancellation', async () => {
        const controller = new AbortController();
        vi.mocked(judgeSemanticCatalogFilter).mockImplementation(async () => { controller.abort(); return []; });
        await expect(filterCatalogWithStatus('quiet', tracks, controller.signal)).rejects.toThrow();
        expect(judgeSemanticCatalogFilter).toHaveBeenCalledTimes(1);
    });
});
