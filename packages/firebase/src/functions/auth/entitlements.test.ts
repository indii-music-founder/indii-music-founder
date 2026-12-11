import { describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  firestore: vi.fn(),
  auth: vi.fn(),
}));

vi.mock('firebase-functions/v2/https', () => ({
  onCall: vi.fn((_options: unknown, handler: unknown) => handler),
  HttpsError: class HttpsError extends Error {
    constructor(
      public code: string,
      message: string,
      public details?: unknown,
    ) {
      super(message);
    }
  },
}));

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => mocks.firestore(),
  FieldValue: { serverTimestamp: () => '__server_timestamp__' },
}));

vi.mock('firebase-admin/auth', () => ({
  getAuth: () => mocks.auth(),
}));

vi.mock('../../middleware/appCheck', () => ({
  validateAppCheckV2: vi.fn(),
}));

vi.mock('../security/arcjet', () => ({
  protectAuthenticatedApiRequest: vi.fn(),
  policyClassForServerEntitlement: vi.fn(),
}));

vi.mock('../../config/secrets', () => ({
  arcjetKey: { name: 'ARCJET_KEY' },
}));

import {
  admitVerifiedEntitlementProvisioning,
  budgetTierForEntitlement,
  entitlementTierToBudgetTier,
  requireVerifiedAccountEntitlement,
  requireVerifiedServerEntitlement,
  resolveServerProvenTier,
  tierRank,
  type AccountEntitlement,
  type EntitlementRepository,
} from './entitlements';
import { SubscriptionTier } from '../../shared/subscription/types';

function activeEntitlement(tier: SubscriptionTier = SubscriptionTier.FREE): AccountEntitlement {
  return {
    schemaVersion: 'account-entitlement.v1',
    uid: 'artist-1',
    tier,
    status: 'active',
    source: 'verified_email',
    grantId: 'grant-1',
  };
}

