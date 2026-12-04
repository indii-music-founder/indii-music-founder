import { randomUUID } from 'node:crypto';

import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
    AD_PLATFORM_CATEGORY,
    BudgetPlanReleaseIdSchema,
    MAX_ACTUALS_ISRCS,
    ReleaseBudgetActualsSchema,
    type AdCostCategory,
    type ReleaseBudgetActuals,
} from '@indii/shared';

import { arcjetKey } from '../../config/secrets';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { protectAuthenticatedApiRequest } from '../security/arcjet';

/**
 * Actuals for a release the caller owns (BOS plan §5.2, plan vs actual):
 * - ad budget committed through indii campaigns for that release, from the
 *   caller's `ad_spend.committed` events, split by platform from the ledger
 *   reservation's receipts when they add up to the committed amount;
 * - the caller's earnings for the release's ISRCs.
 * The events are server-only, so this runs on the server. Nothing is written.
 * A release that is missing or not the caller's reads as not found, so the
 * callable says nothing about other people's releases.
 */

export const MAX_ACTUALS_EVENTS = 1_000;
export const MAX_ACTUALS_EARNINGS = 5_000;
const CENTS_TO_MICROS = 10_000n;
const ISRC_PATTERN = /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/;
/** As payouts read them: earnings ISRCs are stored hyphen-free and upper-case. */
const normalizeIsrc = (value: string) => value.replace(/-/g, '').trim().toUpperCase();

const asRecord = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const isCents = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;

/** Every valid ISRC on a Publishing release record, normalized and deduplicated. */
export function releaseIsrcs(release: Record<string, unknown>): string[] {
    const metadata = asRecord(release.metadata);
    const candidates: unknown[] = [metadata.isrc, asRecord(release.assets).isrc];
    if (Array.isArray(metadata.tracks)) metadata.tracks.forEach(track => candidates.push(asRecord(track).isrc));
    const isrcs = new Set<string>();
    for (const candidate of candidates) {
        if (typeof candidate !== 'string') continue;
        const isrc = normalizeIsrc(candidate);
        if (ISRC_PATTERN.test(isrc)) isrcs.add(isrc);
    }
    return [...isrcs].slice(0, MAX_ACTUALS_ISRCS);
}

/** Exact net micros of an earnings record, or null when it carries no usable figure. */
function earningsNetMicros(data: Record<string, unknown>): bigint | null {
    if (Number.isSafeInteger(data.netRevenueMicros)) return BigInt(data.netRevenueMicros as number);
    // Statements store net as a decimal made from exact micros, so rounding recovers the micros.
    if (typeof data.netRevenue === 'number' && Number.isFinite(data.netRevenue)) return BigInt(Math.round(data.netRevenue * 1_000_000));
    return null;
}

interface CommittedCampaign { reservationId: string | null; committedCents: number; platforms: string[] }

/** Splits one campaign's committed cents by platform; null when the split is not on record. */
function platformSplit(campaign: CommittedCampaign, reservation: Record<string, unknown> | undefined, userId: string): Map<AdCostCategory, number> | null {
    const receipts = reservation && reservation.artistId === userId && Array.isArray(reservation.platformReceiptIds)
        ? reservation.platformReceiptIds.map(asRecord)
        : null;
    if (receipts && receipts.length > 0) {
        const split = new Map<AdCostCategory, number>();
        let total = 0;
        for (const receipt of receipts) {
            const category = typeof receipt.platform === 'string' ? AD_PLATFORM_CATEGORY[receipt.platform] : undefined;
            if (!category || !isCents(receipt.committedBudgetCents)) return fallbackSplit(campaign);
            split.set(category, (split.get(category) ?? 0) + receipt.committedBudgetCents);
            total += receipt.committedBudgetCents;
        }
        if (total === campaign.committedCents) return split;
    }
    return fallbackSplit(campaign);
}

function fallbackSplit(campaign: CommittedCampaign): Map<AdCostCategory, number> | null {
    const categories = new Set(campaign.platforms.map(platform => AD_PLATFORM_CATEGORY[platform]));
    const [only] = [...categories];
    return categories.size === 1 && only ? new Map([[only, campaign.committedCents]]) : null;
}

