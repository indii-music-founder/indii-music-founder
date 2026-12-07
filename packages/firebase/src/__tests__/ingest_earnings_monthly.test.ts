import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({
    apps: [{}],
    initializeApp: vi.fn(),
    firestore: Object.assign(vi.fn(), {
        FieldValue: { serverTimestamp: vi.fn(() => 'SERVER_TIMESTAMP') },
    }),
}));

vi.mock('firebase-functions/v2/https', () => ({
    onCall: vi.fn((_options: unknown, handler: unknown) => handler),
    HttpsError: class HttpsError extends Error {
        constructor(public code: string, message: string) {
            super(message);
        }
    },
}));

import type { NormalizedStatementReport } from '@indii/shared/dist/foundry/types.js';
import {
    EARNINGS_BREAKDOWN_VERSION,
    processEarningsReport,
    salePeriodOf,
    sanitizeEarningsReport,
    type EarningsMonthBreakdown,
} from '../functions/finance/ingestEarningsReport';
import { mapNormalizedStatementToEarningsReport } from '../functions/finance/normalizedStatementMapper';

/**
 * ISSUE-1822: a statement that spans several months used to collapse into one
 * record per song for the whole span, so no monthly series existed. These tests
 * pin the per-month breakdown and the integer totals.
 */

const ISRC = 'USABC2600001';

function row(id: string, salePeriod: string | undefined, streams: number, gross: number, fee = 0) {
    return {
        transactionId: id,
        resourceId: { isrc: ISRC },
        usageType: 'OnDemandStream',
        usageCount: streams,
        revenueAmount: gross,
        distributorFeeAmount: fee,
        netRevenueAmount: gross - fee,
        currencyCode: 'USD',
        territoryCode: 'US',
        serviceName: 'Example DSP',
        ...(salePeriod === undefined ? {} : { salePeriod }),
    };
}

function report(rows: ReturnType<typeof row>[]) {
    return {
        reportId: 'RPT-MONTHLY',
        senderId: 'PADPIDA2013021901W',
        recipientId: 'PA-DPIDA-INDII',
        reportingPeriod: { startDate: '2026-01-01', endDate: '2026-03-31' },
        reportCreatedDateTime: '2026-04-15T12:00:00.000Z',
        currencyCode: 'USD',
        summary: {
            totalUsageCount: rows.reduce((sum, r) => sum + r.usageCount, 0),
            totalRevenue: rows.reduce((sum, r) => sum + r.revenueAmount, 0),
        },
        transactions: rows,
    };
}

function fakeFirestore() {
    const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
    const receipt = { path: 'dsr_processed_reports/receipt', get: vi.fn(async () => ({ exists: false })) };
    const tracksQuery = {
        get: vi.fn(async () => ({ docs: [{ id: 'track-1', data: () => ({ isrc: ISRC, upc: '012345678901' }) }] })),
    };
    const firestore = {
        collection: vi.fn((name: string) => {
            if (name === 'dsr_processed_reports') return { doc: vi.fn(() => receipt) };
            if (name === 'earnings') return { doc: vi.fn((id: string) => ({ path: `earnings/${id}` })) };
            if (name === 'users/owner-1/musicCatalogEvents') {
                return { doc: vi.fn((id: string) => ({ path: `users/owner-1/musicCatalogEvents/${id}` })) };
            }
            if (name === 'users') {
                return { doc: vi.fn(() => ({ collection: vi.fn(() => ({ where: vi.fn(() => tracksQuery) })) })) };
            }
            throw new Error(`Unexpected collection ${name}`);
        }),
        batch: vi.fn(() => ({
            set: vi.fn((target: { path: string }, data: Record<string, unknown>) => { writes.push({ path: target.path, data }); }),
            create: vi.fn(),
            commit: vi.fn(async () => undefined),
        })),
    };
    return { firestore, writes };
}

async function ingest(rows: ReturnType<typeof row>[]) {
    const { firestore, writes } = fakeFirestore();
    await processEarningsReport('owner-1', report(rows), firestore as never);
    const earnings = writes.find(write => write.path.startsWith('earnings/'));
    if (!earnings) throw new Error('no earnings record was written');
    return earnings.data;
}

describe('salePeriodOf', () => {
    it('accepts a calendar month and nothing else', () => {
        expect(salePeriodOf('2026-01')).toBe('2026-01');
        expect(salePeriodOf(' 2026-12 ')).toBe('2026-12');
        expect(salePeriodOf('2026-13')).toBeUndefined();
        expect(salePeriodOf('2026-1')).toBeUndefined();
        expect(salePeriodOf('Jan 2026')).toBeUndefined();
        expect(salePeriodOf(202601)).toBeUndefined();
        expect(salePeriodOf(undefined)).toBeUndefined();
    });
});

