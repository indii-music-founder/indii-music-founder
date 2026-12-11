import { createHash } from 'node:crypto';

import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, type Firestore, type Transaction } from 'firebase-admin/firestore';
import { HttpsError, onCall, type CallableRequest } from 'firebase-functions/v2/https';

import { SubscriptionTier } from '../../shared/subscription/types';
import { normalizeSubscriptionTier } from '../../subscription/subscriptionDefaults';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { arcjetKey } from '../../config/secrets';
import { policyClassForServerEntitlement, protectAuthenticatedApiRequest } from '../security/arcjet';

export const ACCOUNT_ENTITLEMENT_SCHEMA_VERSION = 'account-entitlement.v1' as const;

/**
 * Spend tiers for the AI cost ledger. Each paid plan has its own monthly AI
 * limit (see BUDGET_LIMITS). `founder_own_key` is a Founding Owner whose 12
 * months of included AI usage have ended: indii no longer pays for their AI.
 */
export type BudgetTier = 'free' | 'start' | 'build' | 'scale' | 'founder' | 'founder_own_key';
export type EntitlementSource =
    | 'verified_email'
    | 'founder_registry_migration'
    | 'founder_activation'
    | 'subscription_migration';

/** Total order of spend-bearing tiers; used to compare currently proven access. */
export function tierRank(tier: SubscriptionTier): number {
    switch (tier) {
        case SubscriptionTier.FOUNDER:
            return 3;
        case SubscriptionTier.SCALE:
            return 2.5;
        case SubscriptionTier.BUILD:
        case SubscriptionTier.STUDIO:
            return 2;
        case SubscriptionTier.START:
        case SubscriptionTier.PRO_MONTHLY:
        case SubscriptionTier.PRO_YEARLY:
            return 1;
        case SubscriptionTier.FREE:
        default:
            return 0;
    }
}

/**
 * The paid tier the server can prove RIGHT NOW from its own registries.
 * `founders/{uid}` wins; an explicitly entitled paid `subscriptions/{uid}` is
 * the second source (Stripe/webhook materialized). FREE is the fail-safe floor.
 * Never derives a tier from client-writable profile fields.
 */
export function resolveServerProvenTier(options: {
    isFounder: boolean;
    subscription?: Record<string, unknown> | null;
}): SubscriptionTier {
    if (options.isFounder) return SubscriptionTier.FOUNDER;
    const data = options.subscription;
    if (data) {
        const status = typeof data.status === 'string' ? data.status : undefined;
        // Subscription records are external-input materializations and may be
        // stale or malformed. Grant only for statuses with an explicit access
        // policy; incomplete/unknown states must never imply payment.
        if (status === 'active' || status === 'trialing' || status === 'past_due') {
            const tier = normalizeSubscriptionTier(data.tier);
            if (tier !== SubscriptionTier.FREE) return tier;
        }
    }
    return SubscriptionTier.FREE;
}

export interface ProviderCapacityBoundary {
    firstYearIncludedUntil: string;
    meteredAfterFirstYear: boolean;
}

export interface FoundingOwnerRecognition {
    permanent: true;
    seatNumber?: number;
    displayName?: string;
    grantedAt?: string;
}

export interface AccountEntitlement {
    schemaVersion: typeof ACCOUNT_ENTITLEMENT_SCHEMA_VERSION;
    uid: string;
    tier: SubscriptionTier;
    status: 'active';
    source: EntitlementSource;
    grantId: string;
    /** Monotonic per-account grant revision, used to preserve distinct audit identities across revocation/reactivation. */
    revision?: number;
    /**
     * Separates permanent software license access (Founding Owner) from
     * recurring subscriptions and metered provider usage (ISSUE-1424).
     */
    softwareAccess?: 'permanent' | 'subscription' | 'free';
    providerCapacityBoundary?: ProviderCapacityBoundary;
    recognition?: FoundingOwnerRecognition;
    /** Preserves Founding Owner software access and recognition across post-beta tier renames. */
    postBetaMigrationProtected?: true;
}

