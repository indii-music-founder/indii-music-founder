import { describe, expect, it } from 'vitest';
import { allocateMicrosByBasisUnits } from './allocateMicros.js';
import { TOTAL_SHARE_UNITS } from './shareUnits.js';

/** Small deterministic PRNG (mulberry32) so a failing case can be replayed from its seed. */
function rng(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomShares(next: () => number) {
  const count = 1 + Math.floor(next() * 12);
  const cuts = Array.from({ length: count - 1 }, () => Math.floor(next() * (TOTAL_SHARE_UNITS + 1))).sort((a, b) => a - b);
  const bounds = [0, ...cuts, TOTAL_SHARE_UNITS];
  return bounds.slice(1).map((bound, index) => ({ key: `k${index}`, shareBasisUnits: bound - bounds[index]! }));
}

describe('allocateMicrosByBasisUnits', () => {
  it('splits exactly: legs sum to the total, none negative, each within one micro of its exact share (2,000 seeded cases)', () => {
    for (let seed = 1; seed <= 2000; seed += 1) {
      const next = rng(seed);
      const shares = randomShares(next);
      const totalMicros = next() < 0.2 ? Math.floor(next() * 50) : Math.floor(next() * Number.MAX_SAFE_INTEGER);
      const legs = allocateMicrosByBasisUnits(totalMicros, shares);

      const sum = legs.reduce((total, leg) => total + BigInt(leg.amountMicros), 0n);
      expect(sum, `seed ${seed}`).toBe(BigInt(totalMicros));
      legs.forEach((leg, index) => {
        expect(leg.key).toBe(shares[index]!.key);
        expect(leg.amountMicros, `seed ${seed}`).toBeGreaterThanOrEqual(0);
        const floor = (BigInt(totalMicros) * BigInt(shares[index]!.shareBasisUnits)) / BigInt(TOTAL_SHARE_UNITS);
        const extra = BigInt(leg.amountMicros) - floor;
        expect(extra === 0n || extra === 1n, `seed ${seed} leg ${index}`).toBe(true);
        if (shares[index]!.shareBasisUnits === 0) expect(leg.amountMicros, `seed ${seed}`).toBe(0);
      });
    }
  });

  it('gives leftover micros to the largest remainders, ties by key', () => {
    const thirds = [
      { key: 'c', shareBasisUnits: 333_334 },
      { key: 'a', shareBasisUnits: 333_333 },
      { key: 'b', shareBasisUnits: 333_333 },
    ];
    expect(allocateMicrosByBasisUnits(100, thirds)).toEqual([
      { key: 'c', amountMicros: 34 },
      { key: 'a', amountMicros: 33 },
      { key: 'b', amountMicros: 33 },
    ]);
    const halves = [{ key: 'z', shareBasisUnits: 500_000 }, { key: 'y', shareBasisUnits: 500_000 }];
    expect(allocateMicrosByBasisUnits(1, halves)).toEqual([
      { key: 'z', amountMicros: 0 },
      { key: 'y', amountMicros: 1 },
    ]);
  });

  it('is independent of line order', () => {
    const shares = [
      { key: 'a', shareBasisUnits: 142_857 },
      { key: 'b', shareBasisUnits: 285_714 },
      { key: 'c', shareBasisUnits: 571_429 },
    ];
    const forward = allocateMicrosByBasisUnits(1_000_003, shares);
    const reversed = allocateMicrosByBasisUnits(1_000_003, [...shares].reverse());
    const byKey = (legs: { key: string; amountMicros: number }[]) => Object.fromEntries(legs.map(leg => [leg.key, leg.amountMicros]));
    expect(byKey(reversed)).toEqual(byKey(forward));
  });

  it('rejects lines that do not total 100%, bad units, duplicate keys, and bad totals', () => {
    const half = { key: 'a', shareBasisUnits: 500_000 };
    expect(() => allocateMicrosByBasisUnits(10, [half])).toThrow(/exactly 1000000/);
    expect(() => allocateMicrosByBasisUnits(10, [])).toThrow(/At least one/);
    expect(() => allocateMicrosByBasisUnits(10, [half, { key: 'a', shareBasisUnits: 500_000 }])).toThrow(/Duplicate/);
    expect(() => allocateMicrosByBasisUnits(10, [{ key: 'a', shareBasisUnits: 1_000_001 }, { key: 'b', shareBasisUnits: -1 }])).toThrow(/non-negative integer/);
    expect(() => allocateMicrosByBasisUnits(10, [{ key: 'a', shareBasisUnits: 999_999.5 }, { key: 'b', shareBasisUnits: 0.5 }])).toThrow(/non-negative integer/);
    expect(() => allocateMicrosByBasisUnits(-1, [{ key: 'a', shareBasisUnits: 1_000_000 }])).toThrow(/non-negative safe integer/);
    expect(() => allocateMicrosByBasisUnits(1.5, [{ key: 'a', shareBasisUnits: 1_000_000 }])).toThrow(/non-negative safe integer/);
  });
});
