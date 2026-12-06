/**
 * A payout batch's funding Checkout (BOS plan §4.2, gap 5) is routed to
 * recordPayoutBatchFunding and emits no sale conversion: the artist paying
 * their collaborators is not a sale. A failure to record fails the delivery
 * so Stripe retries.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  const mockConstructEvent = vi.fn();
  const mockRetrieveSession = vi.fn();
  const mockConfirmOrder = vi.fn();
  const mockRecordFunding = vi.fn();
  const mockEnqueueConversion = vi.fn();
  return { mockConstructEvent, mockRetrieveSession, mockConfirmOrder, mockRecordFunding, mockEnqueueConversion };
});

vi.mock('firebase-admin/firestore', () => ({
  getFirestore: () => fakeDbInstance,
  FieldValue: {
    serverTimestamp: () => 'MOCK_TIMESTAMP',
    increment: (n: number) => ({ __increment: n }),
    delete: () => 'MOCK_DELETE',
  },
}));

vi.mock('firebase-functions/v2/https', () => ({
  onRequest: (_opts: unknown, handler: unknown) => handler,
}));

vi.mock('firebase-functions', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

vi.mock('./config', () => ({
  stripe: {
    webhooks: { constructEvent: mocks.mockConstructEvent },
    checkout: {
      sessions: {
        list: vi.fn(async () => ({ data: [] })),
        retrieve: mocks.mockRetrieveSession,
      },
    },
  },
  mapStripeStatus: vi.fn((s: string) => s),
  mapStripeTierToSubscriptionTier: vi.fn(() => 'free'),
}));

vi.mock('../config/secrets', () => ({
  arcjetKey: {},
  stripeSecretKey: {},
  stripeWebhookSecret: {},
  getStripeWebhookSecret: () => 'whsec_test_secret',
  printfulApiKey: {},
}));

vi.mock('@indii/shared', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@indii/shared')>();
  return {
    ...actual,
    buildConversionEventId: (parts: { platform: string; eventType: string; sourceId: string }) =>
      `${parts.platform}:${parts.eventType}:${parts.sourceId}`,
  };
});

vi.mock('../marketing/conversionEventOutbox', () => ({
  enqueueConversionEvent: mocks.mockEnqueueConversion,
}));

vi.mock('../functions/finance/payouts/payoutFunding', () => ({
  PAYOUT_FUNDING_CHECKOUT_TYPE: 'payout_batch_funding',
  recordPayoutBatchFunding: mocks.mockRecordFunding,
}));

vi.mock('../pod/printfulApi', () => ({
  confirmPrintfulOrder: mocks.mockConfirmOrder,
}));

const writes: Array<{ op: string; path: string; data?: Record<string, unknown> }> = [];
const store = new Map<string, Record<string, unknown>>();

type FakeRef = {
  path: string;
  get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  set: (data: Record<string, unknown>, opts?: { merge?: boolean }) => Promise<void>;
  update: (data: Record<string, unknown>) => Promise<void>;
};

function fakeRef(path: string): FakeRef {
  const ref = {
    path,
    get: async () => {
      const data = store.get(path);
      return { exists: data != null, data: () => data };
    },
    set: async (data: Record<string, unknown>) => { writes.push({ op: 'ref-set', path, data }); },
    update: async (data: Record<string, unknown>) => { writes.push({ op: 'ref-update', path, data }); },
  };
  return Object.assign(ref as never, {
    collection: (sub: string) => fakeRef(`${path}/${sub}`),
    doc: (id: string) => fakeRef(`${path}/${id}`),
  }) as FakeRef;
}

let fakeDbInstance: {
  collection: (name: string) => FakeRef;
  batch: () => { set: () => void; commit: () => Promise<void> };
  runTransaction: (cb: (tx: unknown) => Promise<unknown>) => Promise<unknown>;
};

function setupFirestore(seed: Record<string, Record<string, unknown>> = {}) {
  writes.length = 0;
  store.clear();
  for (const [path, data] of Object.entries(seed)) store.set(path, data);
  fakeDbInstance = {
    collection: (name: string) => fakeRef(name),
    batch: () => ({ set: () => {}, commit: async () => {} }),
    runTransaction: async (cb: (tx: unknown) => Promise<unknown>) =>
      cb({ get: async () => ({ exists: false }), set: () => {}, update: () => {} }),
  };
}

function makeRes() {
  const res = { status: vi.fn(), json: vi.fn() };
  res.status.mockReturnValue(res);
  res.json.mockReturnValue(res);
  return res;
}

async function deliverCompletedSession(session: Record<string, unknown>) {
  const event = { id: 'evt_funding_1', type: 'checkout.session.completed', data: { object: session } };
  mocks.mockConstructEvent.mockReturnValue(event);
  const { stripeWebhook } = await import('./webhookHandler');
  const req = { headers: { 'stripe-signature': 'valid_sig' }, rawBody: Buffer.from('{}') };
  const res = makeRes();
  await (stripeWebhook as unknown as (req: unknown, res: unknown) => Promise<void>)(req, res);
  return res;
}

const fundingSession = {
  id: 'cs_funding_1',
  payment_status: 'paid',
  amount_total: 4151,
  currency: 'usd',
  payment_intent: 'pi_funding_1',
  metadata: { type: 'payout_batch_funding', payoutBatchId: 'pb_' + 'a'.repeat(40), ownerUid: 'u-owner', payoutPeriod: '2026-03', userId: 'u-owner' },
};

describe('payout batch funding webhook route', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupFirestore();
    mocks.mockRecordFunding.mockResolvedValue('funded');
  });

  it('records the funding by session id and emits no sale conversion', async () => {
    const res = await deliverCompletedSession(fundingSession);

    expect(mocks.mockRecordFunding).toHaveBeenCalledWith('cs_funding_1');
    expect(mocks.mockEnqueueConversion).not.toHaveBeenCalled();
    expect(mocks.mockConfirmOrder).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalledWith(500);
  });

  it('fails the delivery when recording fails, so Stripe retries', async () => {
    mocks.mockRecordFunding.mockRejectedValue(new Error('Firestore unavailable'));

    const res = await deliverCompletedSession(fundingSession);

    expect(res.status).toHaveBeenCalledWith(500);
  });

  it('does not route an unknown metadata type through an object prototype key', async () => {
    const res = await deliverCompletedSession({ ...fundingSession, id: 'cs_proto', metadata: { type: 'constructor' } });

    expect(mocks.mockRecordFunding).not.toHaveBeenCalled();
    expect(res.status).not.toHaveBeenCalledWith(500);
  });
});