export interface VerifiedAccountIdentity {
    uid: string;
    emailVerified: boolean;
}

export interface EntitlementRepository {
    provisionVerifiedAccount(uid: string): Promise<AccountEntitlement>;
}

export interface AccountIdentityDirectory {
    getUser(uid: string): Promise<{ uid: string; emailVerified: boolean }>;
}

function requireUid(value: string): string {
    const uid = value.trim();
    if (!uid || uid.length > 128 || uid.includes('/')) {
        throw new HttpsError('invalid-argument', 'Authenticated user identifier is invalid.');
    }
    return uid;
}

function isSubscriptionTier(value: unknown): value is SubscriptionTier {
    return Object.values(SubscriptionTier).includes(value as SubscriptionTier);
}

function entitlementFromUnknown(value: unknown): AccountEntitlement | undefined {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
    const data = value as Record<string, unknown>;
    if (
        data.schemaVersion !== ACCOUNT_ENTITLEMENT_SCHEMA_VERSION ||
        typeof data.uid !== 'string' ||
        !isSubscriptionTier(data.tier) ||
        data.status !== 'active' ||
        typeof data.source !== 'string' ||
        typeof data.grantId !== 'string' ||
        (data.revision !== undefined && (!Number.isSafeInteger(data.revision) || (data.revision as number) < 1))
    ) {
        return undefined;
    }
    if (!['verified_email', 'founder_registry_migration', 'founder_activation', 'subscription_migration'].includes(data.source)) {
        return undefined;
    }
    const softwareAccess = data.softwareAccess === 'permanent'
        || data.softwareAccess === 'subscription'
        || data.softwareAccess === 'free'
        ? data.softwareAccess
        : undefined;
    const rawBoundary = data.providerCapacityBoundary as Record<string, unknown> | undefined;
    const providerCapacityBoundary = rawBoundary
        && typeof rawBoundary.firstYearIncludedUntil === 'string'
        && typeof rawBoundary.meteredAfterFirstYear === 'boolean'
        ? {
            firstYearIncludedUntil: rawBoundary.firstYearIncludedUntil,
            meteredAfterFirstYear: rawBoundary.meteredAfterFirstYear,
        }
        : undefined;
    const rawRecognition = data.recognition as Record<string, unknown> | undefined;
    const recognition = rawRecognition && rawRecognition.permanent === true
        ? {
            permanent: true as const,
            ...(typeof rawRecognition.seatNumber === 'number' ? { seatNumber: rawRecognition.seatNumber } : {}),
            ...(typeof rawRecognition.displayName === 'string' ? { displayName: rawRecognition.displayName } : {}),
            ...(typeof rawRecognition.grantedAt === 'string' ? { grantedAt: rawRecognition.grantedAt } : {}),
        }
        : undefined;

    return {
        schemaVersion: ACCOUNT_ENTITLEMENT_SCHEMA_VERSION,
        uid: data.uid,
        tier: data.tier,
        status: 'active',
        source: data.source as EntitlementSource,
        grantId: data.grantId,
        ...(typeof data.revision === 'number' ? { revision: data.revision } : {}),
        ...(softwareAccess ? { softwareAccess } : {}),
        ...(providerCapacityBoundary ? { providerCapacityBoundary } : {}),
        ...(recognition ? { recognition } : {}),
        ...(data.postBetaMigrationProtected === true ? { postBetaMigrationProtected: true as const } : {}),
    };
}

function grantId(uid: string, tier: SubscriptionTier, source: EntitlementSource, reference: string, revision = 0): string {
    return `ent_${createHash('sha256')
        .update(`${ACCOUNT_ENTITLEMENT_SCHEMA_VERSION}\0${uid}\0${tier}\0${source}\0${reference}\0${revision}`, 'utf8')
        .digest('hex')
        .slice(0, 48)}`;
}

