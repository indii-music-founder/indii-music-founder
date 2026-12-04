import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { computeWaterfall, type ReleaseBudgetInput } from './releaseBudget.js';
import { comparePlanToActuals, ReleaseBudgetActualsSchema, type OwnedReleaseBudgetActuals } from './releaseBudgetActuals.js';

const DOLLAR = 1_000_000;

const plan = (overrides: Partial<ReleaseBudgetInput> = {}): ReleaseBudgetInput => ({
  costs: [
    { category: 'mastering', amountMicros: 400 * DOLLAR, source: 'quoted' },
    { category: 'ads_meta', amountMicros: 300 * DOLLAR, source: 'user_estimate' },
    { category: 'ads_meta', amountMicros: 100 * DOLLAR, source: 'user_estimate' },
    { category: 'ads_tiktok', amountMicros: 200 * DOLLAR, source: 'user_estimate' },
  ],
  revenue: { perStreamMicros: 4_000, source: 'user_estimate', assumptionLabel: 'guess' },
  recoupment: { recoupFrom: 'owner_share' },
  recipients: [
    { key: 'owner-1', label: 'You', role: 'owner', shareBasisUnits: 600_000 },
    { key: 'dana', label: 'Dana', role: 'collaborator', shareBasisUnits: 400_000 },
  ],
  ...overrides,
});

const actuals = (overrides: Partial<OwnedReleaseBudgetActuals> = {}): OwnedReleaseBudgetActuals => ({
  access: 'owner',
  releaseId: 'rel_1',
  asOf: '2026-12-04T12:00:00.000Z',
  adSpend: {
    byCategory: [
      { category: 'ads_meta', committedMicros: 450 * DOLLAR, campaigns: 2 },
      { category: 'ads_google', committedMicros: 50 * DOLLAR, campaigns: 1 },
    ],
    unattributedMicros: 25 * DOLLAR,
    totalMicros: 525 * DOLLAR,
    campaigns: 4,
    truncated: false,
  },
  earnings: { isrcs: ['USABC2600001'], streams: 100_000, netMicros: 401 * DOLLAR, records: 3, unreviewedRecords: 1, truncated: false },
  ...overrides,
});

describe('comparePlanToActuals', () => {
  it('sets committed ad spend beside the plan, platform by platform', () => {
    const result = comparePlanToActuals(plan(), actuals());
    expect(result.ads).toEqual([
      { category: 'ads_meta', plannedMicros: 400 * DOLLAR, committedMicros: 450 * DOLLAR, differenceMicros: 50 * DOLLAR },
      { category: 'ads_tiktok', plannedMicros: 200 * DOLLAR, committedMicros: 0, differenceMicros: -200 * DOLLAR },
      { category: 'ads_google', plannedMicros: 0, committedMicros: 50 * DOLLAR, differenceMicros: 50 * DOLLAR },
    ]);
    expect(result.plannedAdMicros).toBe(600 * DOLLAR);
    expect(result.committedAdMicros).toBe(525 * DOLLAR);
    expect(result.unattributedAdMicros).toBe(25 * DOLLAR);
  });

  it('measures recoupment from the owner’s share of actual net, split like a payout', () => {
    const result = comparePlanToActuals(plan(), actuals());
    // $401 net × 60% = $240.60 to the owner, against $1,000 of planned cost.
    expect(result.recoupment.ownerNetMicros).toBe(240_600_000);
    expect(result.recoupment.costMicros).toBe(1_000 * DOLLAR);
    expect(result.recoupment.progress).toMatchObject({ status: 'at-risk', progressBasisUnits: 240_600, remainingMicros: 759_400_000 });
  });

  it('compares actual streams with the plan’s break-even, capped at 100%', () => {
    const breakEven = computeWaterfall(plan()).breakEvenStreams!;
    expect(breakEven).toBe(416_667);
    const part = comparePlanToActuals(plan(), actuals());
    expect(part.streams).toEqual({ actual: 100_000, breakEven, progressBasisUnits: 240_000 });
    const past = comparePlanToActuals(plan(), actuals({ earnings: { ...actuals().earnings, streams: 900_000, netMicros: 5_000 * DOLLAR } }));
    expect(past.streams.progressBasisUnits).toBe(1_000_000);
    expect(past.recoupment.progress).toMatchObject({ status: 'recouped', progressBasisUnits: 1_000_000, remainingMicros: 0 });
  });

  it('counts nothing toward recoupment when net is zero or negative', () => {
    const negative = comparePlanToActuals(plan(), actuals({ earnings: { ...actuals().earnings, netMicros: -3 * DOLLAR } }));
    expect(negative.recoupment.ownerNetMicros).toBe(0);
    expect(negative.recoupment.progress.remainingMicros).toBe(1_000 * DOLLAR);
  });

  it('has no stream progress when the plan has no break-even', () => {
    const noShare = plan({ recipients: [
      { key: 'owner-1', label: 'You', role: 'owner', shareBasisUnits: 0 },
      { key: 'dana', label: 'Dana', role: 'collaborator', shareBasisUnits: 1_000_000 },
    ] });
    const result = comparePlanToActuals(noShare, actuals());
    expect(result.streams).toEqual({ actual: 100_000, breakEven: null, progressBasisUnits: null });
    expect(result.recoupment.ownerNetMicros).toBe(0);
  });

  it('refuses actuals that are not the caller’s or not whole micros', () => {
    expect(() => comparePlanToActuals(plan(), { access: 'not_found', releaseId: 'rel_1', asOf: '2026-12-04T12:00:00.000Z' } as never)).toThrow();
    expect(() => comparePlanToActuals(plan(), actuals({ earnings: { ...actuals().earnings, netMicros: 1.5 } }))).toThrow();
    expect(ReleaseBudgetActualsSchema.safeParse({ ...actuals(), earnings: { ...actuals().earnings, isrcs: ['not-an-isrc'] } }).success).toBe(false);
  });

  it('keeps money integer-only in the source', () => {
    const source = readFileSync(new URL('./releaseBudgetActuals.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/Math\.(round|floor|ceil|trunc)|parseFloat|toFixed/);
  });
});
