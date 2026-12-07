import React, { useMemo } from 'react';
import { FileText, TrendingUp } from 'lucide-react';
import type { EarningsSummary } from '@/services/revenue/schema';
import { earnedPerStream, hasStatementData } from '@/modules/finance/components/royaltyStatementFigures';

/* ================================================================== */
/*  Royalties from the artist's own statements (ISSUE-1771)            */
/*                                                                     */
/*  Every figure here comes from uploaded royalty statements. The view */
/*  this replaces drew a 30-day "actual" stream history and a forecast */
/*  from the number of releases and a fixed per-stream rate. No        */
/*  forecast is shown: statements are stored per period, not per day,  */
/*  so there is no real series to project from yet (ISSUE-1822).       */
/* ================================================================== */

const MAX_ROWS = 8;

interface RoyaltyStatementSummaryProps {
    earningsSummary: EarningsSummary | null | undefined;
    loading: boolean;
    onOpenStatements?: () => void;
}

function formatMoney(amount: number, currencyCode: string): string {
    try {
        return new Intl.NumberFormat('en-US', { style: 'currency', currency: currencyCode }).format(amount);
    } catch {
        // An unrecognised currency code from a statement is shown as written, never guessed.
        return `${amount.toFixed(2)} ${currencyCode}`;
    }
}

function formatRate(rate: number | null, currencyCode: string): string {
    if (rate === null) return '—';
    try {
        return new Intl.NumberFormat('en-US', {
            style: 'currency',
            currency: currencyCode,
            minimumFractionDigits: 4,
            maximumFractionDigits: 5,
        }).format(rate);
    } catch {
        return `${rate.toFixed(5)} ${currencyCode}`;
    }
}

function formatPeriod(summary: EarningsSummary): string | null {
    const { startDate, endDate } = summary.period;
    if (!startDate || !endDate) return null;
    return startDate === endDate ? startDate : `${startDate} to ${endDate}`;
}

export function RoyaltyStatementSummary({ earningsSummary, loading, onOpenStatements }: RoyaltyStatementSummaryProps) {
    const releases = useMemo(
        () => [...(earningsSummary?.byRelease ?? [])].sort((a, b) => b.revenue - a.revenue).slice(0, MAX_ROWS),
        [earningsSummary],
    );
    const platforms = useMemo(
        () => [...(earningsSummary?.byPlatform ?? [])].sort((a, b) => b.revenue - a.revenue).slice(0, MAX_ROWS),
        [earningsSummary],
    );

    const header = (
        <div className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-dept-royalties/10 flex items-center justify-center">
                <TrendingUp size={14} className="text-dept-royalties" />
            </div>
            <div>
                <h2 className="text-sm font-bold text-white">Royalties</h2>
                <p className="text-[10px] text-gray-500">From your uploaded statements</p>
            </div>
        </div>
    );

    if (loading) {
        return (
            <div className="space-y-4">
                {header}
                <p className="text-xs text-gray-500" role="status">Loading your statement totals…</p>
            </div>
        );
    }

    if (!hasStatementData(earningsSummary)) {
        return (
            <div className="space-y-4">
                {header}
                <div
                    data-testid="royalty-statements-empty"
                    className="flex flex-col items-center gap-2 rounded-xl border border-white/5 bg-white/[0.02] px-4 py-8 text-center"
                >
                    <FileText size={18} className="text-gray-600" aria-hidden="true" />
                    <p className="text-xs font-semibold text-gray-400">No statement data yet</p>
                    <p className="max-w-sm text-[11px] text-gray-600">
                        Streams and earnings appear here after you upload a royalty statement from your distributor.
                        Nothing on this screen is estimated.
                    </p>
                    {onOpenStatements && (
                        <button
                            type="button"
                            onClick={onOpenStatements}
                            className="mt-1 rounded-lg bg-dept-royalties/10 px-3 py-1.5 text-xs font-semibold text-dept-royalties hover:bg-dept-royalties/20 focus-visible:outline focus-visible:outline-1 focus-visible:outline-dept-royalties"
                        >
                            Upload a statement
                        </button>
                    )}
                </div>
            </div>
        );
    }

    const currency = earningsSummary.currencyCode;
    const period = formatPeriod(earningsSummary);
    const overallRate = earnedPerStream(earningsSummary.totalNetRevenue, earningsSummary.totalStreams);

    const tiles = [
        { label: 'Net revenue', value: formatMoney(earningsSummary.totalNetRevenue, currency) },
        { label: 'Streams', value: earningsSummary.totalStreams.toLocaleString('en-US') },
        { label: 'Earned per stream', value: formatRate(overallRate, currency) },
    ];

    return (
        <div className="space-y-4" data-testid="royalty-statements-summary">
            {header}
            {period && <p className="text-[11px] text-gray-500">Statement period: {period}</p>}

            <div className="grid grid-cols-3 gap-3">
                {tiles.map(tile => (
                    <div key={tile.label} className="rounded-xl border border-white/5 bg-white/[0.03] p-3">
                        <p className="text-base font-bold text-white">{tile.value}</p>
                        <p className="text-[10px] text-gray-500">{tile.label}</p>
                    </div>
                ))}
            </div>

            {releases.length > 0 && (
                <div className="overflow-hidden rounded-xl border border-white/5">
                    <table className="w-full text-xs">
                        <caption className="sr-only">Earnings by release, from your statements</caption>
                        <thead className="bg-white/[0.03] text-[10px] uppercase tracking-wide text-gray-500">
                            <tr>
                                <th scope="col" className="px-3 py-2 text-left font-bold">Release</th>
                                <th scope="col" className="px-3 py-2 text-right font-bold">Streams</th>
                                <th scope="col" className="px-3 py-2 text-right font-bold">Net</th>
                                <th scope="col" className="px-3 py-2 text-right font-bold">Per stream</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-white/5">
                            {releases.map(release => (
                                <tr key={release.releaseId}>
                                    <td className="px-3 py-2 text-gray-200">{release.releaseName}</td>
                                    <td className="px-3 py-2 text-right text-gray-300">{release.streams.toLocaleString('en-US')}</td>
                                    <td className="px-3 py-2 text-right text-gray-300">{formatMoney(release.revenue, currency)}</td>
                                    <td className="px-3 py-2 text-right text-gray-400">
                                        {formatRate(earnedPerStream(release.revenue, release.streams), currency)}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {platforms.length > 0 && (
                <div>
                    <h3 className="mb-2 text-[10px] font-bold uppercase tracking-widest text-gray-500">By service</h3>
                    <ul className="space-y-1">
                        {platforms.map(platform => (
                            <li key={platform.platformName} className="flex items-center justify-between text-xs">
                                <span className="text-gray-300">{platform.platformName}</span>
                                <span className="text-gray-400">
                                    {platform.streams.toLocaleString('en-US')} streams · {formatMoney(platform.revenue, currency)}
                                </span>
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <p className="text-[11px] text-gray-600">
                No forecast is shown. A forecast needs month-by-month statement history, which is not stored yet.
            </p>
        </div>
    );
}
