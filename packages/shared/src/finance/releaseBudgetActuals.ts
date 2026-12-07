import { z } from 'zod';
import { allocateMicrosByBasisUnits } from './allocateMicros.js';
import {
  BudgetPlanReleaseIdSchema,
  MAX_BUDGET_MICROS,
  ReleaseBudgetInputSchema,
  computeWaterfall,
  recoupmentProgress,
  type BudgetCostCategory,
  type ReleaseBudgetInput,
  type RecoupmentProgress,
} from './releaseBudget.js';
import { TOTAL_SHARE_UNITS } from './shareUnits.js';

/**
 * Plan vs actual after release (BOS plan §5.2). Actuals are read on the
 * server from the artist's own records: ad budget committed through indii
 * campaigns (`ad_spend.committed` events, split by platform from the ledger
 * reservation's receipts) and the artist's earnings for the release's ISRCs.
 * They overlay the saved plan; nothing here projects or forecasts.
 */

export const AD_COST_CATEGORIES = ['ads_meta', 'ads_tiktok', 'ads_google'] as const satisfies readonly BudgetCostCategory[];
export type AdCostCategory = typeof AD_COST_CATEGORIES[number];

/** indii ad platforms (`SupportedAdPlatform`) to budget cost categories. */
export const AD_PLATFORM_CATEGORY: Readonly<Record<string, AdCostCategory>> = {
  META: 'ads_meta',
  TIKTOK: 'ads_tiktok',
  GOOGLE_ADS: 'ads_google',
};

/** Enough for any one release's statements; more is reported as truncated. */
export const MAX_ACTUALS_ISRCS = 100;

const Count = z.number().int().nonnegative();
const Micros = z.number().int().nonnegative().max(MAX_BUDGET_MICROS);

export const ReleaseBudgetActualsSchema = z.discriminatedUnion('access', [
  z.object({
    access: z.literal('not_found'),
    releaseId: BudgetPlanReleaseIdSchema,
    asOf: z.string().datetime(),
  }).strict(),
  z.object({
    access: z.literal('owner'),
    releaseId: BudgetPlanReleaseIdSchema,
    asOf: z.string().datetime(),
    adSpend: z.object({
      byCategory: z.array(z.object({ category: z.enum(AD_COST_CATEGORIES), committedMicros: Micros, campaigns: Count }).strict()).max(AD_COST_CATEGORIES.length),
      /** Committed on several platforms with no per-platform split on record. */
      unattributedMicros: Micros,
      totalMicros: Micros,
      campaigns: Count,
      truncated: z.boolean(),
    }).strict(),
    earnings: z.object({
      /** The release's ISRCs the earnings were matched on. */
      isrcs: z.array(z.string().regex(/^[A-Z]{2}[A-Z0-9]{3}\d{7}$/)).max(MAX_ACTUALS_ISRCS),
      streams: Count,
      /** Net after distributor fees; negative when statements carry more refunds than revenue. */
      netMicros: z.number().int().min(-MAX_BUDGET_MICROS).max(MAX_BUDGET_MICROS),
      records: Count,
      unreviewedRecords: Count,
      truncated: z.boolean(),
    }).strict(),
  }).strict(),
]);
export type ReleaseBudgetActuals = z.infer<typeof ReleaseBudgetActualsSchema>;
export type OwnedReleaseBudgetActuals = Extract<ReleaseBudgetActuals, { access: 'owner' }>;

export interface AdPlanVsActual {
  category: AdCostCategory;
  plannedMicros: number;
  committedMicros: number;
  /** committed minus planned: positive is over plan. */
  differenceMicros: number;
}

export interface PlanVsActual {
  ads: AdPlanVsActual[];
  plannedAdMicros: number;
  committedAdMicros: number;
  unattributedAdMicros: number;
  streams: {
    actual: number;
    breakEven: number | null;
    /** Actual streams as a share of break-even, capped at 100%; null with no break-even. */
    progressBasisUnits: number | null;
  };
  recoupment: {
    /** The owner's share of actual net earnings, split as the payout path splits it; zero when net is not positive. */
    ownerNetMicros: number;
    /** The plan's total cost. */
    costMicros: number;
    progress: RecoupmentProgress;
  };
}

/** The saved plan beside the release's actuals. Throws a ZodError for an invalid plan or actuals. */
export function comparePlanToActuals(rawPlan: ReleaseBudgetInput, rawActuals: OwnedReleaseBudgetActuals): PlanVsActual {
  const plan = ReleaseBudgetInputSchema.parse(rawPlan);
  const actuals = ReleaseBudgetActualsSchema.parse(rawActuals);
  if (actuals.access !== 'owner') throw new RangeError('Actuals are only compared for a release the caller owns.');
  const result = computeWaterfall(plan);

  const planned = new Map<AdCostCategory, bigint>();
  for (const line of plan.costs) {
    if ((AD_COST_CATEGORIES as readonly string[]).includes(line.category)) {
      const category = line.category as AdCostCategory;
      planned.set(category, (planned.get(category) ?? 0n) + BigInt(line.amountMicros));
    }
  }
  const committed = new Map(actuals.adSpend.byCategory.map(row => [row.category, row.committedMicros]));
  const ads = AD_COST_CATEGORIES
    .filter(category => planned.has(category) || committed.has(category))
    .map(category => {
      const plannedMicros = Number(planned.get(category) ?? 0n);
      const committedMicros = committed.get(category) ?? 0;
      return { category, plannedMicros, committedMicros, differenceMicros: committedMicros - plannedMicros };
    });
  const plannedAdMicros = ads.reduce((sum, row) => sum + row.plannedMicros, 0);

  const breakEven = result.breakEvenStreams;
  const streamsProgress = breakEven === null ? null
    : breakEven === 0 ? TOTAL_SHARE_UNITS
    : recoupmentProgress(breakEven, actuals.earnings.streams).progressBasisUnits;

  const owner = plan.recipients.find(recipient => recipient.role === 'owner')!;
  const net = actuals.earnings.netMicros;
  const ownerNetMicros = net <= 0 ? 0 : allocateMicrosByBasisUnits(
    net,
    plan.recipients.map(recipient => ({ key: recipient.key, shareBasisUnits: recipient.shareBasisUnits })),
  ).find(leg => leg.key === owner.key)!.amountMicros;

  return {
    ads,
    plannedAdMicros,
    committedAdMicros: actuals.adSpend.totalMicros,
    unattributedAdMicros: actuals.adSpend.unattributedMicros,
    streams: { actual: actuals.earnings.streams, breakEven, progressBasisUnits: streamsProgress },
    recoupment: {
      ownerNetMicros,
      costMicros: result.totalCostMicros,
      progress: recoupmentProgress(result.totalCostMicros, Math.min(ownerNetMicros, result.totalCostMicros)),
    },
  };
}
