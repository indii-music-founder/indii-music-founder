import {
    AD_OUTCOME_MATURITY_DAYS,
    BENCHMARK_CONSENT_VERSION,
    adOutcomeBand,
    BenchmarkConsentStateSchema,
    BenchmarkReportSchema,
    benchmarkMinArtists,
    summarizeBenchmark,
    type BenchmarkConsentState,
    type BenchmarkMetricId,
    type BenchmarkObservation,
    type BenchmarkReport,
} from '@indii/shared';

import { statementIsrc } from '../functions/finance/statementIsrc';

/**
 * Benchmarks across artists (BOS plan §6.2).
 *
 * Consent: `benchmarkConsents/{uid}` holds the artist's choice; each change
 * is also appended to `benchmarkConsents/{uid}/history`. Both are server-only.
 * `countingVersion` is the current consent version while the artist is opted
 * in under it, else null; the aggregation selects on it, so an artist who
 * never opted in, opted out, or agreed to an older version is never read.
 *
 * Aggregation reads only the domain events (P4) of those artists, computes
 * one integer observation per subject, and passes each metric through the
 * publish guard (`summarizeBenchmark`). Artist ids stay in memory; the report
 * carries only counts and percentiles.
 */

export const BENCHMARK_CONSENTS_COLLECTION = 'benchmarkConsents';
export const BENCHMARK_CONSENT_HISTORY_COLLECTION = 'history';
/** Consenting artists read per report; past this the report says it is truncated. */
export const MAX_BENCHMARK_ARTISTS = 1000;
/** Events of one type read per artist; past this the report says it is truncated. */
export const MAX_BENCHMARK_EVENTS_PER_TYPE = 500;
const ARTIST_READ_CONCURRENCY = 10;

/** Plan items the events cannot answer yet; the report states them instead of estimating. */
/** Ad spend per release is reported in this currency only; commitments in others are not converted and are left out. */
export const AD_SPEND_REPORT_CURRENCY = 'USD';

export const BENCHMARK_NOT_YET_MEASURED = [
    `Ad spend per release counts ${AD_SPEND_REPORT_CURRENCY} commitments only; commitments in other currencies are left out, not converted.`,
    'Ad outcome bands leave out campaigns and earnings statements recorded before their events carried ISRCs (2026-12-04); those are not rebuilt from other records.',
];

type BenchmarkFirestore = Pick<FirebaseFirestore.Firestore, 'collection' | 'doc' | 'runTransaction'>;

interface ConsentRecord {
    uid: string;
    optedIn: boolean;
    consentVersion: string | null;
    countingVersion: string | null;
    updatedAt: string;
}

function toState(record: Partial<ConsentRecord> | undefined): BenchmarkConsentState {
    const optedIn = record?.optedIn === true;
    const consentVersion = typeof record?.consentVersion === 'string' ? record.consentVersion : null;
    return BenchmarkConsentStateSchema.parse({
        optedIn,
        consentVersion,
        currentVersion: BENCHMARK_CONSENT_VERSION,
        counting: optedIn && consentVersion === BENCHMARK_CONSENT_VERSION,
        updatedAt: typeof record?.updatedAt === 'string' ? record.updatedAt : null,
    });
}

export async function readBenchmarkConsent(firestore: BenchmarkFirestore, uid: string): Promise<BenchmarkConsentState> {
    const snapshot = await firestore.doc(`${BENCHMARK_CONSENTS_COLLECTION}/${uid}`).get();
    return toState(snapshot.exists ? snapshot.data() as Partial<ConsentRecord> : undefined);
}

/** Records the caller's choice under the current consent version and appends it to the history. */
export async function setBenchmarkConsent(
    firestore: BenchmarkFirestore,
    uid: string,
    optIn: boolean,
    now: Date,
): Promise<BenchmarkConsentState> {
    const reference = firestore.doc(`${BENCHMARK_CONSENTS_COLLECTION}/${uid}`);
    const historyReference = reference.collection(BENCHMARK_CONSENT_HISTORY_COLLECTION).doc();
    const at = now.toISOString();
    return firestore.runTransaction(async tx => {
        const snapshot = await tx.get(reference);
        const prior = snapshot.exists ? snapshot.data() as Partial<ConsentRecord> : undefined;
        const record: ConsentRecord = {
            uid,
            optedIn: optIn,
            // Opting out keeps the version last agreed to; opting in agrees to the current one.
            consentVersion: optIn ? BENCHMARK_CONSENT_VERSION : (typeof prior?.consentVersion === 'string' ? prior.consentVersion : null),
            countingVersion: optIn ? BENCHMARK_CONSENT_VERSION : null,
            updatedAt: at,
        };
        tx.set(reference, record);
        tx.set(historyReference, { optedIn: optIn, consentVersion: BENCHMARK_CONSENT_VERSION, at });
        return toState(record);
    });
}