export async function processGetReleaseBudgetActuals(
    userId: string,
    rawInput: { releaseId?: unknown },
    firestore: FirebaseFirestore.Firestore = admin.firestore(),
    now: () => Date = () => new Date(),
): Promise<ReleaseBudgetActuals> {
    const parsedId = BudgetPlanReleaseIdSchema.safeParse(rawInput?.releaseId);
    if (!parsedId.success) throw new HttpsError('invalid-argument', 'releaseId is invalid.');
    const releaseId = parsedId.data;
    const asOf = now().toISOString();

    const releaseSnap = await firestore.collection('proprietaryIngestionReleases').doc(releaseId).get();
    const release = releaseSnap.exists ? asRecord(releaseSnap.data()) : null;
    if (!release || release.userId !== userId) {
        return ReleaseBudgetActualsSchema.parse({ access: 'not_found', releaseId, asOf });
    }

    // Ad budget committed for this release. Single-field query; the release filter runs here.
    const eventsSnap = await firestore.collection(`users/${userId}/musicCatalogEvents`)
        .where('eventType', '==', 'ad_spend.committed')
        .limit(MAX_ACTUALS_EVENTS)
        .get();
    const campaigns: CommittedCampaign[] = [];
    for (const doc of eventsSnap.docs) {
        const details = asRecord(doc.data()?.details);
        if (details.releaseId !== releaseId || !isCents(details.committedCents) || details.committedCents === 0) continue;
        campaigns.push({
            reservationId: typeof details.reservationId === 'string' && details.reservationId ? details.reservationId : null,
            committedCents: details.committedCents,
            platforms: Array.isArray(details.platforms) ? details.platforms.filter((p): p is string => typeof p === 'string') : [],
        });
    }
    const reservationRefs = campaigns.flatMap(c => c.reservationId ? [firestore.collection('financeRecoupmentReservations').doc(c.reservationId)] : []);
    const reservations = new Map<string, Record<string, unknown>>();
    if (reservationRefs.length > 0) {
        for (const snap of await firestore.getAll(...reservationRefs)) {
            if (snap.exists) reservations.set(snap.id, asRecord(snap.data()));
        }
    }

    const byCategory = new Map<AdCostCategory, { cents: bigint; campaigns: number }>();
    let unattributedCents = 0n;
    let totalCents = 0n;
    for (const campaign of campaigns) {
        totalCents += BigInt(campaign.committedCents);
        const split = platformSplit(campaign, campaign.reservationId ? reservations.get(campaign.reservationId) : undefined, userId);
        if (!split) {
            unattributedCents += BigInt(campaign.committedCents);
            continue;
        }
        split.forEach((cents, category) => {
            const row = byCategory.get(category) ?? { cents: 0n, campaigns: 0 };
            byCategory.set(category, { cents: row.cents + BigInt(cents), campaigns: row.campaigns + 1 });
        });
    }

    // Earnings for the release's ISRCs. Single-field query on the owner; the ISRC filter runs here.
    const isrcs = releaseIsrcs(release);
    const wanted = new Set(isrcs);
    let streams = 0n;
    let netMicros = 0n;
    let records = 0;
    let unreviewedRecords = 0;
    let earningsTruncated = false;
    if (wanted.size > 0) {
        const earningsSnap = await firestore.collection('earnings').where('userId', '==', userId).limit(MAX_ACTUALS_EARNINGS).get();
        earningsTruncated = earningsSnap.size >= MAX_ACTUALS_EARNINGS;
        for (const doc of earningsSnap.docs) {
            const data = asRecord(doc.data());
            if (typeof data.isrc !== 'string' || !wanted.has(normalizeIsrc(data.isrc))) continue;
            const net = earningsNetMicros(data);
            const recordStreams = data.streams ?? 0;
            if (net === null || !Number.isSafeInteger(recordStreams) || (recordStreams as number) < 0) continue;
            streams += BigInt(recordStreams as number);
            netMicros += net;
            records += 1;
            if (data.reconciliationStatus !== 'reconciled') unreviewedRecords += 1;
        }
    }

    const result = ReleaseBudgetActualsSchema.safeParse({
        access: 'owner',
        releaseId,
        asOf,
        adSpend: {
            byCategory: [...byCategory].map(([category, row]) => ({ category, committedMicros: Number(row.cents * CENTS_TO_MICROS), campaigns: row.campaigns })),
            unattributedMicros: Number(unattributedCents * CENTS_TO_MICROS),
            totalMicros: Number(totalCents * CENTS_TO_MICROS),
            campaigns: campaigns.length,
            truncated: eventsSnap.size >= MAX_ACTUALS_EVENTS,
        },
        earnings: {
            isrcs,
            streams: Number(streams),
            netMicros: Number(netMicros),
            records,
            unreviewedRecords,
            truncated: earningsTruncated,
        },
    });
    if (!result.success) {
        throw new HttpsError('failed-precondition', 'This release’s records are beyond what the budget can show.');
    }
    return result.data;
}

export const getReleaseBudgetActuals = onCall(
    {
        enforceAppCheck: false,
        timeoutSeconds: 30,
        memory: '512MiB',
        secrets: [arcjetKey],
    },
    async request => {
        validateAppCheckV2(request);
        if (!request.auth || !request.auth.uid) {
            throw new HttpsError('unauthenticated', 'Sign in to compare a budget with actuals.');
        }
        if (request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
            throw new HttpsError('permission-denied', 'Anonymous accounts may not perform this operation.');
        }
        if (request.auth.token?.email_verified === false) {
            throw new HttpsError('permission-denied', 'Verified email is required.');
        }
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: request.auth.uid,
                policy: 'verified-free',
                operationId: `get-release-budget-actuals:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        return processGetReleaseBudgetActuals(request.auth.uid, request.data as { releaseId?: unknown });
    }
);