function entitlementRefs(firestore: Firestore, uid: string) {
    const userRef = firestore.collection('users').doc(uid);
    return {
        current: userRef.collection('entitlements').doc('current'),
        audit: (id: string) => userRef.collection('entitlementAudit').doc(id),
        founder: firestore.collection('founders').doc(uid),
        subscription: firestore.collection('subscriptions').doc(uid),
    };
}

function currentEntitlementOrThrow(value: unknown, uid: string): AccountEntitlement | undefined {
    const entitlement = entitlementFromUnknown(value);
    if (!entitlement) return undefined;
    if (entitlement.uid !== uid) {
        throw new HttpsError('failed-precondition', 'Entitlement ownership does not match the authenticated account.');
    }
    return entitlement;
}

function firestoreEntitlementRepository(firestore: Firestore): EntitlementRepository {
    return {
        async provisionVerifiedAccount(rawUid: string): Promise<AccountEntitlement> {
            const uid = requireUid(rawUid);
            const refs = entitlementRefs(firestore, uid);
            return firestore.runTransaction(async transaction => {
                const [currentSnapshot, founderSnapshot, subscriptionSnapshot] = await Promise.all([
                    transaction.get(refs.current),
                    transaction.get(refs.founder),
                    transaction.get(refs.subscription),
                ]);
                const existing = currentSnapshot.exists
                    ? currentEntitlementOrThrow(currentSnapshot.data(), uid)
                    : undefined;

                // The tier the server can prove from its own registries right now.
                // Never from client-writable profile fields.
                const provenTier = resolveServerProvenTier({
                    isFounder: founderSnapshot.exists,
                    subscription: subscriptionSnapshot.exists ? subscriptionSnapshot.data() : undefined,
                });
                const subscriptionGrantChanged = existing?.source === 'subscription_migration'
                    && existing.tier !== provenTier;

                // Idempotency: an entitlement at least as spend-bearing as the
                // proven tier is kept as-is. A stale FREE (or lower) record is
                // upgraded in place — e.g. a founder whose founders/{uid} or
                // subscriptions/{uid} doc landed after the FREE grant. Subscription
                // grants are reconciled in both directions so canceled/downgraded
                // subscription records cannot retain stale spend-bearing access.
                if (existing && tierRank(existing.tier) >= tierRank(provenTier) && !subscriptionGrantChanged) return existing;

                const isFounder = provenTier === SubscriptionTier.FOUNDER && founderSnapshot.exists;
                const fromSubscription = !isFounder && provenTier !== SubscriptionTier.FREE;
                const source: EntitlementSource = isFounder
                    ? 'founder_registry_migration'
                    : fromSubscription
                        ? 'subscription_migration'
                        : 'verified_email';
                const reference = isFounder
                    ? refs.founder.path
                    : fromSubscription
                        ? refs.subscription.path
                        : uid;
                const revision = (existing?.revision ?? 0) + 1;
                const record: AccountEntitlement = {
                    schemaVersion: ACCOUNT_ENTITLEMENT_SCHEMA_VERSION,
                    uid,
                    tier: provenTier,
                    status: 'active',
                    source,
                    grantId: grantId(uid, provenTier, source, reference, revision),
                    revision,
                };

                transaction.set(refs.current, {
                    ...record,
                    issuedAt: FieldValue.serverTimestamp(),
                    updatedAt: FieldValue.serverTimestamp(),
                });
                transaction.create(refs.audit(record.grantId), {
                    ...record,
                    evidence: [{
                        type: isFounder ? 'founder_registry' : fromSubscription ? 'subscription_registry' : 'firebase_auth_email_verification',
                        reference,
                        ...(subscriptionGrantChanged ? {
                            supersedesGrantId: existing.grantId,
                            subscriptionStatus: typeof subscriptionSnapshot.data()?.status === 'string'
                                ? subscriptionSnapshot.data()?.status
                                : 'missing',
                        } : {}),
                    }],
                    issuedAt: FieldValue.serverTimestamp(),
                });
                return record;
            });
        },
    };
}

/**
 * Establishes the Free entitlement only after the server has verified the
 * account identity. Clients cannot choose a tier, grant source, or audit ID.
 */