describe('sanitizeEarningsReport sale month', () => {
    it('keeps a valid sale month and drops an invalid one without rejecting the statement', () => {
        const sanitized = sanitizeEarningsReport(report([
            row('TX-1', '2026-01', 100, 1),
            row('TX-2', 'January', 50, 0.5),
        ]));
        expect(sanitized.transactions.map(t => t.salePeriod)).toEqual(['2026-01', undefined]);
    });
});

describe('processEarningsReport monthly breakdown', () => {
    it('writes one entry per sale month that add up to the record totals', async () => {
        const data = await ingest([
            row('TX-1', '2026-01', 1000, 4, 0.4),
            row('TX-2', '2026-01', 500, 2, 0.2),
            row('TX-3', '2026-02', 2000, 8, 0.8),
            row('TX-4', '2026-03', 250, 1, 0.1),
        ]);

        expect(data.breakdownVersion).toBe(EARNINGS_BREAKDOWN_VERSION);
        const months = data.months as Record<string, EarningsMonthBreakdown>;
        expect(Object.keys(months)).toEqual(['2026-01', '2026-02', '2026-03']);
        expect(months['2026-01']).toEqual({ streams: 1500, downloads: 0, grossMicros: 6_000_000, feeMicros: 600_000, netMicros: 5_400_000 });
        expect(months['2026-02']).toEqual({ streams: 2000, downloads: 0, grossMicros: 8_000_000, feeMicros: 800_000, netMicros: 7_200_000 });

        const sum = (key: keyof EarningsMonthBreakdown) => Object.values(months).reduce((total, month) => total + month[key], 0);
        expect(sum('streams')).toBe(data.streams);
        expect(sum('netMicros')).toBe(data.netRevenueMicros);
        expect(sum('grossMicros')).toBe(data.grossRevenueMicros);
        expect(sum('feeMicros')).toBe(data.distributorFeeMicros);
        expect(data.netMicrosWithoutMonth).toBe(0);
    });

    it('stores exact integer totals beside the existing decimal fields', async () => {
        const data = await ingest([row('TX-1', '2026-01', 3, 0.01), row('TX-2', '2026-02', 3, 0.02)]);

        expect(data.netRevenueMicros).toBe(30_000);
        expect(Number.isInteger(data.netRevenueMicros)).toBe(true);
        expect(data.netRevenue).toBeCloseTo(0.03, 10);
    });

    it('counts a row with no sale month in the totals, in no month, and says how much that is', async () => {
        const data = await ingest([
            row('TX-1', '2026-01', 100, 1),
            row('TX-2', undefined, 40, 0.5),
        ]);

        const months = data.months as Record<string, EarningsMonthBreakdown>;
        expect(Object.keys(months)).toEqual(['2026-01']);
        expect(data.streams).toBe(140);
        expect(data.netRevenueMicros).toBe(1_500_000);
        expect(data.netMicrosWithoutMonth).toBe(500_000);
    });
});

describe('mapNormalizedStatementToEarningsReport sale month', () => {
    it("passes each row's own sale month through, across a year boundary", () => {
        const base = {
            sourceHash: 'h',
            isrc: 'USABC2200001',
            trackTitle: 'Song',
            artistName: 'Artist',
            dspName: 'Spotify',
            transactionType: 'stream' as const,
            quantity: 10,
            grossRevenue: 1,
            distributorFee: 0,
            netRevenue: 1,
            currency: 'USD',
            territory: 'US',
            rawSourceFields: { 'Reporting Date': '2022-01-15' },
        };
        const statement: NormalizedStatementReport = {
            formatId: 'distrokid_statement',
            adapterVersion: '2026.1',
            reportId: 'parser-id',
            reportingEntity: 'DistroKid',
            currency: 'USD',
            totalGrossRevenue: 2,
            totalDistributorFees: 0,
            totalNetRevenue: 2,
            totalQuantity: 20,
            totalStreams: 20,
            totalDownloads: 0,
            periodStart: 'Dec',
            periodEnd: 'Jan',
            transactions: [
                { ...base, sourceLineIndex: 2, transactionId: 'TX-A', salePeriodStart: 'Jan' },
                { ...base, sourceLineIndex: 3, transactionId: 'TX-B', salePeriodStart: 'Dec' },
            ],
            quarantinedRows: [],
            provenance: { deterministicHash: 'abc', parsedAt: '2022-01-20T00:00:00.000Z' },
        } as unknown as NormalizedStatementReport;

        const mapped = mapNormalizedStatementToEarningsReport(statement, 'source');

        expect(mapped.transactions.map(t => t.salePeriod)).toEqual(['2022-01', '2021-12']);
        expect(mapped.reportingPeriod).toEqual({ startDate: '2021-12-01', endDate: '2022-01-31' });
        // The mapped report still passes ledger validation with the new field.
        expect(sanitizeEarningsReport(mapped).transactions.map(t => t.salePeriod)).toEqual(['2022-01', '2021-12']);
    });
});
