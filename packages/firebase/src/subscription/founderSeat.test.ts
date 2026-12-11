import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { cleanFounderName, founderSeatsFull, founderVerificationHash, getFounderSeatLimit, nextFounderSeat } from './founderSeat';

describe('founder seat rules', () => {
  it('stops seat sales at 25 unless the owner sets another number', () => {
    expect(getFounderSeatLimit({})).toBe(25);
    expect(getFounderSeatLimit({ FOUNDER_SEAT_LIMIT: '' })).toBe(25);
    expect(getFounderSeatLimit({ FOUNDER_SEAT_LIMIT: '40' })).toBe(40);
    expect(getFounderSeatLimit({ FOUNDER_SEAT_LIMIT: 'lots' })).toBe(25);
    expect(getFounderSeatLimit({ FOUNDER_SEAT_LIMIT: '1' })).toBe(25);
  });

  it('numbers seats one above the highest taken, keeping seat 1 for the owner', () => {
    expect(nextFounderSeat([])).toBe(2);
    expect(nextFounderSeat([{ seat: 1 }, { seat: 2 }])).toBe(3);
    // An old record at seat 11 never collides with a new one.
    expect(nextFounderSeat([{ seat: 11 }])).toBe(12);
    expect(nextFounderSeat([{ seat: 'x' }, undefined, {}])).toBe(2);
  });

  it('is full only when a limit is set and reached', () => {
    const records = [{ seat: 1 }, { seat: 2 }, { seat: 3 }];
    expect(founderSeatsFull(records, null)).toBe(false);
    expect(founderSeatsFull(records, 4)).toBe(false);
    expect(founderSeatsFull(records, 3)).toBe(true);
  });

  it('accepts only clean public names', () => {
    expect(cleanFounderName('  Nova Vale ')).toBe('Nova Vale');
    expect(cleanFounderName('<script>')).toBeNull();
    expect(cleanFounderName('a'.repeat(65))).toBeNull();
    expect(cleanFounderName(42)).toBeNull();
  });

  it('hashes "{name}|{version}|{joinedAt}" so anyone can recompute the receipt', () => {
    const expected = createHash('sha256').update('Nova|1.0.0|2026-12-08T00:00:00.000Z').digest('hex');
    expect(founderVerificationHash('Nova', '2026-12-08T00:00:00.000Z')).toBe(expected);
  });
});