export async function requireVerifiedAccountEntitlement(
    identity: VerifiedAccountIdentity,
    repository: EntitlementRepository = firestoreEntitlementRepository(getFirestore()),
): Promise<AccountEntitlement> {
    const uid = requireUid(identity.uid);
    if (identity.emailVerified !== true) {
        throw new HttpsError('failed-precondition', 'Verify your email before activating an indii entitlement.');
    }
    return repository.provisionVerifiedAccount(uid);
}

/**
 * Resolves a spend authorization from the current Firebase Auth user, rather
 * than trusting a cached browser token or profile field. It is safe for queue
 * workers and Firestore triggers that do not carry the original request token.
 */
export async function requireVerifiedServerEntitlement(
    rawUid: string,
    identityDirectory: AccountIdentityDirectory = getAuth() as Auth,
    repository: EntitlementRepository = firestoreEntitlementRepository(getFirestore()),
): Promise<AccountEntitlement> {
    const uid = requireUid(rawUid);
    const account = await identityDirectory.getUser(uid);
    if (account.uid !== uid) {
        throw new HttpsError('failed-precondition', 'Resolved account identity does not match the requested entitlement.');
    }
    return requireVerifiedAccountEntitlement({ uid, emailVerified: account.emailVerified }, repository);
}

/** Converts canonical subscription tiers into the server budget policy vocabulary. */
export function entitlementTierToBudgetTier(tier: SubscriptionTier): BudgetTier {
    switch (tier) {
        case SubscriptionTier.FOUNDER:
            return 'founder';
        case SubscriptionTier.START:
        case SubscriptionTier.PRO_MONTHLY:
        case SubscriptionTier.PRO_YEARLY:
            return 'start';
        case SubscriptionTier.BUILD:
        case SubscriptionTier.STUDIO:
            return 'build';
        case SubscriptionTier.SCALE:
            return 'scale';
        case SubscriptionTier.FREE:
        default:
            return 'free';
    }
}

/**
 * Spend tier for a server-resolved entitlement at `now`. A Founding Owner's
 * included AI usage ends at `providerCapacityBoundary.firstYearIncludedUntil`;
 * after that indii stops paying for their AI. A founder record without a
 * readable boundary is treated as still inside its first year, because older
 * grants were written before the boundary existed.
 */
export function budgetTierForEntitlement(
    entitlement: Pick<AccountEntitlement, 'tier' | 'providerCapacityBoundary'>,
    now: Date = new Date(),
): BudgetTier {
    const tier = entitlementTierToBudgetTier(entitlement.tier);
    if (tier !== 'founder') return tier;
    const until = Date.parse(entitlement.providerCapacityBoundary?.firstYearIncludedUntil ?? '');
    if (Number.isFinite(until) && now.getTime() >= until) return 'founder_own_key';
    return 'founder';
}

export interface FounderEntitlementGrantOptions {
    firstYearIncludedUntil?: string;
    seatNumber?: number;
    displayName?: string;
    grantedAt?: string;
}

/**
 * Used by the founder activation and paid Founding Owner checkout transactions
 * so permanent software access, first-year included provider usage boundaries,
 * and permanent recognition are materialized in the server-owned entitlement
 * model independently of recurring subscription status or post-beta renames.
 */
