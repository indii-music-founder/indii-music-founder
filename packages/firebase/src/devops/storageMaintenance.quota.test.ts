import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({
  firestore: Object.assign(() => ({}), { FieldValue: { serverTimestamp: () => 'MOCK_TIMESTAMP' } }),
  storage: () => ({}),
}));
vi.mock('firebase-functions/v2/scheduler', () => ({ onSchedule: (_opts: unknown, handler: unknown) => handler }));

import { storageQuotaFields } from './storageMaintenance';

const GB = 1024 * 1024 * 1024;
const NOW = new Date('2027-02-01T02:00:00.000Z');

describe('storage limit per plan', () => {
  it.each([
    ['free', 1],
    ['start', 10],
    ['build', 50],
    ['scale', 200],
    ['founder', 200],
  ])('gives the %s plan %i GB', (tier, gb) => {
    const fields = storageQuotaFields(0, { tier: tier as never }, NOW);
    expect(fields.limitGB).toBe(gb);
    expect(fields.limitBytes).toBe(gb * GB);
    expect(fields.overLimit).toBe(false);
    expect(fields.overLimitUntil).toBeNull();
  });

  it('treats an account with no readable plan as Free', () => {
    expect(storageQuotaFields(0, undefined, NOW).limitGB).toBe(1);
  });

  it('keeps 200 GB for a Founding Owner after their included AI year ends', () => {
    const fields = storageQuotaFields(0, {
      tier: 'founder' as never,
      providerCapacityBoundary: { firstYearIncludedUntil: '2027-01-01T00:00:00.000Z' } as never,
    }, NOW);
    expect(fields.tier).toBe('founder_own_key');
    expect(fields.limitGB).toBe(200);
  });

  it('blocks new uploads for about a day once an account reaches its limit', () => {
    const fields = storageQuotaFields(10 * GB, { tier: 'start' as never }, NOW);
    expect(fields.overLimit).toBe(true);
    expect(fields.overLimitUntil?.getTime()).toBe(NOW.getTime() + 26 * 60 * 60 * 1000);
  });
});