describe('verified account entitlements', () => {
  it('refuses to issue a spend-bearing entitlement for an unverified email', async () => {
    const repository: EntitlementRepository = {
      provisionVerifiedAccount: vi.fn(),
    };

    await expect(requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: false }, repository))
      .rejects.toThrow('Verify your email');
    expect(repository.provisionVerifiedAccount).not.toHaveBeenCalled();
  });

  it('provisions the server-owned Free entitlement from a verified identity only', async () => {
    const entitlement = activeEntitlement();
    const repository: EntitlementRepository = {
      provisionVerifiedAccount: vi.fn().mockResolvedValue(entitlement),
    };

    await expect(requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true }, repository))
      .resolves.toEqual(entitlement);
    expect(repository.provisionVerifiedAccount).toHaveBeenCalledWith('artist-1');
  });

  it('checks the current Firebase Auth account before a queue worker can spend', async () => {
    const repository: EntitlementRepository = {
      provisionVerifiedAccount: vi.fn().mockResolvedValue(activeEntitlement()),
    };
    const directory = { getUser: vi.fn().mockResolvedValue({ uid: 'artist-1', emailVerified: true }) };

    await expect(requireVerifiedServerEntitlement('artist-1', directory, repository))
      .resolves.toMatchObject({ tier: SubscriptionTier.FREE });
    expect(directory.getUser).toHaveBeenCalledWith('artist-1');
  });

  it('maps only server-recognized entitlement tiers into spend policy tiers', () => {
    expect(entitlementTierToBudgetTier(SubscriptionTier.FREE)).toBe('free');
    expect(entitlementTierToBudgetTier(SubscriptionTier.PRO_MONTHLY)).toBe('start');
    expect(entitlementTierToBudgetTier(SubscriptionTier.PRO_YEARLY)).toBe('start');
    expect(entitlementTierToBudgetTier(SubscriptionTier.STUDIO)).toBe('build');
    expect(entitlementTierToBudgetTier(SubscriptionTier.FOUNDER)).toBe('founder');
  });

  it('gives each public plan its own spend tier', () => {
    expect(entitlementTierToBudgetTier(SubscriptionTier.START)).toBe('start');
    expect(entitlementTierToBudgetTier(SubscriptionTier.BUILD)).toBe('build');
    expect(entitlementTierToBudgetTier(SubscriptionTier.SCALE)).toBe('scale');
  });

  it('ends indii-paid AI for a Founding Owner after their included first year', () => {
    const founder = {
      tier: SubscriptionTier.FOUNDER,
      providerCapacityBoundary: { firstYearIncludedUntil: '2027-12-01T00:00:00.000Z', meteredAfterFirstYear: true },
    };
    expect(budgetTierForEntitlement(founder, new Date('2027-11-30T23:59:59Z'))).toBe('founder');
    expect(budgetTierForEntitlement(founder, new Date('2027-12-01T00:00:00Z'))).toBe('founder_own_key');
    expect(budgetTierForEntitlement({ tier: SubscriptionTier.FOUNDER }, new Date('2030-01-01T00:00:00Z'))).toBe('founder');
    expect(budgetTierForEntitlement({ tier: SubscriptionTier.SCALE }, new Date('2030-01-01T00:00:00Z'))).toBe('scale');
  });

  it('requires App Check before resolving an entitlement or consuming an Arcjet decision', async () => {
    const validateAppCheck = vi.fn(() => {
      throw new Error('Unauthorized: Missing App Check token.');
    });
    const resolveEntitlement = vi.fn();
    const protect = vi.fn();

    await expect(admitVerifiedEntitlementProvisioning({
      auth: { uid: 'artist-1', token: { admin: false } },
      rawRequest: { method: 'POST', headers: {} },
    } as never, { validateAppCheck, resolveEntitlement, protect })).rejects.toThrow('Missing App Check');
    expect(resolveEntitlement).not.toHaveBeenCalled();
    expect(protect).not.toHaveBeenCalled();
  });

  it('fails closed when Arcjet rate-limits a verified account', async () => {
    const entitlement = activeEntitlement();
    const validateAppCheck = vi.fn();
    const resolveEntitlement = vi.fn().mockResolvedValue(entitlement);
    const protect = vi.fn().mockResolvedValue({
      allowed: false,
      status: 429,
      code: 'RATE_LIMITED',
      message: 'Too many requests. Please slow down.',
      retryAfterSeconds: 30,
    });
    const policyForEntitlement = vi.fn().mockReturnValue('verified-free');

    await expect(admitVerifiedEntitlementProvisioning({
      auth: { uid: 'artist-1', token: { admin: false } },
      rawRequest: { method: 'POST', headers: {} },
    } as never, { validateAppCheck, resolveEntitlement, protect, policyForEntitlement } as never)).rejects.toMatchObject({
      code: 'resource-exhausted',
      details: { code: 'RATE_LIMITED', retryAfterSeconds: 30 },
    });
    expect(protect).toHaveBeenCalledWith(
      expect.objectContaining({ method: 'POST' }),
      expect.objectContaining({ userId: 'artist-1', policy: 'verified-free' }),
    );
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Server-proven tier resolution — the founder/paid-tiers fix. Entitlements must
// resolve from server-owned registries (founders/{uid}, subscriptions/{uid}),
// never from client-writable profile fields, and must self-heal a stale FREE.
// ─────────────────────────────────────────────────────────────────────────────

describe('server-proven tier resolution', () => {
  it('ranks tiers so upgrades are one-directional and safe', () => {
    expect(tierRank(SubscriptionTier.FREE)).toBe(0);
    expect(tierRank(SubscriptionTier.PRO_MONTHLY)).toBe(1);
    expect(tierRank(SubscriptionTier.PRO_YEARLY)).toBe(1);
    expect(tierRank(SubscriptionTier.STUDIO)).toBe(2);
    expect(tierRank(SubscriptionTier.FOUNDER)).toBe(3);
  });

  it('prefers the founder registry over any subscription record', () => {
    expect(resolveServerProvenTier({
      isFounder: true,
      subscription: { tier: 'pro_monthly', status: 'active' },
    })).toBe(SubscriptionTier.FOUNDER);
  });

  it('materializes paid tiers only from recognized entitled subscription statuses', () => {
    expect(resolveServerProvenTier({
      isFounder: false,
      subscription: { tier: 'studio', status: 'active' },
    })).toBe(SubscriptionTier.STUDIO);
    expect(resolveServerProvenTier({
      isFounder: false,
      subscription: { tier: 'pro_monthly', status: 'trialing' },
    })).toBe(SubscriptionTier.PRO_MONTHLY);
    expect(resolveServerProvenTier({
      isFounder: false,
      subscription: { tier: 'pro_yearly', status: 'past_due' },
    })).toBe(SubscriptionTier.PRO_YEARLY);
    for (const status of ['incomplete', 'canceled', 'unknown', undefined]) {
      expect(resolveServerProvenTier({
        isFounder: false,
        subscription: { tier: 'studio', ...(status ? { status } : {}) },
      })).toBe(SubscriptionTier.FREE);
    }
  });

  it('ignores canceled or free subscriptions and falls back to FREE', () => {
    expect(resolveServerProvenTier({
      isFounder: false,
      subscription: { tier: 'founder', status: 'canceled' },
    })).toBe(SubscriptionTier.FREE);
    expect(resolveServerProvenTier({
      isFounder: false,
      subscription: { tier: 'free', status: 'active' },
    })).toBe(SubscriptionTier.FREE);
    expect(resolveServerProvenTier({ isFounder: false })).toBe(SubscriptionTier.FREE);
  });
});

describe('firestore entitlement provisioning (founder self-heal)', () => {
  function firestoreHarness(documents: Map<string, Record<string, unknown>>) {
    const ref = (path: string) => ({
      path,
      collection: (name: string) => ({
        doc: (id: string) => ref(`${path}/${name}/${id}`),
      }),
    });
    const transaction = {
      get: vi.fn(async (reference: { path: string }) => {
        const data = documents.get(reference.path);
        return { exists: Boolean(data), data: () => data };
      }),
      set: vi.fn((reference: { path: string }, values: Record<string, unknown>) => {
        documents.set(reference.path, { ...(documents.get(reference.path) || {}), ...values });
      }),
      create: vi.fn((reference: { path: string }, values: Record<string, unknown>) => {
        if (documents.has(reference.path)) throw new Error(`Document already exists: ${reference.path}`);
        documents.set(reference.path, { ...values });
      }),
    };
    const db = {
      collection: (name: string) => ({ doc: (id: string) => ref(`${name}/${id}`) }),
      runTransaction: vi.fn(async (
        handler: (tx: typeof transaction) => Promise<unknown>,
      ) => handler(transaction)),
    };
    return { db, transaction };
  }

  it('provisions FOUNDER when founders/{uid} exists and no entitlement is recorded', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['founders/artist-1', { uid: 'artist-1', seat: 1 }],
    ]);
    const { db } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const entitlement = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(entitlement).toMatchObject({ tier: SubscriptionTier.FOUNDER, source: 'founder_registry_migration' });
    expect(documents.get('users/artist-1/entitlements/current')).toMatchObject({
      tier: SubscriptionTier.FOUNDER,
      uid: 'artist-1',
    });
  });

  it('upgrades a stale FREE entitlement in place when the founder registry appears later', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['founders/artist-1', { uid: 'artist-1', seat: 1 }],
      ['users/artist-1/entitlements/current', {
        schemaVersion: 'account-entitlement.v1',
        uid: 'artist-1',
        tier: SubscriptionTier.FREE,
        status: 'active',
        source: 'verified_email',
        grantId: 'grant-free',
      }],
    ]);
    const { db, transaction } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const entitlement = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(entitlement).toMatchObject({ tier: SubscriptionTier.FOUNDER });
    expect(transaction.set).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'users/artist-1/entitlements/current' }),
      expect.objectContaining({ tier: SubscriptionTier.FOUNDER }),
    );
  });

  it('materializes a paid tier from subscriptions/{uid} with a subscription-migration grant', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['subscriptions/artist-1', { tier: 'pro_monthly', status: 'active' }],
    ]);
    const { db } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const entitlement = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(entitlement).toMatchObject({ tier: SubscriptionTier.PRO_MONTHLY, source: 'subscription_migration' });
    expect(documents.get('users/artist-1/entitlements/current')).toMatchObject({
      tier: SubscriptionTier.PRO_MONTHLY,
    });
  });

  it('downgrades a subscription-backed grant when the server subscription is canceled', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['subscriptions/artist-1', { tier: 'pro_monthly', status: 'canceled' }],
      ['users/artist-1/entitlements/current', {
        schemaVersion: 'account-entitlement.v1',
        uid: 'artist-1',
        tier: SubscriptionTier.PRO_MONTHLY,
        status: 'active',
        source: 'subscription_migration',
        grantId: 'grant-subscription-before-cancel',
        revision: 4,
      }],
    ]);
    const { db, transaction } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const entitlement = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(entitlement).toMatchObject({
      tier: SubscriptionTier.FREE,
      source: 'verified_email',
      revision: 5,
    });
    expect(entitlement.grantId).not.toBe('grant-subscription-before-cancel');
    expect(transaction.set).toHaveBeenCalledWith(
      expect.objectContaining({ path: 'users/artist-1/entitlements/current' }),
      expect.objectContaining({ tier: SubscriptionTier.FREE, revision: 5 }),
    );
    expect([...documents.entries()].find(([path]) => path.includes('/entitlementAudit/'))?.[1]).toMatchObject({
      evidence: [{
        supersedesGrantId: 'grant-subscription-before-cancel',
        subscriptionStatus: 'canceled',
      }],
    });
  });

  it('reconciles a lower paid subscription tier instead of retaining stale higher access', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['subscriptions/artist-1', { tier: 'pro_monthly', status: 'active' }],
      ['users/artist-1/entitlements/current', {
        schemaVersion: 'account-entitlement.v1',
        uid: 'artist-1',
        tier: SubscriptionTier.STUDIO,
        status: 'active',
        source: 'subscription_migration',
        grantId: 'grant-studio-before-downgrade',
      }],
    ]);
    const { db } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const entitlement = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(entitlement).toMatchObject({
      tier: SubscriptionTier.PRO_MONTHLY,
      source: 'subscription_migration',
      revision: 1,
    });
    expect(entitlement.grantId).not.toBe('grant-studio-before-downgrade');
  });

  it('uses a new audit identity after cancellation and later subscription reactivation', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['subscriptions/artist-1', { tier: 'pro_monthly', status: 'canceled' }],
      ['users/artist-1/entitlements/current', {
        schemaVersion: 'account-entitlement.v1',
        uid: 'artist-1',
        tier: SubscriptionTier.PRO_MONTHLY,
        status: 'active',
        source: 'subscription_migration',
        grantId: 'grant-subscription-before-cancel',
        revision: 1,
      }],
      ['users/artist-1/entitlementAudit/grant-subscription-before-cancel', {
        tier: SubscriptionTier.PRO_MONTHLY,
      }],
    ]);
    const { db } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const revoked = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });
    expect(revoked.tier).toBe(SubscriptionTier.FREE);

    documents.set('subscriptions/artist-1', { tier: 'pro_monthly', status: 'active' });
    const reactivated = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(reactivated.tier).toBe(SubscriptionTier.PRO_MONTHLY);
    expect(reactivated.grantId).not.toBe('grant-subscription-before-cancel');
    expect(documents.has(`users/artist-1/entitlementAudit/${reactivated.grantId}`)).toBe(true);
  });

  it('keeps an existing FOUNDER entitlement without rewriting it', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['founders/artist-1', { uid: 'artist-1', seat: 1 }],
      ['users/artist-1/entitlements/current', {
        schemaVersion: 'account-entitlement.v1',
        uid: 'artist-1',
        tier: SubscriptionTier.FOUNDER,
        status: 'active',
        source: 'founder_activation',
        grantId: 'grant-founder',
      }],
    ]);
    const { db, transaction } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const entitlement = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(entitlement.grantId).toBe('grant-founder');
    expect(transaction.set).not.toHaveBeenCalled();
    expect(transaction.create).not.toHaveBeenCalled();
  });

  it('does not downgrade a perpetual founder activation because a subscription was canceled', async () => {
    const documents = new Map<string, Record<string, unknown>>([
      ['subscriptions/artist-1', { tier: 'pro_monthly', status: 'canceled' }],
      ['users/artist-1/entitlements/current', {
        schemaVersion: 'account-entitlement.v1',
        uid: 'artist-1',
        tier: SubscriptionTier.FOUNDER,
        status: 'active',
        source: 'founder_activation',
        grantId: 'grant-founder-perpetual',
      }],
    ]);
    const { db, transaction } = firestoreHarness(documents);
    mocks.firestore.mockReturnValue(db);

    const entitlement = await requireVerifiedAccountEntitlement({ uid: 'artist-1', emailVerified: true });

    expect(entitlement).toMatchObject({ tier: SubscriptionTier.FOUNDER, source: 'founder_activation' });
    expect(transaction.set).not.toHaveBeenCalled();
  });
});
