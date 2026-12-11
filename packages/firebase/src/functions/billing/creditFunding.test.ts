import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  firestore: vi.fn(),
}));

vi.mock('firebase-functions/v2/https', () => ({
  onCall: vi.fn((_options, handler) => handler),
  HttpsError: class HttpsError extends Error {
    constructor(public code: string, message: string, public details?: unknown) {
      super(message);
    }
  },
}));

vi.mock('firebase-functions/v2/scheduler', () => ({
  onSchedule: vi.fn((_options, handler) => handler),
}));

vi.mock('firebase-admin', () => ({
  firestore: Object.assign(mocks.firestore, {
    Timestamp: { fromMillis: (millis: number) => ({ toMillis: () => millis }) },
  }),
}));

vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    increment: vi.fn((value: number) => ({ __increment: value })),
    serverTimestamp: vi.fn(() => '__server_timestamp__'),
  },
}));

vi.mock('../../middleware/appCheck', () => ({ validateAppCheckV2: vi.fn() }));
vi.mock('../auth/entitlements', () => ({
  requireVerifiedServerEntitlement: vi.fn(),
  budgetTierForEntitlement: vi.fn(),
}));
vi.mock('../security/arcjet', () => ({
  protectAuthenticatedApiRequest: vi.fn(),
  policyClassForServerEntitlement: vi.fn(),
}));
vi.mock('../../config/secrets', () => ({ arcjetKey: { name: 'ARCJET_KEY' } }));

import {
  checkOperationBudget,
  finalizeOperationReservation,
  reduceOperationReservation,
} from './enforceOperationCost';
import { creditShortfallReason, creditsForCost } from './creditFunding';
import {
  applyPlanImageLimits,
  applyPlanVideoLimits,
  assertPlanAllowsOmniVideo,
  resolvePlanVideoLimits,
} from './planMediaLimits';

type Doc = Record<string, unknown>;

function applyValues(current: Doc, values: Doc): Doc {
  const next = { ...current };
  for (const [key, value] of Object.entries(values)) {
    if (value && typeof value === 'object' && '__increment' in value) {
      next[key] = Number(next[key] || 0) + Number((value as { __increment: number }).__increment);
    } else {
      next[key] = value;
    }
  }
  return next;
}

function harness(documents: Map<string, Doc>) {
  const write = (reference: { path: string }, values: Doc) => {
    documents.set(reference.path, applyValues(documents.get(reference.path) || {}, values));
  };
  const transaction = {
    get: vi.fn(async (reference: { path: string }) => {
      const data = documents.get(reference.path);
      return { exists: Boolean(data), data: () => data };
    }),
    set: vi.fn((reference: { path: string }, values: Doc) => write(reference, values)),
    update: vi.fn((reference: { path: string }, values: Doc) => write(reference, values)),
  };
  return {
    doc: vi.fn((path: string) => ({ path })),
    collection: vi.fn((name: string) => ({ doc: vi.fn((id: string) => ({ path: `${name}/${id}` })) })),
    runTransaction: vi.fn(async (handler: (tx: typeof transaction) => Promise<unknown>) => handler(transaction)),
  };
}

const now = new Date();
const today = now.toISOString().split('T')[0]!;
const month = today.slice(0, 7);
const monthlyPath = `users/user-1/costLedger/monthly-${month}`;
const dailyPath = `users/user-1/costLedger/daily-${today}`;
const hourlyPath = `users/user-1/costLedger/hourly-${now.toISOString().slice(0, 13)}`;
const walletPath = 'users/user-1/wallet/current';
const legacyPath = 'user_credits/user-1';

function creditDocs(documents: Map<string, Doc>, type: 'CONSUMPTION' | 'REFUND'): Doc[] {
  return [...documents.entries()]
    .filter(([path, data]) => path.startsWith('users/user-1/credit_transactions/') && data.type === type)
    .map(([, data]) => data);
}

describe('creditsForCost', () => {
  it('charges one credit per $0.0025, rounded up, and at least one for any paid operation', () => {
    expect(creditsForCost(0)).toBe(0);
    expect(creditsForCost(-1)).toBe(0);
    expect(creditsForCost(0.0001)).toBe(1);
    expect(creditsForCost(0.0025)).toBe(1);
    expect(creditsForCost(0.0026)).toBe(2);
    expect(creditsForCost(5)).toBe(2000);
    // Float noise never adds a credit.
    expect(creditsForCost(0.1 + 0.2)).toBe(120);
  });

  it('points a short wallet to the credit packs and upgrading', () => {
    const reason = creditShortfallReason('Monthly limit reached.', 2000, 40);
    expect(reason).toContain('Monthly limit reached.');
    expect(reason).toContain('needs 2,000 credits and your wallet has 40');
    expect(reason).toContain('500 credits for $5');
    expect(reason).toContain('upgrade your plan');
  });
});

