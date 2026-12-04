import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  computeWaterfall,
  recoupmentProgress,
  recoupmentTotals,
  ReleaseBudgetInputSchema,
  MAX_BUDGET_MICROS,
  type ReleaseBudgetInput,
} from './releaseBudget.js';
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

const DOLLAR = 1_000_000;

function budget(overrides: Partial<ReleaseBudgetInput> = {}): ReleaseBudgetInput {
  return {
    costs: [
      { category: 'mastering', label: 'Mastering', amountMicros: 400 * DOLLAR, source: 'quoted' },
      { category: 'ads_meta', amountMicros: 600 * DOLLAR, source: 'user_estimate' },
    ],
    revenue: { perStreamMicros: 4_000, source: 'artist_history', assumptionLabel: 'Your last 12 months, all stores' },
    recoupment: { recoupFrom: 'owner_share' },
    recipients: [
      { key: 'owner', label: 'You', role: 'owner', shareBasisUnits: 600_000 },
      { key: 'collab', label: 'Dana', role: 'collaborator', shareBasisUnits: 400_000 },
    ],
    ...overrides,
  };
}

describe('ReleaseBudgetInputSchema', () => {
  it.each([
    ['two owners', budget({ recipients: [
      { key: 'a', label: 'A', role: 'owner', shareBasisUnits: 500_000 },
      { key: 'b', label: 'B', role: 'owner', shareBasisUnits: 500_000 },
    ] })],
    ['shares short of 100%', budget({ recipients: [{ key: 'a', label: 'A', role: 'owner', shareBasisUnits: 999_999 }] })],
    ['duplicate keys', budget({ recipients: [
      { key: 'a', label: 'A', role: 'owner', shareBasisUnits: 500_000 },
      { key: 'a', label: 'B', role: 'collaborator', shareBasisUnits: 500_000 },
    ] })],
    ['fractional micros', budget({ costs: [{ category: 'video', amountMicros: 1.5, source: 'actual' }] })],
    ['a negative cost', budget({ costs: [{ category: 'video', amountMicros: -1, source: 'actual' }] })],
    ['no cost lines', budget({ costs: [] })],
    ['a zero per-stream rate', budget({ revenue: { perStreamMicros: 0, source: 'user_estimate', assumptionLabel: 'x' } })],
    ['a rate with no label', budget({ revenue: { perStreamMicros: 3_000, source: 'user_estimate', assumptionLabel: ' ' } })],
    ['an unknown source', budget({ costs: [{ category: 'video', amountMicros: 1, source: 'guess' as never }] })],
    ['a total above the cap', budget({ costs: [
      { category: 'video', amountMicros: MAX_BUDGET_MICROS, source: 'actual' },
      { category: 'artwork', amountMicros: 1, source: 'actual' },
    ] })],
    ['an extra field', { ...budget(), discount: 5 } as ReleaseBudgetInput],
  ])('refuses %s', (_name, input) => {
    expect(ReleaseBudgetInputSchema.safeParse(input).success).toBe(false);
    expect(() => computeWaterfall(input)).toThrow();
  });
});

