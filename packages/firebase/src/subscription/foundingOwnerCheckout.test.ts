import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';

const docs = new Map<string, Record<string, unknown>>();

function makeDocRef(path: string) {
  return {
    path,
    id: path.split('/').pop()!,
    get: async () => {
      const data = docs.get(path);
      return {
        exists: data !== undefined,
        id: path.split('/').pop()!,
        data: () => data,
      };
    },
    collection: (sub: string) => makeCollectionRef(`${path}/${sub}`),
  };
}

function makeCollectionRef(path: string) {
  return {
    path,
    doc: (id: string) => makeDocRef(`${path}/${id}`),
    // Direct children of this collection, like a Firestore collection query.
    get: async () => {
      const prefix = `${path}/`;
      const children = [...docs.entries()].filter(([key]) => key.startsWith(prefix) && !key.slice(prefix.length).includes('/'));
      return {
        size: children.length,
        docs: children.map(([key, data]) => ({ id: key.slice(prefix.length), data: () => data })),
      };
    },
  };
}

function makeFakeFirestore() {
  return {
    collection: (name: string) => makeCollectionRef(name),
    runTransaction: async <T>(fn: (tx: unknown) => Promise<T>): Promise<T> => {
      const tx = {
        get: async (ref: ReturnType<typeof makeDocRef>) => ref.get(),
        set: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>, opts?: { merge?: boolean }) => {
          const prev = opts?.merge ? (docs.get(ref.path) ?? {}) : {};
          docs.set(ref.path, { ...prev, ...data });
        },
        create: (ref: ReturnType<typeof makeDocRef>, data: Record<string, unknown>) => {
          if (docs.has(ref.path)) {
            throw new Error(`Document already exists: ${ref.path}`);
          }
          docs.set(ref.path, data);
        },
        update: (ref: ReturnType<typeof makeDocRef>, patch: Record<string, unknown>) => {
          const prev = docs.get(ref.path) ?? {};
          docs.set(ref.path, { ...prev, ...patch });
        },
      };
      return fn(tx);
    },
  };
}

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: { serverTimestamp: () => '__SERVER_TS__' },
  getFirestore: () => makeFakeFirestore(),
}));

vi.mock('firebase-functions/v2/https', () => ({
  HttpsError: class HttpsError extends Error {
    constructor(public code: string, message: string) {
      super(message);
    }
  },
  onCall: (_opts: unknown, handler: unknown) => handler,
}));