describe('plan media limits', () => {
  it('refuses Free plan video unless credits pay for it', () => {
    expect(() => applyPlanVideoLimits('free', 'fast', '720p')).toThrow(/Pay with credits/);
    expect(applyPlanVideoLimits('free', 'pro', '4k', 'credits')).toMatchObject({
      model: 'pro', resolution: '4k', adjustment: null,
    });
  });

  it('cuts video to each paid plan\'s best model and resolution', () => {
    expect(applyPlanVideoLimits('start', 'veo-3.1-generate-001', '4k')).toMatchObject({
      model: 'lite',
      resolution: '720p',
      adjustment: { plan: 'Start', requested: { model: 'fast', size: '4k' }, applied: { model: 'lite', size: '720p' } },
    });
    expect(applyPlanVideoLimits('build', 'pro', '4k')).toMatchObject({ model: 'lite', resolution: '1080p' });
    expect(applyPlanVideoLimits('scale', 'pro', '4k')).toMatchObject({ model: 'pro', resolution: '4k', adjustment: null });
    expect(applyPlanVideoLimits('founder', 'pro', '4k').adjustment).toBeNull();
  });

  it('keeps Omni remix to Scale and Founder plans or credits', () => {
    expect(() => assertPlanAllowsOmniVideo('build')).toThrow(/Pay with credits or upgrade to Scale/);
    expect(() => assertPlanAllowsOmniVideo('build', 'credits')).not.toThrow();
    expect(() => assertPlanAllowsOmniVideo('scale')).not.toThrow();
  });

  it('cuts image model and size to the plan', () => {
    expect(applyPlanImageLimits('free', 'pro', '4K')).toMatchObject({ model: 'fast', imageSize: '1K' });
    expect(applyPlanImageLimits('start', 'pro', '2K')).toMatchObject({ model: 'fast', imageSize: '1K' });
    expect(applyPlanImageLimits('build', 'pro', '4K')).toMatchObject({ model: 'pro', imageSize: '2K' });
    expect(applyPlanImageLimits('scale', 'pro', '4K').adjustment).toBeNull();
    expect(applyPlanImageLimits('start', 'pro', '4K', 'credits').adjustment).toBeNull();
    expect(applyPlanImageLimits('build', 'fast', undefined).adjustment).toBeNull();
  });

  it('reads who pays only when the plan would change the request', async () => {
    const loadFunding = vi.fn(async () => 'credits' as const);
    await expect(resolvePlanVideoLimits('scale', 'pro', '4k', loadFunding)).resolves.toMatchObject({ model: 'pro' });
    expect(loadFunding).not.toHaveBeenCalled();

    await expect(resolvePlanVideoLimits('start', 'pro', '4k', loadFunding)).resolves.toMatchObject({
      model: 'pro', resolution: '4k', adjustment: null,
    });
    await expect(resolvePlanVideoLimits('free', 'fast', '720p', loadFunding)).resolves.toMatchObject({ model: 'fast' });
    expect(loadFunding).toHaveBeenCalledTimes(2);
  });
});

