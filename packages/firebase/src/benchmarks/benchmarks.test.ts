import { describe, expect, it } from 'vitest';
import { BENCHMARK_CONSENT_VERSION, type BenchmarkMetric } from '@indii/shared';
import { createFakeFirestore } from '../functions/finance/payouts/__tests__/fakeFirestore';
import {
    BENCHMARK_CONSENTS_COLLECTION,
    MAX_BENCHMARK_EVENTS_PER_TYPE,
    adOutcomeBands,
    adSpendPerRelease,
    buildBenchmarkReport,
    readBenchmarkConsent,
    releaseLeadTimes,
    setBenchmarkConsent,
    timesToFullySigned,
    type BenchmarkEvent,
} from './benchmarks';

const NOW = new Date('2026-12-04T12:00:00.000Z');
const DAY = 86_400;

function lifecycle(master: string, to: string, occurredAt: string, lifecycleVersion: number): BenchmarkEvent {
    return { eventType: 'master.lifecycle_changed', subject: { entityId: `master:${master}` }, occurredAt, details: { to, lifecycleVersion } };
}
function agreement(id: string, eventType: string, occurredAt: string): BenchmarkEvent {
    return { eventType, subject: { entityId: `agreement:${id}` }, occurredAt, details: {} };
}
function adSpend(releaseId: string, committedCents: number, occurredAt = '2026-11-01T00:00:00.000Z', currency = 'USD'): BenchmarkEvent {
    return { eventType: 'ad_spend.committed', subject: { entityId: 'campaign:c' }, occurredAt, details: { releaseId, committedCents, currency } };
}

/** An ad commitment promoting one ISRC, as `ad_spend.committed` records it. */
function promoted(isrc: string | null, committedCents: number, occurredAt: string, currency = 'USD'): BenchmarkEvent {
    return { eventType: 'ad_spend.committed', subject: { entityId: 'campaign:c' }, occurredAt, details: { releaseId: 'rel', isrc, currency, committedCents } };
}
/** A statement's ingest event with net micros per ISRC. */
function statement(batch: string, periodEnd: string, net: Record<string, number>, extra: Record<string, unknown> = {}): BenchmarkEvent {
    const isrcs = Object.keys(net).sort();
    return {
        eventType: 'royalty_ledger.updated',
        subject: { entityId: `royalty_report:${batch}` },
        occurredAt: '2026-11-20T00:00:00.000Z',
        details: { periodEnd, currencyCode: 'USD', isrcs, isrcNetMicros: isrcs.map(isrc => net[isrc]!), isrcsTruncated: false, ...extra },
    };
}

/** A fake Firestore that also records every collection path the code queries. */
function setup() {
    const fake = createFakeFirestore();
    const queried: string[] = [];
    const original = fake.firestore.collection.bind(fake.firestore);
    (fake.firestore as unknown as { collection: (path: string) => unknown }).collection = (path: string) => {
        queried.push(path);
        return original(path);
    };
    let eventId = 0;
    const seedEvents = (uid: string, events: BenchmarkEvent[]) => {
        for (const event of events) fake.docs.set(`users/${uid}/musicCatalogEvents/e${++eventId}`, event as Record<string, unknown>);
    };
    const optIn = (uid: string, version = BENCHMARK_CONSENT_VERSION) => fake.docs.set(`${BENCHMARK_CONSENTS_COLLECTION}/${uid}`, {
        uid, optedIn: true, consentVersion: version, countingVersion: version, updatedAt: NOW.toISOString(),
    });
    return { ...fake, queried, seedEvents, optIn };
}

/** One master released `days` days after ingestion. */
const releasedAfter = (master: string, days: number) => [
    lifecycle(master, 'INGESTED', '2026-10-01T00:00:00.000Z', 1),
    lifecycle(master, 'DISTRIBUTION_READY', new Date(Date.parse('2026-10-01T00:00:00.000Z') + days * DAY * 1000).toISOString(), 5),
];

const metric = (metrics: BenchmarkMetric[], id: BenchmarkMetric['metric']) => metrics.find(entry => entry.metric === id)!;