vi.mock('firebase-functions/logger', () => ({
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock('../stripe/config', () => ({
  stripe: {
    customers: { create: vi.fn().mockResolvedValue({ id: 'cus_founder_1' }) },
    checkout: { sessions: { create: vi.fn().mockResolvedValue({ id: 'cs_founder_1', url: 'https://checkout.stripe.com/cs_founder_1' }) } },
  },
  getPriceId: vi.fn().mockReturnValue('price_founder_2500'),
}));

import {
  FOUNDING_OWNER_PRICE_CENTS,
  verifyFoundingOwnerEligibility,
  fulfillFoundingOwnerCheckout,
} from './foundingOwnerCheckout';
import { tierRank, entitlementTierToBudgetTier } from '../functions/auth/entitlements';
import { SubscriptionTier } from '../shared/subscription/types';

describe('Founding Owner eligibility, fulfillment, and tier ranking (ISSUE-1424)', () => {
  beforeEach(() => {
    docs.clear();
  });

  it('ranks and budgets all public beta tiers (START, BUILD, SCALE) and keeps FOUNDER highest', () => {
    expect(tierRank(SubscriptionTier.FREE)).toBe(0);
    expect(tierRank(SubscriptionTier.START)).toBeGreaterThan(tierRank(SubscriptionTier.FREE));
    expect(tierRank(SubscriptionTier.BUILD)).toBeGreaterThan(tierRank(SubscriptionTier.START));
    expect(tierRank(SubscriptionTier.SCALE)).toBeGreaterThan(tierRank(SubscriptionTier.BUILD));
    expect(tierRank(SubscriptionTier.FOUNDER)).toBeGreaterThan(tierRank(SubscriptionTier.SCALE));

    expect(entitlementTierToBudgetTier(SubscriptionTier.START)).toBe('pro');
    expect(entitlementTierToBudgetTier(SubscriptionTier.BUILD)).toBe('pro');
    expect(entitlementTierToBudgetTier(SubscriptionTier.SCALE)).toBe('enterprise');
    expect(entitlementTierToBudgetTier(SubscriptionTier.FOUNDER)).toBe('founder');
  });

  it('lets any verified account buy, invited or not, and refuses an existing founder or an unverified email', async () => {
    const db = makeFakeFirestore() as never;

    // No waitlist entry: the verified sign-in email is enough (invitation gate removed 2026-12-08).
    await expect(verifyFoundingOwnerEligibility('user-new', db, 'New@Example.com')).resolves.toEqual({
      uid: 'user-new',
      email: 'new@example.com',
      queuePosition: 0,
      waitlistStatus: 'none',
    });

    // Still waiting on the list: no longer blocked.
    docs.set('foundingArtistWaitlist/user-waiting', {
      email: 'artist@example.com',
      emailVerified: true,
      status: 'waitlisted',
      queuePosition: 12,
    });
    await expect(verifyFoundingOwnerEligibility('user-waiting', db)).resolves.toMatchObject({
      email: 'artist@example.com',
      queuePosition: 12,
      waitlistStatus: 'waitlisted',
    });

    // No verified email anywhere.
    docs.set('foundingArtistWaitlist/user-unverified', {
      email: 'artist@example.com',
      emailVerified: false,
      status: 'invited',
      queuePosition: 3,
    });
    await expect(verifyFoundingOwnerEligibility('user-unverified', db)).rejects.toMatchObject({
      code: 'failed-precondition',
    });

    docs.set('founders/user-new', { uid: 'user-new', softwareAccess: 'permanent' });
    await expect(verifyFoundingOwnerEligibility('user-new', db, 'new@example.com')).rejects.toMatchObject({
      code: 'already-exists',
    });
  });

  it('gives a card buyer the next seat, a receipt hash anyone can recompute, a public entry and founder status', async () => {
    const db = makeFakeFirestore() as never;
    const now = new Date('2026-12-08T12:00:00.000Z');
    docs.set('founders/owner-uid', { seat: 1, name: 'Owner', joinedAt: '2026-03-17T00:00:00.000Z', verificationHash: 'a'.repeat(64), agreementVersion: '1.0.0' });
    docs.set('founders/early-uid', { seat: 2, name: 'Early', joinedAt: '2026-11-01T00:00:00.000Z', verificationHash: 'b'.repeat(64), agreementVersion: '1.0.0' });

    const result = await fulfillFoundingOwnerCheckout({
      id: 'cs_seat_3',
      payment_status: 'paid',
      amount_total: FOUNDING_OWNER_PRICE_CENTS,
      currency: 'usd',
      customer_details: { name: 'Kai <script>' },
      metadata: { type: 'founder_seat', userId: 'buyer-3', recognitionName: 'Kai Rivers' },
    } as unknown as Stripe.Checkout.Session, db, now);

    const expectedHash = createHash('sha256').update('Kai Rivers|1.0.0|2026-12-08T12:00:00.000Z').digest('hex');
    expect(result).toMatchObject({ seat: 3, verificationHash: expectedHash });
    expect(docs.get('founders/buyer-3')).toMatchObject({
      seat: 3,
      name: 'Kai Rivers',
      joinedAt: '2026-12-08T12:00:00.000Z',
      verificationHash: expectedHash,
      agreementVersion: '1.0.0',
    });
    expect(docs.get('founders_meta/summary')?.founders).toEqual([
      expect.objectContaining({ seat: 1 }),
      expect.objectContaining({ seat: 2 }),
      { seat: 3, name: 'Kai Rivers', joinedAt: '2026-12-08T12:00:00.000Z', verificationHash: expectedHash, agreementVersion: '1.0.0' },
    ]);
    expect(docs.get('subscriptions/buyer-3')).toMatchObject({ tier: SubscriptionTier.FOUNDER, status: 'active' });
    expect(docs.get('users/buyer-3')).toMatchObject({ isFounder: true, tier: SubscriptionTier.FOUNDER });

    // A repeated delivery keeps the same seat and receipt.
    const again = await fulfillFoundingOwnerCheckout({
      id: 'cs_seat_3',
      payment_status: 'paid',
      amount_total: FOUNDING_OWNER_PRICE_CENTS,
      currency: 'usd',
      metadata: { type: 'founder_seat', userId: 'buyer-3' },
    } as unknown as Stripe.Checkout.Session, db, new Date('2026-12-09T00:00:00.000Z'));
    expect(again.alreadyFulfilled).toBe(true);
    expect(docs.get('founders/buyer-3')?.seat).toBe(3);
  });

  it('names the seat after the buyer only with a clean name, otherwise "Founder N"', async () => {
    const db = makeFakeFirestore() as never;
    await fulfillFoundingOwnerCheckout({
      id: 'cs_unnamed',
      payment_status: 'paid',
      amount_total: FOUNDING_OWNER_PRICE_CENTS,
      currency: 'usd',
      customer_details: { name: '<img src=x>' },
      metadata: { type: 'founder_seat', userId: 'buyer-x' },
    } as unknown as Stripe.Checkout.Session, db, new Date('2026-12-08T12:00:00.000Z'));
    expect(docs.get('founders/buyer-x')).toMatchObject({ seat: 2, name: 'Founder 2' });
  });

  it('ignores unpaid sessions and rejects underpaid sessions', async () => {
    const db = makeFakeFirestore() as never;
    const unpaid = {
      id: 'cs_unpaid',
      payment_status: 'unpaid',
      amount_total: FOUNDING_OWNER_PRICE_CENTS,
      currency: 'usd',
      metadata: { type: 'founder_seat', userId: 'artist-1' },
    } as unknown as Stripe.Checkout.Session;

    const unpaidRes = await fulfillFoundingOwnerCheckout(unpaid, db);
    expect(unpaidRes.alreadyFulfilled).toBe(false);
    expect(docs.has('founders/artist-1')).toBe(false);

    const underpaid = {
      id: 'cs_underpaid',
      payment_status: 'paid',
      amount_total: FOUNDING_OWNER_PRICE_CENTS - 1,
      currency: 'usd',
      metadata: { type: 'founder_seat', userId: 'artist-1' },
    } as unknown as Stripe.Checkout.Session;

    await expect(fulfillFoundingOwnerCheckout(underpaid, db)).rejects.toThrow('below seat price');
  });

  it('records which link sold the seat on the fulfillment record, for creator commissions', async () => {
    const db = makeFakeFirestore() as never;
    const paidSession = {
      id: 'cs_paid_attr',
      payment_status: 'paid',
      amount_total: FOUNDING_OWNER_PRICE_CENTS,
      currency: 'usd',
      metadata: { type: 'founder_seat', userId: 'artist-attr', utm_source: 'andrew-southworth', utm_medium: 'youtube' },
    } as unknown as Stripe.Checkout.Session;

    await fulfillFoundingOwnerCheckout(paidSession, db);

    expect(docs.get('founder_fulfillment_queue/cs_paid_attr')?.acquisition).toEqual({
      utm_source: 'andrew-southworth',
      utm_medium: 'youtube',
    });
  });

  it('atomically grants permanent software access, 1-year usage boundary, recognition, and waitlist acceptance idempotently', async () => {
    const db = makeFakeFirestore() as never;
    const now = new Date('2026-11-26T12:00:00.000Z');
    docs.set('foundingArtistWaitlist/artist-42', {
      email: 'founder42@example.com',
      emailVerified: true,
      status: 'invited',
      queuePosition: 7,
    });

    const paidSession = {
      id: 'cs_paid_42',
      payment_status: 'paid',
      amount_total: FOUNDING_OWNER_PRICE_CENTS,
      currency: 'usd',
      payment_intent: 'pi_42',
      customer_details: { email: 'founder42@example.com', name: 'Nova Vale' },
      metadata: { type: 'founder_seat', userId: 'artist-42', recognitionName: 'Nova Vale' },
    } as unknown as Stripe.Checkout.Session;

    const first = await fulfillFoundingOwnerCheckout(paidSession, db, now);
    expect(first.alreadyFulfilled).toBe(false);
    expect(first.uid).toBe('artist-42');
    expect(first.firstYearIncludedUntil).toBe('2027-11-26T12:00:00.000Z');

    const entitlement = docs.get('users/artist-42/entitlements/current');
    expect(entitlement).toMatchObject({
      uid: 'artist-42',
      tier: SubscriptionTier.FOUNDER,
      status: 'active',
      softwareAccess: 'permanent',
      postBetaMigrationProtected: true,
      providerCapacityBoundary: {
        firstYearIncludedUntil: '2027-11-26T12:00:00.000Z',
        meteredAfterFirstYear: true,
      },
      recognition: {
        permanent: true,
        displayName: 'Nova Vale',
        grantedAt: '2026-11-26T12:00:00.000Z',
      },
    });

    expect(docs.get('foundingArtistWaitlist/artist-42')?.status).toBe('accepted');
    expect(docs.get('founders/artist-42')).toMatchObject({
      softwareAccess: 'permanent',
      postBetaMigrationProtected: true,
      stripeSessionId: 'cs_paid_42',
    });

    // Idempotent retry returns alreadyFulfilled without throwing or duplicating audit docs.
    const second = await fulfillFoundingOwnerCheckout(paidSession, db, now);
    expect(second.alreadyFulfilled).toBe(true);
    expect(second.grantId).toBe(first.grantId);
  });
});