describe('credit-funded AI operations', () => {
  beforeEach(() => {
    mocks.firestore.mockReset();
  });

  it('pays from the wallet once the monthly plan limit is used up', async () => {
    const documents = new Map<string, Doc>([
      [monthlyPath, { totalCost: 7.99 }],
      [walletPath, { balanceCredits: 1000 }],
      [legacyPath, { balance: 1000 }],
    ]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'start', estimatedCost: 0.5, operationType: 'video', operationId: 'op-cap',
    });

    expect(result).toMatchObject({ allowed: true, fundedBy: 'credits', creditsCharged: 200, creditBalance: 800 });
    expect(documents.get(walletPath)?.balanceCredits).toBe(800);
    expect(documents.get(legacyPath)?.balance).toBe(800);
    expect(creditDocs(documents, 'CONSUMPTION')).toEqual([
      expect.objectContaining({ amountCredits: 200, balanceAfter: 800, referenceId: 'op-cap' }),
    ]);
    // The plan's own spend stays where it was; only the hourly count moves.
    expect(documents.get(monthlyPath)?.totalCost).toBe(7.99);
    expect(documents.get(dailyPath)).toBeUndefined();
    expect(documents.get(hourlyPath)?.operationCount).toBe(1);
    expect(documents.get('costLedger/op-cap')).toMatchObject({
      status: 'APPROVED', fundedBy: 'credits', creditsCharged: 200, ledgerDocumentPaths: { hourly: hourlyPath },
    });
  });

  it('refuses with a buy-credits answer when the wallet can\'t cover the operation', async () => {
    const documents = new Map<string, Doc>([
      [monthlyPath, { totalCost: 8 }],
      [walletPath, { balanceCredits: 10 }],
    ]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'start', estimatedCost: 0.5, operationType: 'video', operationId: 'op-short',
    });

    expect(result).toMatchObject({ allowed: false, creditsRequired: 200, creditBalance: 10, canBuyCredits: true });
    expect(result.reason).toContain("used your plan's AI for this month");
    expect(result.reason).toContain('Buy a credit pack');
    expect(documents.get(walletPath)?.balanceCredits).toBe(10);
    expect(documents.has('costLedger/op-short')).toBe(false);
  });

  it('lets credits pay for video on the Free plan', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 500 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'free', estimatedCost: 0.3, operationType: 'video', operationId: 'op-free',
    });

    expect(result).toMatchObject({ allowed: true, fundedBy: 'credits', creditsCharged: 120, creditBalance: 380 });
  });

  it('keeps a Founding Owner generating on credits after the included year', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 50 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'founder_own_key', estimatedCost: 0.01, operationType: 'image', operationId: 'op-fok',
    });

    expect(result).toMatchObject({ allowed: true, fundedBy: 'credits', creditsCharged: 4, creditBalance: 46 });
  });

  it('pays with credits when the caller asks, even with plan budget left', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 100 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'scale', estimatedCost: 0.1, operationType: 'image',
      operationId: 'op-ask', metadata: { payWithCredits: true },
    });

    expect(result).toMatchObject({ allowed: true, fundedBy: 'credits', creditsCharged: 40, creditBalance: 60 });
    expect(documents.get(monthlyPath)).toBeUndefined();
  });

  it('refuses an asked-for credit payment the wallet can\'t cover', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 3 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'scale', estimatedCost: 0.1, operationType: 'image',
      operationId: 'op-ask-short', metadata: { payWithCredits: true },
    });

    expect(result).toMatchObject({ allowed: false, creditsRequired: 40, creditBalance: 3, canBuyCredits: true });
  });

  it('offers credits before reserving a request the plan would cut down', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 900 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'start', estimatedCost: 1.2, operationType: 'video',
      operationId: 'op-offer', metadata: { offerPlanMediaChoice: true, model: 'pro', resolution: '4k' },
    });

    expect(result).toMatchObject({
      allowed: false,
      creditsRequired: 480,
      creditBalance: 900,
      planAdjustment: {
        plan: 'Start',
        requested: { model: 'pro', size: '4k' },
        applied: { model: 'lite', size: '720p' },
      },
    });
    expect(result.canBuyCredits).toBeUndefined();
    expect(documents.has('costLedger/op-offer')).toBe(false);
    expect(documents.get(hourlyPath)).toBeUndefined();
  });

  it('reserves on the plan once the user keeps the plan version', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 900 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'build', estimatedCost: 0.24, operationType: 'image', operationId: 'op-plan',
      metadata: { offerPlanMediaChoice: true, planMediaChoice: 'plan', model: 'pro', imageSize: '4k' },
    });

    expect(result.allowed).toBe(true);
    expect(result.creditsCharged).toBeUndefined();
    expect(result.planAdjustment).toBeUndefined();
  });

  it('does not charge credits the user declined when the plan runs out meanwhile', async () => {
    const documents = new Map<string, Doc>([
      [monthlyPath, { totalCost: 22 }],
      [walletPath, { balanceCredits: 900 }],
    ]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'build', estimatedCost: 0.24, operationType: 'image', operationId: 'op-declined',
      metadata: { offerPlanMediaChoice: true, planMediaChoice: 'plan', model: 'pro', imageSize: '4k' },
    });

    expect(result).toMatchObject({ allowed: false, creditBalance: 900 });
    expect(result.reason).toContain('no credits were used');
    expect(documents.get(walletPath)?.balanceCredits).toBe(900);
    expect(documents.has('costLedger/op-declined')).toBe(false);
  });

  it('runs as asked with credits and makes no offer', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 900 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const result = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'build', estimatedCost: 0.24, operationType: 'image', operationId: 'op-credits',
      metadata: { offerPlanMediaChoice: true, payWithCredits: true, model: 'pro', imageSize: '4k' },
    });

    expect(result).toMatchObject({ allowed: true, fundedBy: 'credits', creditsCharged: 96 });
    expect(result.planAdjustment).toBeUndefined();
  });

  it('makes no offer to a caller that did not ask for one, or for a request the plan runs as asked', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 900 }]]);
    mocks.firestore.mockReturnValue(harness(documents));

    const silent = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'start', estimatedCost: 0.1, operationType: 'image', operationId: 'op-silent',
      metadata: { model: 'pro', imageSize: '4k' },
    });
    const withinPlan = await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'scale', estimatedCost: 0.1, operationType: 'image', operationId: 'op-scale',
      metadata: { offerPlanMediaChoice: true, model: 'pro', imageSize: '4k' },
    });

    expect(silent.allowed).toBe(true);
    expect(silent.planAdjustment).toBeUndefined();
    expect(withinPlan.allowed).toBe(true);
    expect(withinPlan.planAdjustment).toBeUndefined();
  });

  it('gives the credits back when a credit-funded operation is voided', async () => {
    const documents = new Map<string, Doc>([
      [monthlyPath, { totalCost: 8 }],
      [walletPath, { balanceCredits: 300 }],
      [legacyPath, { balance: 300 }],
    ]);
    mocks.firestore.mockReturnValue(harness(documents));

    await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'start', estimatedCost: 0.5, operationType: 'video', operationId: 'op-void',
    });
    expect(documents.get(walletPath)?.balanceCredits).toBe(100);

    await finalizeOperationReservation({ userId: 'user-1', operationId: 'op-void', outcome: 'VOIDED' });

    expect(documents.get(walletPath)?.balanceCredits).toBe(300);
    expect(documents.get(legacyPath)?.balance).toBe(300);
    expect(creditDocs(documents, 'REFUND')).toEqual([
      expect.objectContaining({ amountCredits: 200, referenceId: 'op-void' }),
    ]);
    expect(documents.get(hourlyPath)?.operationCount).toBe(0);
    expect(documents.get(monthlyPath)?.totalCost).toBe(8);
  });

  it('keeps the credits when a credit-funded operation settles', async () => {
    const documents = new Map<string, Doc>([
      [monthlyPath, { totalCost: 8 }],
      [walletPath, { balanceCredits: 300 }],
    ]);
    mocks.firestore.mockReturnValue(harness(documents));

    await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'start', estimatedCost: 0.5, operationType: 'video', operationId: 'op-settle',
    });
    await finalizeOperationReservation({ userId: 'user-1', operationId: 'op-settle', outcome: 'SETTLED' });

    expect(documents.get(walletPath)?.balanceCredits).toBe(100);
    expect(creditDocs(documents, 'REFUND')).toEqual([]);
  });
});