describe('benchmark consent (BOS plan §6.2)', () => {
    it('starts opted out, records an opt-in under the current version, and keeps a history of each choice', async () => {
        const { firestore, docs } = setup();

        expect(await readBenchmarkConsent(firestore, 'artist-1')).toEqual({
            optedIn: false, consentVersion: null, currentVersion: BENCHMARK_CONSENT_VERSION, counting: false, updatedAt: null,
        });

        const optedIn = await setBenchmarkConsent(firestore, 'artist-1', true, NOW);
        expect(optedIn).toMatchObject({ optedIn: true, consentVersion: BENCHMARK_CONSENT_VERSION, counting: true, updatedAt: NOW.toISOString() });
        expect(docs.get('benchmarkConsents/artist-1')).toMatchObject({ uid: 'artist-1', countingVersion: BENCHMARK_CONSENT_VERSION });

        const later = new Date(NOW.getTime() + 60_000);
        const optedOut = await setBenchmarkConsent(firestore, 'artist-1', false, later);
        expect(optedOut).toMatchObject({ optedIn: false, consentVersion: BENCHMARK_CONSENT_VERSION, counting: false });
        expect(docs.get('benchmarkConsents/artist-1')).toMatchObject({ optedIn: false, countingVersion: null });

        const history = [...docs.entries()].filter(([path]) => path.startsWith('benchmarkConsents/artist-1/history/')).map(([, data]) => data);
        expect(history).toEqual([
            { optedIn: true, consentVersion: BENCHMARK_CONSENT_VERSION, at: NOW.toISOString() },
            { optedIn: false, consentVersion: BENCHMARK_CONSENT_VERSION, at: later.toISOString() },
        ]);
        expect(await readBenchmarkConsent(firestore, 'artist-1')).toMatchObject({ optedIn: false, counting: false });
    });

    it('does not count an opt-in given under an older consent version', async () => {
        const { firestore, optIn } = setup();
        optIn('artist-1', '2020-01-01');
        expect(await readBenchmarkConsent(firestore, 'artist-1')).toMatchObject({ optedIn: true, consentVersion: '2020-01-01', counting: false });
    });
});

describe('benchmark metrics from domain events', () => {
    it('measures release lead time from the first INGESTED to the next DISTRIBUTION_READY, per master', () => {
        expect(releaseLeadTimes([
            ...releasedAfter('a', 10),
            // Ready before it was ingested: not a lead time.
            lifecycle('b', 'DISTRIBUTION_READY', '2026-09-01T00:00:00.000Z', 1),
            lifecycle('b', 'INGESTED', '2026-09-02T00:00:00.000Z', 2),
            // Ingested, never ready.
            lifecycle('c', 'INGESTED', '2026-09-02T00:00:00.000Z', 1),
            // Bad timestamp: ignored.
            lifecycle('d', 'INGESTED', 'not a date', 1),
            lifecycle('d', 'DISTRIBUTION_READY', '2026-09-03T00:00:00.000Z', 2),
        ])).toEqual([10 * DAY]);
    });

    it('measures time to fully signed from the first signature request, and skips agreements not yet signed', () => {
        expect(timesToFullySigned([
            agreement('one', 'agreement.signature_requested', '2026-11-01T00:00:00.000Z'),
            agreement('one', 'agreement.signature_requested', '2026-11-02T00:00:00.000Z'),
            agreement('one', 'agreement.signed', '2026-11-04T00:00:00.000Z'),
            agreement('two', 'agreement.signature_requested', '2026-11-01T00:00:00.000Z'),
        ])).toEqual([3 * DAY]);
    });

    it('totals committed ad spend per release and ignores empty or malformed commitments', () => {
        expect(adSpendPerRelease([
            adSpend('r1', 10_000),
            adSpend('r1', 2_500),
            adSpend('r2', 0),
            adSpend('r3', -5),
            adSpend('r4', 1.5),
            { eventType: 'ad_spend.committed', details: { committedCents: 100, currency: 'USD' } },
        ])).toEqual([12_500]);
    });

    it('counts only USD commitments, never adding or converting other currencies', () => {
        expect(adSpendPerRelease([
            adSpend('r1', 10_000),
            adSpend('r1', 10_000, undefined, 'EUR'),
            adSpend('r2', 5_000, undefined, 'eur'),
            adSpend('r3', 7_000, undefined, ' usd '),
            { eventType: 'ad_spend.committed', details: { releaseId: 'r4', committedCents: 100 } },
        ])).toEqual([10_000, 7_000]);
    });
});

