import type { EarningsSummary } from '@/services/revenue/schema';

/** True once an uploaded statement has reported anything. An all-zero summary counts as empty. */
export function hasStatementData(summary: EarningsSummary | null | undefined): summary is EarningsSummary {
    if (!summary) return false;
    return (summary.totalStreams ?? 0) > 0
        || (summary.totalNetRevenue ?? 0) !== 0
        || (summary.byRelease?.length ?? 0) > 0;
}

/** Net revenue divided by streams, from the artist's own statements. Null when there are no streams. */
export function earnedPerStream(revenue: number, streams: number): number | null {
    if (!Number.isFinite(revenue) || !Number.isFinite(streams) || streams <= 0) return null;
    return revenue / streams;
}