export function writeFounderEntitlementGrant(
    transaction: Transaction,
    firestore: Firestore,
    rawUid: string,
    founderReference: string,
    options: FounderEntitlementGrantOptions = {},
): AccountEntitlement {
    const uid = requireUid(rawUid);
    const source: EntitlementSource = 'founder_activation';
    const grantedAt = options.grantedAt ?? new Date().toISOString();
    const firstYearIncludedUntil = options.firstYearIncludedUntil
        ?? new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString();
    const record: AccountEntitlement = {
        schemaVersion: ACCOUNT_ENTITLEMENT_SCHEMA_VERSION,
        uid,
        tier: SubscriptionTier.FOUNDER,
        status: 'active',
        source,
        grantId: grantId(uid, SubscriptionTier.FOUNDER, source, founderReference),
        softwareAccess: 'permanent',
        providerCapacityBoundary: {
            firstYearIncludedUntil,
            meteredAfterFirstYear: true,
        },
        recognition: {
            permanent: true,
            ...(typeof options.seatNumber === 'number' ? { seatNumber: options.seatNumber } : {}),
            ...(typeof options.displayName === 'string' && options.displayName.trim()
                ? { displayName: options.displayName.trim() }
                : {}),
            grantedAt,
        },
        postBetaMigrationProtected: true,
    };
    const refs = entitlementRefs(firestore, uid);
    transaction.set(refs.current, {
        ...record,
        issuedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
    });
    transaction.create(refs.audit(record.grantId), {
        ...record,
        evidence: [{ type: 'founder_activation', reference: founderReference }],
        issuedAt: FieldValue.serverTimestamp(),
    });
    return record;
}

/**
 * Admission for the low-cost entitlement-provisioning boundary. A verified
 * Firebase account is necessary but not sufficient: App Check protects the
 * callable from scripted browser abuse and Arcjet protects the request rate.
 * The resolved entitlement and policy never come from client input.
 */
export async function admitVerifiedEntitlementProvisioning(
    request: CallableRequest<unknown>,
    dependencies: {
        validateAppCheck?: typeof validateAppCheckV2;
        resolveEntitlement?: typeof requireVerifiedServerEntitlement;
        protect?: typeof protectAuthenticatedApiRequest;
        policyForEntitlement?: typeof policyClassForServerEntitlement;
    } = {},
): Promise<{ uid: string; entitlement: AccountEntitlement }> {
    const validateAppCheck = dependencies.validateAppCheck ?? validateAppCheckV2;
    const resolveEntitlement = dependencies.resolveEntitlement ?? requireVerifiedServerEntitlement;
    const policyForEntitlement = dependencies.policyForEntitlement ?? policyClassForServerEntitlement;

    validateAppCheck(request);
    const uid = typeof request.auth?.uid === 'string' ? request.auth.uid : '';
    if (!uid) throw new HttpsError('unauthenticated', 'Authentication is required.');

    const entitlement = await resolveEntitlement(uid);
    if (!request.rawRequest) {
        throw new HttpsError('unavailable', 'Request protection is temporarily unavailable.');
    }
    const protection = dependencies.protect
        ? await dependencies.protect(request.rawRequest, {
            userId: uid,
            policy: policyForEntitlement({
                tier: entitlement.tier,
                isAdmin: request.auth?.token.admin === true,
            }),
            operationId: `provision-entitlement:${crypto.randomUUID()}`,
        })
        : await protectAuthenticatedApiRequest(request.rawRequest, {
            userId: uid,
            policy: policyForEntitlement({
                tier: entitlement.tier,
                isAdmin: request.auth?.token.admin === true,
            }),
            operationId: `provision-entitlement:${crypto.randomUUID()}`,
        });
    if (!protection.allowed) {
        const code = protection.status === 429
            ? 'resource-exhausted'
            : protection.status === 403
                ? 'permission-denied'
                : 'unavailable';
        throw new HttpsError(code, protection.message, {
            code: protection.code,
            ...(protection.retryAfterSeconds ? { retryAfterSeconds: protection.retryAfterSeconds } : {}),
        });
    }
    return { uid, entitlement };
}

const verifiedEntitlementCallableOptions = {
    secrets: [arcjetKey],
    enforceAppCheck: false,
    region: 'us-central1',
    timeoutSeconds: 30,
    memory: '512MiB' as const,
};

/** Authenticated clients can request only their own verified Free entitlement. */
export const provisionVerifiedFreeEntitlement = onCall(
    verifiedEntitlementCallableOptions,
    async request => {
        const { entitlement } = await admitVerifiedEntitlementProvisioning(request);
        return {
            tier: entitlement.tier,
            status: entitlement.status,
            grantId: entitlement.grantId,
        };
    },
);
