import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-functions/logger', () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }));

import { readCheckoutAttribution, sanitizeAttribution } from './checkoutAttribution';

function dbWithUser(data: Record<string, unknown> | undefined, fail = false) {
  return {
    collection: () => ({
      doc: () => ({
        get: async () => {
          if (fail) throw new Error('read failed');
          return { exists: data !== undefined, data: () => data };
        },
      }),
    }),
  } as never;
}

describe('checkout attribution', () => {
  it('keeps only utm tags with short plain values', () => {
    expect(sanitizeAttribution({
      utm_source: ' andrew-southworth ',
      utm_medium: 'youtube',
      utm_campaign: 'wave1',
      entry: 'now-what',
      userId: 'someone-else',
      type: 'founder_seat',
      utm_content: '<script>',
      utm_term: 42,
    })).toEqual({ utm_source: 'andrew-southworth', utm_medium: 'youtube', utm_campaign: 'wave1' });
  });

  it('caps each value at 100 characters', () => {
    expect(sanitizeAttribution({ utm_source: 'a'.repeat(300) }).utm_source).toHaveLength(100);
  });

  it('returns nothing for missing or malformed input', () => {
    expect(sanitizeAttribution(undefined)).toEqual({});
    expect(sanitizeAttribution('utm_source=x')).toEqual({});
  });

  it('reads the tags saved on the buyer account', async () => {
    await expect(readCheckoutAttribution(dbWithUser({ campaign: { utm_source: 'meta', utm_campaign: 'calc' } }), 'u1'))
      .resolves.toEqual({ utm_source: 'meta', utm_campaign: 'calc' });
    await expect(readCheckoutAttribution(dbWithUser(undefined), 'u1')).resolves.toEqual({});
  });

  it('never blocks a sale when the read fails', async () => {
    await expect(readCheckoutAttribution(dbWithUser({}, true), 'u1')).resolves.toEqual({});
  });
});