describe('ad outcome bands (BOS plan §6.2)', () => {
    const NOW_MS = NOW.getTime();
    const COMMITTED = '2026-08-15T10:00:00.000Z'; // 111 days before NOW

    it('bands net earnings on the promoted ISRC since the campaign against all budget committed for it', () => {
        expect(adOutcomeBands([
            // $100 then $50 committed for one recording: $150 in all, from Aug 15.
            promoted('USABC2600001', 10_000, COMMITTED),
            promoted('US-ABC-26-00001', 5_000, '2026-09-01T00:00:00.000Z'),
            // The July statement ends before the campaign; August's covers it.
            statement('jul', '2026-07-31', { USABC2600001: 900_000_000 }),
            statement('aug', '2026-08-31', { USABC2600001: 100_000_000, USXYZ2600009: 5_000_000 }),
            statement('sep', '2026-09-30', { USABC2600001: 80_000_000 }),
            // The allocation event for the same statement carries no ISRCs and adds nothing.
            { eventType: 'royalty_ledger.updated', subject: { entityId: 'royalty_report:sep' }, occurredAt: '2026-11-21T00:00:00.000Z', details: { stage: 'allocated' } },
        ], NOW_MS)).toEqual([3]); // $180 back on $150: one to two times the spend.
    });

    it('covers every band, including nothing earned and refunds that leave earnings negative', () => {
        const band = (netMicros: number | null) => adOutcomeBands([
            promoted('USABC2600001', 10_000, COMMITTED),
            ...(netMicros === null ? [] : [statement('s', '2026-09-30', { USABC2600001: netMicros })]),
        ], NOW_MS);
        expect([null, -5_000_000, 49_999_999, 50_000_000, 99_999_999, 100_000_000, 199_999_999, 200_000_000].map(band))
            .toEqual([[0], [0], [1], [2], [2], [3], [3], [4]]);
    });

    it('waits until a campaign is 90 days old, and leaves out what it cannot match honestly', () => {
        const recent = new Date(NOW_MS - 89 * DAY * 1000).toISOString();
        expect(adOutcomeBands([
            promoted('USABC2600001', 10_000, recent),
            // Recorded before campaigns named their ISRC, or with no usable amount or currency.
            promoted(null, 10_000, COMMITTED),
            promoted('not-an-isrc', 10_000, COMMITTED),
            promoted('USDEF2600002', 0, COMMITTED),
            promoted('USDEF2600003', 10_000, COMMITTED, 'dollars'),
            statement('s', '2026-09-30', { USABC2600001: 500_000_000, USDEF2600002: 1, USDEF2600003: 1 }),
        ], NOW_MS)).toEqual([]);
    });

    it('reads period ends written as timestamps or other parseable dates, as ingest accepts them', () => {
        const band = (periodEnd: string) => adOutcomeBands([
            promoted('USABC2600001', 10_000, COMMITTED),
            statement('s', periodEnd, { USABC2600001: 150_000_000 }),
        ], NOW_MS);
        expect(band('2026-09-30T00:00:00.000Z')).toEqual([3]);
        expect(band('2026-09-30T23:30:00-05:00')).toEqual([3]);
        expect(band('Sep 30, 2026')).toEqual([3]);
        // Still before the campaign, however it is written.
        expect(band('2026-07-31T00:00:00.000Z')).toEqual([0]);
        expect(band('not a date')).toEqual([0]);
    });

    it('counts only statements in the campaign currency, and skips an ISRC a truncated statement may have left out', () => {
        expect(adOutcomeBands([
            promoted('USABC2600001', 10_000, COMMITTED),
            statement('eur', '2026-09-30', { USABC2600001: 900_000_000 }, { currencyCode: 'EUR' }),
            statement('usd', '2026-09-30', { USABC2600001: 60_000_000 }),
        ], NOW_MS)).toEqual([2]);
        expect(adOutcomeBands([
            promoted('USZZZ2600001', 10_000, COMMITTED),
            statement('big', '2026-09-30', { USAAA2600001: 1 }, { isrcsTruncated: true }),
        ], NOW_MS)).toEqual([]);
    });
});