describe('computeWaterfall', () => {
  it('finds break-even from the owner share only and pays collaborators in full', () => {
    const result = computeWaterfall(budget());
    expect(result.totalCostMicros).toBe(1_000 * DOLLAR);
    // ceil(1e9 * 1e6 / (4,000 * 600,000)) = ceil(416,666.67)
    expect(result.breakEvenStreams).toBe(416_667);
    expect(result.atBreakEven).toMatchObject({ streams: 416_667, netMicros: 1_666_668_000, recouped: true, remainingCostMicros: 0 });
    const [owner, collab] = result.atBreakEven!.perRecipient;
    expect(owner).toMatchObject({ shareMicros: 1_000_000_800, recoupedMicros: 1_000_000_000, paidMicros: 800 });
    expect(collab).toMatchObject({ shareMicros: 666_667_200, recoupedMicros: 0, paidMicros: 666_667_200 });

    const before = result.recoupedAtStreams(416_666);
    expect(before).toMatchObject({ recouped: false, remainingCostMicros: 1_600 });
  });

  it('labels every input source and marks estimates', () => {
    const result = computeWaterfall(budget());
    expect(result.basis).toBe('assumption_based');
    expect(result.assumptions).toEqual(['ads_meta: your estimate']);
    expect(result.costsBySource).toEqual({ actual: 0, quoted: 400 * DOLLAR, user_estimate: 600 * DOLLAR, adapter_minimum: 0 });
    expect(result.revenue).toEqual({ perStreamMicros: 4_000, source: 'artist_history', assumptionLabel: 'Your last 12 months, all stores' });
    expect(result.costs.map(line => line.source)).toEqual(['quoted', 'user_estimate']);

    const estimatedRate = computeWaterfall(budget({ revenue: { perStreamMicros: 3_000, source: 'user_estimate', assumptionLabel: 'Spotify only' } }));
    expect(estimatedRate.assumptions).toContain('Per-stream rate: your estimate (Spotify only)');

    const sourced = computeWaterfall(budget({ costs: [{ category: 'artwork', amountMicros: 250 * DOLLAR, source: 'actual' }] }));
    expect(sourced.basis).toBe('sourced');
    expect(sourced.assumptions).toEqual([]);
  });

  it('needs no streams when nothing costs anything', () => {
    const result = computeWaterfall(budget({ costs: [{ category: 'other', amountMicros: 0, source: 'actual' }] }));
    expect(result.breakEvenStreams).toBe(0);
    expect(result.atBreakEven).toMatchObject({ recouped: true, netMicros: 0 });
  });

  it('says break-even is out of reach when the owner has no share', () => {
    const result = computeWaterfall(budget({ recipients: [
      { key: 'owner', label: 'You', role: 'owner', shareBasisUnits: 0 },
      { key: 'collab', label: 'Dana', role: 'collaborator', shareBasisUnits: TOTAL_SHARE_UNITS },
    ] }));
    expect(result.breakEvenStreams).toBeNull();
    expect(result.breakEvenBlockedBy).toBe('owner_has_no_share');
    expect(result.atBreakEven).toBeNull();
  });

  it('says so when break-even is beyond the supported range', () => {
    const result = computeWaterfall(budget({
      costs: [{ category: 'other', amountMicros: MAX_BUDGET_MICROS, source: 'actual' }],
      revenue: { perStreamMicros: 1, source: 'user_estimate', assumptionLabel: 'x' },
      recipients: [
        { key: 'owner', label: 'You', role: 'owner', shareBasisUnits: 1 },
        { key: 'collab', label: 'Dana', role: 'collaborator', shareBasisUnits: TOTAL_SHARE_UNITS - 1 },
      ],
    }));
    expect(result.breakEvenStreams).toBeNull();
    expect(result.breakEvenBlockedBy).toBe('beyond_supported_range');
  });

  it('refuses stream counts it cannot represent', () => {
    const result = computeWaterfall(budget());
    expect(() => result.recoupedAtStreams(-1)).toThrow(RangeError);
    expect(() => result.recoupedAtStreams(1.5)).toThrow(RangeError);
    expect(() => result.recoupedAtStreams(Number.MAX_SAFE_INTEGER)).toThrow(RangeError);
  });

  it('holds its invariants on 1,000 seeded budgets: integers only, exact sums, payout allocator agrees at break-even', () => {
    const next = rng(20261203);
    for (let round = 0; round < 1_000; round += 1) {
      const count = 1 + Math.floor(next() * 6);
      const cuts = Array.from({ length: count - 1 }, () => Math.floor(next() * (TOTAL_SHARE_UNITS + 1))).sort((a, b) => a - b);
      const bounds = [0, ...cuts, TOTAL_SHARE_UNITS];
      const ownerIndex = Math.floor(next() * count);
      const recipients = bounds.slice(1).map((bound, index) => ({
        key: `r${index}`, label: `R${index}`, role: index === ownerIndex ? 'owner' as const : 'collaborator' as const, shareBasisUnits: bound - bounds[index]!,
      }));
      const costs = Array.from({ length: 1 + Math.floor(next() * 5) }, () => ({
        category: 'other' as const, amountMicros: Math.floor(next() * 50_000 * DOLLAR), source: 'actual' as const,
      }));
      const perStreamMicros = 1 + Math.floor(next() * 10_000);
      const result = computeWaterfall({ costs, revenue: { perStreamMicros, source: 'user_estimate', assumptionLabel: 'seeded' }, recoupment: { recoupFrom: 'owner_share' }, recipients });
      const label = `seed round ${round}`;

      expect(result.totalCostMicros, label).toBe(costs.reduce((sum, line) => sum + line.amountMicros, 0));
      if (result.breakEvenStreams === null) {
        expect(recipients[ownerIndex]!.shareBasisUnits === 0 || result.breakEvenBlockedBy === 'beyond_supported_range', label).toBe(true);
        continue;
      }
      const at = result.atBreakEven!;
      expect(at.recouped, label).toBe(true);
      const ownerUnits = BigInt(recipients[ownerIndex]!.shareBasisUnits);
      if (result.breakEvenStreams > 0) {
        // One stream fewer, the owner's exact proportional share does not cover the costs.
        const earlier = BigInt(result.breakEvenStreams - 1) * BigInt(perStreamMicros) * ownerUnits / BigInt(TOTAL_SHARE_UNITS);
        expect(earlier < BigInt(result.totalCostMicros), label).toBe(true);
      }
      for (const position of [at, result.recoupedAtStreams(Math.floor(next() * 2 * result.breakEvenStreams))]) {
        expect(position.perRecipient.reduce((sum, leg) => sum + leg.shareMicros, 0), label).toBe(position.netMicros);
        for (const leg of position.perRecipient) {
          for (const value of [leg.shareMicros, leg.paidMicros, leg.recoupedMicros]) expect(Number.isSafeInteger(value) && value >= 0, label).toBe(true);
          expect(leg.paidMicros + leg.recoupedMicros, label).toBe(leg.shareMicros);
          if (leg.role === 'collaborator') expect(leg.recoupedMicros, label).toBe(0);
        }
        expect(position.recoupedMicros + position.remainingCostMicros, label).toBe(result.totalCostMicros);
      }
    }
  });

  it('uses no floating-point money: no float parsing, rounding or fixed-decimal formatting in the module', () => {
    const source = readFileSync(new URL('./releaseBudget.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/Math\.(round|floor|ceil|trunc|pow)|parseFloat|toFixed|toPrecision|Number\.parseFloat/);
  });
});

// The label-deal screen's float math, as it was before it moved onto this module.
function legacyDeal(advanceAmount: number, recoupedAmount: number) {
  const pct = advanceAmount > 0 ? recoupedAmount / advanceAmount : 0;
  return {
    status: pct >= 1 ? 'recouped' : pct >= 0.5 ? 'on-track' : 'at-risk',
    pct: advanceAmount > 0 ? Math.min(recoupedAmount / advanceAmount, 1) : 0,
    remaining: Math.max(advanceAmount - recoupedAmount, 0),
  };
}
function legacyTotals(deals: { advanceAmount: number; recoupedAmount: number }[]) {
  const totalAdvance = deals.reduce((s, d) => s + d.advanceAmount, 0);
  const totalRecouped = deals.reduce((s, d) => s + d.recoupedAmount, 0);
  return { totalAdvance, totalRecouped, totalRemaining: Math.max(totalAdvance - totalRecouped, 0), overallPct: totalAdvance > 0 ? totalRecouped / totalAdvance : 0 };
}
const micros = (dollars: number) => Math.round(dollars * 100) * 10_000;

describe('recoupment progress parity with the label-deal screen', () => {
  const fixtures: [number, number][] = [[100_000, 75_000], [50_000, 50_000], [20_000, 5_000], [0, 0], [0, 100], [10_000, 12_500], [3, 1.5], [999.99, 333.33]];

  it.each(fixtures)('advance %d, recouped %d: same status, progress and remaining', (advance, recouped) => {
    const legacy = legacyDeal(advance, recouped);
    const next = recoupmentProgress(micros(advance), micros(recouped));
    expect(next.status).toBe(legacy.status);
    expect(Math.abs(next.progressBasisUnits - legacy.pct * TOTAL_SHARE_UNITS)).toBeLessThanOrEqual(0.5 + 1e-6);
    expect(next.remainingMicros).toBe(micros(legacy.remaining));
  });

  it('matches on 2,000 seeded cent amounts', () => {
    const next = rng(312);
    for (let round = 0; round < 2_000; round += 1) {
      const advance = Math.floor(next() * 50_000_000) / 100;
      const recouped = Math.floor(next() * 60_000_000) / 100;
      const legacy = legacyDeal(advance, recouped);
      const result = recoupmentProgress(micros(advance), micros(recouped));
      expect(result.status, `round ${round}`).toBe(legacy.status);
      expect(Math.abs(result.progressBasisUnits - legacy.pct * TOTAL_SHARE_UNITS), `round ${round}`).toBeLessThanOrEqual(0.5 + 1e-6);
      expect(result.remainingMicros, `round ${round}`).toBe(micros(legacy.remaining));
    }
  });

  it('matches the totals, and no longer shows a negative percentage remaining when over-recouped', () => {
    const deals = [{ advanceAmount: 100_000, recoupedAmount: 75_000 }, { advanceAmount: 20_000, recoupedAmount: 5_000 }];
    const legacy = legacyTotals(deals);
    const next = recoupmentTotals(deals.map(d => ({ advanceMicros: micros(d.advanceAmount), recoupedMicros: micros(d.recoupedAmount) })));
    expect(next.totalAdvanceMicros).toBe(micros(legacy.totalAdvance));
    expect(next.totalRecoupedMicros).toBe(micros(legacy.totalRecouped));
    expect(next.remainingMicros).toBe(micros(legacy.totalRemaining));
    expect(next.progressBasisUnits).toBe(Math.round(legacy.overallPct * TOTAL_SHARE_UNITS));
    expect(next.remainingBasisUnits).toBe(TOTAL_SHARE_UNITS - next.progressBasisUnits);

    const over = recoupmentTotals([{ advanceMicros: micros(100), recoupedMicros: micros(150) }]);
    expect(legacyTotals([{ advanceAmount: 100, recoupedAmount: 150 }]).overallPct).toBe(1.5); // showed "-50% remaining"
    expect(over).toMatchObject({ progressBasisUnits: TOTAL_SHARE_UNITS, remainingBasisUnits: 0, remainingMicros: 0 });
  });

  it('refuses amounts that are not whole micros', () => {
    expect(() => recoupmentProgress(1.5, 0)).toThrow(RangeError);
    expect(() => recoupmentProgress(100, -1)).toThrow(RangeError);
    expect(() => recoupmentTotals([{ advanceMicros: Number.MAX_SAFE_INTEGER, recoupedMicros: 0 }, { advanceMicros: 1, recoupedMicros: 0 }])).toThrow(RangeError);
  });
});