/** The fields of a stored domain event the metrics read. */
export interface BenchmarkEvent {
    eventType?: unknown;
    subject?: { entityId?: unknown } | null;
    occurredAt?: unknown;
    details?: Record<string, unknown> | null;
}

interface Timed { at: number; order: number; event: BenchmarkEvent }

function timeOf(event: BenchmarkEvent): number | null {
    if (typeof event.occurredAt !== 'string') return null;
    const at = Date.parse(event.occurredAt);
    return Number.isFinite(at) ? at : null;
}

/** Groups events by subject, each group in time order (ties broken by `details.lifecycleVersion`, then input order). */
function bySubject(events: readonly BenchmarkEvent[], eventTypes: readonly string[]): Map<string, Timed[]> {
    const groups = new Map<string, Timed[]>();
    events.forEach((event, index) => {
        const subject = event.subject?.entityId;
        const at = timeOf(event);
        if (typeof subject !== 'string' || at === null || !eventTypes.includes(event.eventType as string)) return;
        const version = event.details?.lifecycleVersion;
        const order = typeof version === 'number' && Number.isSafeInteger(version) ? version : index;
        const group = groups.get(subject) ?? [];
        group.push({ at, order, event });
        groups.set(subject, group);
    });
    for (const group of groups.values()) group.sort((a, b) => a.at - b.at || a.order - b.order);
    return groups;
}

const seconds = (fromMs: number, toMs: number) => Math.floor((toMs - fromMs) / 1000);

/** Per master: seconds from its first move to INGESTED to its first move to DISTRIBUTION_READY after that. */
export function releaseLeadTimes(events: readonly BenchmarkEvent[]): number[] {
    const values: number[] = [];
    for (const group of bySubject(events, ['master.lifecycle_changed']).values()) {
        const ingestedAt = group.findIndex(entry => entry.event.details?.to === 'INGESTED');
        if (ingestedAt < 0) continue;
        const ingested = group[ingestedAt]!;
        const ready = group.slice(ingestedAt + 1).find(entry => entry.event.details?.to === 'DISTRIBUTION_READY');
        if (ready) values.push(seconds(ingested.at, ready.at));
    }
    return values;
}

/** Per fully signed agreement: seconds from the first signature request to the last signature. */
export function timesToFullySigned(events: readonly BenchmarkEvent[]): number[] {
    const values: number[] = [];
    for (const group of bySubject(events, ['agreement.signature_requested', 'agreement.signed']).values()) {
        const signed = group.find(entry => entry.event.eventType === 'agreement.signed');
        const requested = group.find(entry => entry.event.eventType === 'agreement.signature_requested');
        if (signed && requested && requested.at <= signed.at) values.push(seconds(requested.at, signed.at));
    }
    return values;
}

/** Per release with committed ad spend in `AD_SPEND_REPORT_CURRENCY`: the total committed, in cents. */
export function adSpendPerRelease(events: readonly BenchmarkEvent[]): number[] {
    const totals = new Map<string, number>();
    for (const event of events) {
        if (event.eventType !== 'ad_spend.committed') continue;
        const currency = typeof event.details?.currency === 'string' ? event.details.currency.trim().toUpperCase() : '';
        if (currency !== AD_SPEND_REPORT_CURRENCY) continue;
        const releaseId = event.details?.releaseId;
        const cents = event.details?.committedCents;
        if (typeof releaseId !== 'string' || !releaseId || typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents <= 0) continue;
        const total = (totals.get(releaseId) ?? 0) + cents;
        if (Number.isSafeInteger(total)) totals.set(releaseId, total);
    }
    return [...totals.values()];
}

const DAY_MS = 86_400_000;
const CENTS_TO_MICROS = 10_000n;
const CURRENCY_PATTERN = /^[A-Z]{3}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

interface PromotedIsrc { isrc: string; currency: string; committedCents: bigint; firstCommittedAt: number }
interface StatementNet { currency: string; periodEnd: string; netByIsrc: Map<string, number>; truncated: boolean }