describe('reduceOperationReservation', () => {
  beforeEach(() => {
    mocks.firestore.mockReset();
  });

  it('lowers a plan-funded reservation and gives the difference back to the plan', async () => {
    const documents = new Map<string, Doc>();
    mocks.firestore.mockReturnValue(harness(documents));
    await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'start', estimatedCost: 1.2, operationType: 'video', operationId: 'op-cut',
    });
    expect(documents.get(monthlyPath)?.totalCost).toBeCloseTo(1.2);

    const cost = await reduceOperationReservation({
      userId: 'user-1', operationId: 'op-cut', expectedType: 'video', newCost: 0.4,
    });

    expect(cost).toBe(0.4);
    expect(documents.get(monthlyPath)?.totalCost).toBeCloseTo(0.4);
    expect(documents.get(dailyPath)?.totalCost).toBeCloseTo(0.4);
    expect(documents.get('costLedger/op-cut')).toMatchObject({ estimatedCost: 0.4, reservedCostBeforePlanLimit: 1.2 });
  });

  it('never lowers a credit-funded reservation', async () => {
    const documents = new Map<string, Doc>([[walletPath, { balanceCredits: 1000 }]]);
    mocks.firestore.mockReturnValue(harness(documents));
    await checkOperationBudget({
      userId: 'user-1', entitlementTier: 'free', estimatedCost: 1.2, operationType: 'video', operationId: 'op-credit',
    });

    const cost = await reduceOperationReservation({
      userId: 'user-1', operationId: 'op-credit', expectedType: 'video', newCost: 0.4,
    });

    expect(cost).toBe(1.2);
    expect(documents.get('costLedger/op-credit')?.estimatedCost).toBe(1.2);
  });

  it('refuses another user\'s reservation', async () => {
    const documents = new Map<string, Doc>([
      ['costLedger/op-other', { userId: 'user-2', type: 'video', status: 'APPROVED', estimatedCost: 1 }],
    ]);
    mocks.firestore.mockReturnValue(harness(documents));

    await expect(reduceOperationReservation({
      userId: 'user-1', operationId: 'op-other', expectedType: 'video', newCost: 0.5,
    })).rejects.toThrow('owner mismatch');
  });
});