describe('benchmark report (BOS plan §6.3 exit gate)', () => {
    it('reads no events and contributes zero rows when no artist has opted in', async () => {
        const { firestore, queried, seedEvents } = setup();
        for (let index = 0; index < 25; index++) seedEvents(`artist-${index}`, releasedAfter('m', 7));

        const report = await buildBenchmarkReport(firestore, { now: NOW });

        expect(report.consentingArtists).toBe(0);
        for (const entry of report.metrics) {
            expect(entry.summary).toEqual({ status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 0, observations: 0, minArtists: 20 });
        }
        expect(queried.filter(path => path.includes('musicCatalogEvents'))).toEqual([]);
    });

    it('leaves out artists who opted out or agreed to an older version, without reading their events', async () => {
        const { firestore, queried, seedEvents, optIn } = setup();
        for (let index = 0; index < 20; index++) {
            seedEvents(`artist-${index}`, releasedAfter('m', 7));
            optIn(`artist-${index}`);
        }
        await setBenchmarkConsent(firestore, 'artist-0', false, NOW);
        optIn('artist-1', '2020-01-01');

        const report = await buildBenchmarkReport(firestore, { now: NOW });

        expect(report.consentingArtists).toBe(18);
        expect(metric(report.metrics, 'release_lead_time').summary).toMatchObject({ status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 18, observations: 18 });
        const eventReads = queried.filter(path => path.includes('musicCatalogEvents'));
        expect(eventReads.some(path => path.startsWith('users/artist-0/') || path.startsWith('users/artist-1/'))).toBe(false);
        expect(eventReads.some(path => path.startsWith('users/artist-2/'))).toBe(true);
    });

    it('publishes at k = 20 artists, withholds below it, and honours a higher configured k', async () => {
        const { firestore, seedEvents, optIn } = setup();
        for (let index = 0; index < 20; index++) {
            seedEvents(`artist-${index}`, releasedAfter('m', index + 1));
            optIn(`artist-${index}`);
        }

        const published = await buildBenchmarkReport(firestore, { now: NOW });
        expect(metric(published.metrics, 'release_lead_time')).toEqual({
            metric: 'release_lead_time',
            unit: 'seconds',
            summary: { status: 'published', contributingArtists: 20, observations: 20, minArtists: 20, p25: 5 * DAY, median: 10 * DAY, p75: 15 * DAY },
        });
        // No agreements or ad spend were seeded: those stay withheld rather than invented.
        expect(metric(published.metrics, 'time_to_fully_signed').summary).toMatchObject({ status: 'not_enough_data', observations: 0 });

        const higherK = await buildBenchmarkReport(firestore, { now: NOW, minArtists: 25 });
        expect(higherK.minArtists).toBe(25);
        expect(metric(higherK.metrics, 'release_lead_time').summary).toMatchObject({ status: 'not_enough_data', reason: 'too_few_artists', minArtists: 25 });

        // A configured k below the floor is raised to 20.
        expect((await buildBenchmarkReport(firestore, { now: NOW, minArtists: 3 })).minArtists).toBe(20);

        await setBenchmarkConsent(firestore, 'artist-19', false, NOW);
        expect(metric((await buildBenchmarkReport(firestore, { now: NOW })).metrics, 'release_lead_time').summary)
            .toMatchObject({ status: 'not_enough_data', reason: 'too_few_artists', contributingArtists: 19 });
    });

    it('publishes ad outcome bands from 20 artists\' campaigns and statements, as band indices only', async () => {
        const { firestore, seedEvents, optIn } = setup();
        for (let index = 0; index < 20; index++) {
            const isrc = `USABC26${String(index).padStart(5, '0')}`;
            // Artist n earned n × $10 on a $100 campaign: bands 0 to 3 across the twenty.
            seedEvents(`artist-${index}`, [
                promoted(isrc, 10_000, '2026-08-15T10:00:00.000Z'),
                statement(`s${index}`, '2026-09-30', { [isrc]: index * 10_000_000 }),
            ]);
            optIn(`artist-${index}`);
        }

        const report = await buildBenchmarkReport(firestore, { now: NOW });

        expect(metric(report.metrics, 'ad_outcome_band')).toEqual({
            metric: 'ad_outcome_band',
            unit: 'band',
            summary: { status: 'published', contributingArtists: 20, observations: 20, minArtists: 20, p25: 1, median: 2, p75: 3 },
        });
        expect(JSON.stringify(report)).not.toMatch(/USABC26|artist-\d/);
    });

    it('withholds a metric when one artist makes up more than 30% of it, and never returns artist ids', async () => {
        const { firestore, seedEvents, optIn } = setup();
        for (let index = 0; index < 20; index++) {
            const count = index === 0 ? 20 : 1;
            seedEvents(`artist-${index}`, Array.from({ length: count }, (_, release) => adSpend(`r${release}`, 1_000 * (index + 1))));
            optIn(`artist-${index}`);
        }

        const report = await buildBenchmarkReport(firestore, { now: NOW });

        expect(metric(report.metrics, 'ad_spend_committed_per_release').summary)
            .toMatchObject({ status: 'not_enough_data', reason: 'one_artist_dominates', contributingArtists: 20, observations: 39 });
        expect(JSON.stringify(report)).not.toMatch(/artist-\d/);
        expect(report.notYetMeasured).toHaveLength(2);
    });

    it('says the report is truncated when an artist has more events than one read takes', async () => {
        const { firestore, seedEvents, optIn } = setup();
        seedEvents('artist-0', Array.from({ length: MAX_BENCHMARK_EVENTS_PER_TYPE + 1 }, (_, release) => adSpend(`r${release}`, 100)));
        optIn('artist-0');

        const report = await buildBenchmarkReport(firestore, { now: NOW });

        expect(report.truncated).toBe(true);
        expect(metric(report.metrics, 'ad_spend_committed_per_release').summary.observations).toBe(MAX_BENCHMARK_EVENTS_PER_TYPE);
    });
});