/** Committed ad budget per promoted ISRC and currency, from `ad_spend.committed` events that name the ISRC. */
function promotedIsrcs(events: readonly BenchmarkEvent[]): Map<string, PromotedIsrc> {
    const promoted = new Map<string, PromotedIsrc>();
    for (const event of events) {
        if (event.eventType !== 'ad_spend.committed') continue;
        const isrc = statementIsrc(event.details?.isrc);
        const currency = typeof event.details?.currency === 'string' ? event.details.currency.trim().toUpperCase() : '';
        const cents = event.details?.committedCents;
        const at = timeOf(event);
        if (!isrc || !CURRENCY_PATTERN.test(currency) || at === null || typeof cents !== 'number' || !Number.isSafeInteger(cents) || cents <= 0) continue;
        const key = `${isrc}\0${currency}`;
        const row = promoted.get(key);
        promoted.set(key, row
            ? { ...row, committedCents: row.committedCents + BigInt(cents), firstCommittedAt: Math.min(row.firstCommittedAt, at) }
            : { isrc, currency, committedCents: BigInt(cents), firstCommittedAt: at });
    }
    return promoted;
}

/**
 * A statement's period end as a calendar date. Ingest accepts any date
 * `Date.parse` reads, so a timestamp keeps the date it was written with and
 * other forms fall back to their UTC date.
 */
function periodEndDate(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const text = value.trim();
    const ms = Date.parse(text);
    if (!Number.isFinite(ms)) return null;
    const written = text.slice(0, 10);
    return DATE_PATTERN.test(written) ? written : new Date(ms).toISOString().slice(0, 10);
}

/** Net earnings per ISRC from each statement's ingest event (`royalty_ledger.updated` carrying `isrcs`), once per statement. */
function statementNets(events: readonly BenchmarkEvent[]): StatementNet[] {
    const statements = new Map<string, StatementNet>();
    for (const event of events) {
        if (event.eventType !== 'royalty_ledger.updated') continue;
        const subject = event.subject?.entityId;
        const details = event.details ?? {};
        const { isrcs, isrcNetMicros, currencyCode } = details;
        const periodEnd = periodEndDate(details.periodEnd);
        if (typeof subject !== 'string' || statements.has(subject)) continue;
        if (!Array.isArray(isrcs) || !Array.isArray(isrcNetMicros) || isrcs.length !== isrcNetMicros.length) continue;
        if (typeof currencyCode !== 'string' || !CURRENCY_PATTERN.test(currencyCode) || periodEnd === null) continue;
        const netByIsrc = new Map<string, number>();
        isrcs.forEach((isrc, index) => {
            const net = isrcNetMicros[index];
            if (typeof isrc === 'string' && typeof net === 'number' && Number.isSafeInteger(net)) netByIsrc.set(isrc, net);
        });
        statements.set(subject, { currency: currencyCode, periodEnd, netByIsrc, truncated: details.isrcsTruncated === true });
    }
    return [...statements.values()];
}

/**
 * Per promoted ISRC whose first commitment is at least `AD_OUTCOME_MATURITY_DAYS`
 * old: the band (`AD_OUTCOME_BANDS`) of its net earnings in statements of the
 * campaign's currency whose period ends on or after the first commitment's
 * date, against all budget committed for it. An ISRC that a truncated
 * statement may have left out is skipped rather than undercounted.
 */
export function adOutcomeBands(events: readonly BenchmarkEvent[], nowMs: number): number[] {
    const statements = statementNets(events);
    const bands: number[] = [];
    for (const promoted of promotedIsrcs(events).values()) {
        if (promoted.firstCommittedAt > nowMs - AD_OUTCOME_MATURITY_DAYS * DAY_MS) continue;
        const since = new Date(promoted.firstCommittedAt).toISOString().slice(0, 10);
        let earned = 0n;
        let unknown = false;
        for (const statement of statements) {
            if (statement.currency !== promoted.currency || statement.periodEnd < since) continue;
            const net = statement.netByIsrc.get(promoted.isrc);
            if (net !== undefined) earned += BigInt(net);
            else if (statement.truncated) unknown = true;
        }
        if (!unknown) bands.push(adOutcomeBand(earned, promoted.committedCents * CENTS_TO_MICROS));
    }
    return bands;
}

