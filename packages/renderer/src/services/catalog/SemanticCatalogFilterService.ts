import {
    judgeSemanticCatalogFilter,
    type TrackSearchItem,
} from '@/config/typesafeJudgments';

/**
 * Deterministic client-side catalog filter (fallback):
 * Matches search terms across title, genre, and mood tags.
 */
export function filterCatalogDeterministic(
    query: string,
    items: TrackSearchItem[]
): TrackSearchItem[] {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return items;

    const tokens = trimmed.split(/\s+/).filter(Boolean);

    return items.filter((item) => {
        const textToSearch = `${item.title} ${item.genre} ${(item.moodTags || []).join(' ')}`.toLowerCase();
        return tokens.every((token) => textToSearch.includes(token));
    });
}

/**
 * Filter catalog items using fast Jev semantic classification.
 * Falls back immediately to the deterministic token matcher if Jev is unavailable,
 * times out, or returns an incomplete result.
 */
export async function filterCatalogWithStatus(
    query: string,
    items: TrackSearchItem[],
    signal?: AbortSignal,
): Promise<{ items: TrackSearchItem[]; usedFallback: boolean }> {
    const trimmed = query.trim();
    if (!trimmed || items.length === 0) return { items, usedFallback: false };
    try {
        const matchedIds = new Set<string>();
        // The judgment accepts twenty candidates. Evaluate every loaded track,
        // and stop scheduling work when the user changes the search or account.
        for (let start = 0; start < items.length; start += 20) {
            signal?.throwIfAborted();
            const batch = items.slice(start, start + 20);
            const matches = await judgeSemanticCatalogFilter(trimmed, batch);
            signal?.throwIfAborted();
            if (matches === null) return { items: filterCatalogDeterministic(trimmed, items), usedFallback: true };
            const allowed = new Set(batch.map(item => item.id));
            for (const id of matches) if (allowed.has(id)) matchedIds.add(id);
        }
        return { items: items.filter(item => matchedIds.has(item.id)), usedFallback: false };
    } catch {
        signal?.throwIfAborted();
        return { items: filterCatalogDeterministic(trimmed, items), usedFallback: true };
    }
}

export async function filterCatalogSemantically(query: string, items: TrackSearchItem[]): Promise<TrackSearchItem[]> {
    return (await filterCatalogWithStatus(query, items)).items;
}