const METRICS: ReadonlyArray<{
    metric: BenchmarkMetricId;
    unit: 'seconds' | 'cents' | 'band';
    eventTypes: readonly string[];
    measure: (events: readonly BenchmarkEvent[], nowMs: number) => number[];
}> = [
    { metric: 'release_lead_time', unit: 'seconds', eventTypes: ['master.lifecycle_changed'], measure: releaseLeadTimes },
    { metric: 'time_to_fully_signed', unit: 'seconds', eventTypes: ['agreement.signature_requested', 'agreement.signed'], measure: timesToFullySigned },
    { metric: 'ad_spend_committed_per_release', unit: 'cents', eventTypes: ['ad_spend.committed'], measure: adSpendPerRelease },
    { metric: 'ad_outcome_band', unit: 'band', eventTypes: ['ad_spend.committed', 'royalty_ledger.updated'], measure: adOutcomeBands },
];
const EVENT_TYPES = [...new Set(METRICS.flatMap(metric => metric.eventTypes))];

/** Reads the uids whose opt-in counts under the current consent version. */
async function countingArtists(firestore: BenchmarkFirestore): Promise<{ uids: string[]; truncated: boolean }> {
    const snapshot = await firestore.collection(BENCHMARK_CONSENTS_COLLECTION)
        .where('countingVersion', '==', BENCHMARK_CONSENT_VERSION)
        .limit(MAX_BENCHMARK_ARTISTS + 1)
        .get();
    const uids = snapshot.docs
        // The document id is the uid; the stored fields must agree before anything is read for it.
        .filter(doc => {
            const data = doc.data() as Partial<ConsentRecord>;
            return data.uid === doc.id && data.optedIn === true && data.consentVersion === BENCHMARK_CONSENT_VERSION;
        })
        .map(doc => doc.id);
    return { uids: uids.slice(0, MAX_BENCHMARK_ARTISTS), truncated: snapshot.docs.length > MAX_BENCHMARK_ARTISTS };
}

async function artistEvents(firestore: BenchmarkFirestore, uid: string): Promise<{ events: BenchmarkEvent[]; truncated: boolean }> {
    const snapshots = await Promise.all(EVENT_TYPES.map(eventType => firestore.collection(`users/${uid}/musicCatalogEvents`)
        .where('eventType', '==', eventType)
        .limit(MAX_BENCHMARK_EVENTS_PER_TYPE + 1)
        .get()));
    let truncated = false;
    const events = snapshots.flatMap(snapshot => {
        if (snapshot.docs.length > MAX_BENCHMARK_EVENTS_PER_TYPE) truncated = true;
        return snapshot.docs.slice(0, MAX_BENCHMARK_EVENTS_PER_TYPE).map(doc => doc.data() as BenchmarkEvent);
    });
    return { events, truncated };
}

/** Builds the guarded benchmark report from consenting artists' domain events only. */
export async function buildBenchmarkReport(
    firestore: BenchmarkFirestore,
    options: { now: Date; minArtists?: number },
): Promise<BenchmarkReport> {
    const { uids, truncated: artistsTruncated } = await countingArtists(firestore);
    const observations = new Map<BenchmarkMetricId, BenchmarkObservation[]>(METRICS.map(metric => [metric.metric, []]));
    let truncated = artistsTruncated;

    for (let start = 0; start < uids.length; start += ARTIST_READ_CONCURRENCY) {
        const batch = uids.slice(start, start + ARTIST_READ_CONCURRENCY);
        const results = await Promise.all(batch.map(uid => artistEvents(firestore, uid)));
        results.forEach(({ events, truncated: eventsTruncated }, index) => {
            if (eventsTruncated) truncated = true;
            const artistKey = batch[index]!;
            for (const metric of METRICS) {
                for (const value of metric.measure(events, options.now.getTime())) observations.get(metric.metric)!.push({ artistKey, value });
            }
        });
    }

    return BenchmarkReportSchema.parse({
        asOf: options.now.toISOString(),
        consentVersion: BENCHMARK_CONSENT_VERSION,
        minArtists: benchmarkMinArtists(options.minArtists),
        consentingArtists: uids.length,
        truncated,
        metrics: METRICS.map(metric => ({
            metric: metric.metric,
            unit: metric.unit,
            summary: summarizeBenchmark(observations.get(metric.metric)!, options.minArtists),
        })),
        notYetMeasured: BENCHMARK_NOT_YET_MEASURED,
    });
}
