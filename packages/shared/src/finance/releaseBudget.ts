import { z } from 'zod';
import { allocateMicrosByBasisUnits } from './allocateMicros.js';
import { TOTAL_SHARE_UNITS } from './shareUnits.js';

/**
 * Pre-release budget and break-even (BOS plan §5, P3). Pure and integer-only:
 * money is integer micros (1,000,000 = $1.00), shares are basis units
 * (1,000,000 = 100%), and every division runs in BigInt. Nothing here invents
 * an input. Each cost line and the per-stream rate carry where they came from,
 * and any figure the artist typed as an estimate marks the whole result as
 * assumption based.
 *
 * Recoupment follows the payout path (P1): costs come out of the owner's
 * share only, and collaborators are paid their full signed share from the
 * first stream. Shares are split with the same largest-remainder allocator
 * the payout path uses.
 */

export const BUDGET_COST_CATEGORIES = [
  'ads_meta', 'ads_tiktok', 'ads_google', 'artwork', 'video', 'distribution', 'mastering', 'other',
] as const;
export type BudgetCostCategory = typeof BUDGET_COST_CATEGORIES[number];

/** actual: already paid or committed; quoted: a supplier's quote; user_estimate: the artist's guess; adapter_minimum: the ad platform's smallest allowed budget. */
export const BUDGET_COST_SOURCES = ['actual', 'quoted', 'user_estimate', 'adapter_minimum'] as const;
export type BudgetCostSource = typeof BUDGET_COST_SOURCES[number];

/** artist_history: derived from the artist's own earnings; user_estimate: typed by the artist. There is no default rate. */
export const PER_STREAM_RATE_SOURCES = ['artist_history', 'user_estimate'] as const;
export type PerStreamRateSource = typeof PER_STREAM_RATE_SOURCES[number];

const MICROS_PER_DOLLAR = 1_000_000;
/** $1 billion. Far above any release budget, and keeps every sum a safe integer. */
export const MAX_BUDGET_MICROS = 1_000_000_000 * MICROS_PER_DOLLAR;
/** $1.00 per stream, far above any real streaming rate. */
export const MAX_PER_STREAM_MICROS = MICROS_PER_DOLLAR;
/** The smallest budget indii's ad adapters accept for one campaign on any platform (`execution/ad-adapters`). */
export const MIN_PLATFORM_CAMPAIGN_BUDGET_CENTS = 100;
export const MAX_BUDGET_COST_LINES = 50;
export const MAX_BUDGET_RECIPIENTS = 50;

const MicrosSchema = z.number().int().nonnegative().max(MAX_BUDGET_MICROS);

export const BudgetCostLineSchema = z.object({
  category: z.enum(BUDGET_COST_CATEGORIES),
  label: z.string().trim().max(80).optional(),
  amountMicros: MicrosSchema,
  source: z.enum(BUDGET_COST_SOURCES),
}).strict();
export type BudgetCostLine = z.infer<typeof BudgetCostLineSchema>;

export const PerStreamRateSchema = z.object({
  perStreamMicros: z.number().int().positive().max(MAX_PER_STREAM_MICROS),
  source: z.enum(PER_STREAM_RATE_SOURCES),
  /** What the rate stands for, in the artist's words or the derivation's, e.g. "Your last 12 months, all stores". */
  assumptionLabel: z.string().trim().min(1).max(160),
}).strict();
export type PerStreamRate = z.infer<typeof PerStreamRateSchema>;

export const BudgetRecipientSchema = z.object({
  key: z.string().trim().min(1).max(128),
  label: z.string().trim().min(1).max(80),
  role: z.enum(['owner', 'collaborator']),
  shareBasisUnits: z.number().int().min(0).max(TOTAL_SHARE_UNITS),
}).strict();
export type BudgetRecipient = z.infer<typeof BudgetRecipientSchema>;

export const ReleaseBudgetInputSchema = z.object({
  costs: z.array(BudgetCostLineSchema).min(1).max(MAX_BUDGET_COST_LINES),
  revenue: PerStreamRateSchema,
  /** The only rule the payout path implements: costs come out of the owner's share. */
  recoupment: z.object({ recoupFrom: z.literal('owner_share') }).strict(),
  recipients: z.array(BudgetRecipientSchema).min(1).max(MAX_BUDGET_RECIPIENTS),
}).strict().superRefine((input, ctx) => {
  const owners = input.recipients.filter(recipient => recipient.role === 'owner').length;
  if (owners !== 1) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['recipients'], message: `Exactly one owner is required; found ${owners}.` });
  const keys = new Set(input.recipients.map(recipient => recipient.key));
  if (keys.size !== input.recipients.length) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['recipients'], message: 'Each recipient needs a unique key.' });
  const units = input.recipients.reduce((sum, recipient) => sum + recipient.shareBasisUnits, 0);
  if (units !== TOTAL_SHARE_UNITS) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['recipients'], message: `Shares total ${units} basis units; exactly ${TOTAL_SHARE_UNITS} is required.` });
  // Zod still runs this refinement when a field failed, so never BigInt a value that may not be an integer.
  if (!input.costs.every(line => Number.isSafeInteger(line.amountMicros))) return;
  const totalCost = input.costs.reduce((sum, line) => sum + BigInt(line.amountMicros), 0n);
  if (totalCost > BigInt(MAX_BUDGET_MICROS)) ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['costs'], message: 'Total cost is above the largest supported budget.' });
});
export type ReleaseBudgetInput = z.infer<typeof ReleaseBudgetInputSchema>;

export interface RecipientPosition {
  key: string;
  label: string;
  role: 'owner' | 'collaborator';
  /** The recipient's share of net revenue at this point. */
  shareMicros: number;
  /** Of the owner's share, what went to covering costs. Always 0 for collaborators. */
  recoupedMicros: number;
  /** What the recipient is actually paid. */
  paidMicros: number;
}

export interface StreamsPosition {
  streams: number;
  netMicros: number;
  recoupedMicros: number;
  remainingCostMicros: number;
  recouped: boolean;
  perRecipient: RecipientPosition[];
}

export type BreakEvenBlock = 'owner_has_no_share' | 'beyond_supported_range';

export interface ReleaseBudgetResult {
  /** assumption_based when any input is the artist's own estimate. */
  basis: 'sourced' | 'assumption_based';
  /** Plain descriptions of each estimated input, for the screen. Empty when sourced. */
  assumptions: string[];
  costs: BudgetCostLine[];
  costsBySource: Record<BudgetCostSource, number>;
  totalCostMicros: number;
  revenue: PerStreamRate;
  ownerShareBasisUnits: number;
  /**
   * Fewest streams after which the owner's exact proportional share covers
   * every cost. The payout allocator agrees at this count (it never gives
   * the owner less than the floor of that share); it may agree one stream
   * earlier through a rounding micro, which this deliberately ignores.
   */
  breakEvenStreams: number | null;
  breakEvenBlockedBy?: BreakEvenBlock;
  atBreakEven: StreamsPosition | null;
  recoupedAtStreams(streams: number): StreamsPosition;
}

const COST_SOURCE_TEXT: Record<BudgetCostSource, string> = {
  actual: 'paid',
  quoted: 'quoted',
  user_estimate: 'your estimate',
  adapter_minimum: 'platform minimum',
};
export const describeCostSource = (source: BudgetCostSource) => COST_SOURCE_TEXT[source];

const ceilDiv = (numerator: bigint, denominator: bigint) => (numerator + denominator - 1n) / denominator;
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER);

/** Break-even and the payout waterfall for a release budget. Throws a ZodError for an invalid input. */
export function computeWaterfall(rawInput: ReleaseBudgetInput): ReleaseBudgetResult {
  const input = ReleaseBudgetInputSchema.parse(rawInput);
  const costsBySource = Object.fromEntries(BUDGET_COST_SOURCES.map(source => [source, 0])) as Record<BudgetCostSource, number>;
  let totalCost = 0n;
  for (const line of input.costs) {
    costsBySource[line.source] += line.amountMicros;
    totalCost += BigInt(line.amountMicros);
  }
  const totalCostMicros = Number(totalCost);

  const assumptions = [
    ...input.costs.filter(line => line.source === 'user_estimate').map(line => `${line.label || line.category}: your estimate`),
    ...(input.revenue.source === 'user_estimate' ? [`Per-stream rate: your estimate (${input.revenue.assumptionLabel})`] : []),
  ];

  const owner = input.recipients.find(recipient => recipient.role === 'owner')!;
  const perStream = BigInt(input.revenue.perStreamMicros);
  const shares = input.recipients.map(recipient => ({ key: recipient.key, shareBasisUnits: recipient.shareBasisUnits }));

  const recoupedAtStreams = (streams: number): StreamsPosition => {
    if (!Number.isSafeInteger(streams) || streams < 0) throw new RangeError(`streams must be a non-negative safe integer; received ${streams}.`);
    const net = BigInt(streams) * perStream;
    if (net > MAX_SAFE) throw new RangeError(`${streams} streams is beyond the supported range at this rate.`);
    const netMicros = Number(net);
    const allocations = new Map(allocateMicrosByBasisUnits(netMicros, shares).map(leg => [leg.key, leg.amountMicros]));
    const ownerShare = allocations.get(owner.key)!;
    const recoupedMicros = Math.min(ownerShare, totalCostMicros);
    return {
      streams,
      netMicros,
      recoupedMicros,
      remainingCostMicros: totalCostMicros - recoupedMicros,
      recouped: recoupedMicros === totalCostMicros,
      perRecipient: input.recipients.map(recipient => {
        const shareMicros = allocations.get(recipient.key)!;
        const recouped = recipient.role === 'owner' ? recoupedMicros : 0;
        return { key: recipient.key, label: recipient.label, role: recipient.role, shareMicros, recoupedMicros: recouped, paidMicros: shareMicros - recouped };
      }),
    };
  };

  // Smallest n with n * perStream * ownerUnits >= totalCost * TOTAL_SHARE_UNITS.
  // At that n, floor(net * ownerUnits / TOTAL) >= totalCost, and the allocator
  // never gives the owner less than that floor.
  let breakEvenStreams: number | null = null;
  let breakEvenBlockedBy: BreakEvenBlock | undefined;
  if (owner.shareBasisUnits === 0) {
    breakEvenBlockedBy = totalCost === 0n ? undefined : 'owner_has_no_share';
    if (totalCost === 0n) breakEvenStreams = 0;
  } else {
    const streams = ceilDiv(totalCost * BigInt(TOTAL_SHARE_UNITS), perStream * BigInt(owner.shareBasisUnits));
    if (streams * perStream > MAX_SAFE) breakEvenBlockedBy = 'beyond_supported_range';
    else breakEvenStreams = Number(streams);
  }

  return {
    basis: assumptions.length > 0 ? 'assumption_based' : 'sourced',
    assumptions,
    costs: input.costs,
    costsBySource,
    totalCostMicros,
    revenue: input.revenue,
    ownerShareBasisUnits: owner.shareBasisUnits,
    breakEvenStreams,
    ...(breakEvenBlockedBy ? { breakEvenBlockedBy } : {}),
    atBreakEven: breakEvenStreams === null ? null : recoupedAtStreams(breakEvenStreams),
    recoupedAtStreams,
  };
}

// ── Advance recoupment (label deals) ─────────────────────────────────────────

export type RecoupmentStatus = 'recouped' | 'on-track' | 'at-risk';

export interface RecoupmentProgress {
  status: RecoupmentStatus;
  /** Share of the advance recouped, in basis units, rounded half up and capped at 100%. */
  progressBasisUnits: number;
  /** 100% minus progress; never negative. */
  remainingBasisUnits: number;
  remainingMicros: number;
}

const roundHalfUpDiv = (numerator: bigint, denominator: bigint) => (2n * numerator + denominator) / (2n * denominator);

function assertMicros(value: number, name: string) {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`${name} must be a non-negative safe integer; received ${value}.`);
}

/** Progress of earnings recouping an advance. An advance of zero reads as at risk with no progress. */
export function recoupmentProgress(advanceMicros: number, recoupedMicros: number): RecoupmentProgress {
  assertMicros(advanceMicros, 'advanceMicros');
  assertMicros(recoupedMicros, 'recoupedMicros');
  const advance = BigInt(advanceMicros);
  const recouped = BigInt(recoupedMicros);
  const status: RecoupmentStatus = advance === 0n ? 'at-risk' : recouped >= advance ? 'recouped' : 2n * recouped >= advance ? 'on-track' : 'at-risk';
  const total = BigInt(TOTAL_SHARE_UNITS);
  const raw = advance === 0n ? 0n : roundHalfUpDiv(recouped * total, advance);
  const progress = raw > total ? total : raw;
  return {
    status,
    progressBasisUnits: Number(progress),
    remainingBasisUnits: Number(total - progress),
    remainingMicros: Number(advance > recouped ? advance - recouped : 0n),
  };
}

export interface RecoupmentTotals extends Omit<RecoupmentProgress, 'status'> {
  totalAdvanceMicros: number;
  totalRecoupedMicros: number;
}

/**
 * Totals across several advances, as the label-deal screen has always shown
 * them: everything recouped against everything advanced, so an over-recouped
 * deal offsets what another still owes in the total.
 */
export function recoupmentTotals(deals: readonly { advanceMicros: number; recoupedMicros: number }[]): RecoupmentTotals {
  let advance = 0n;
  let recouped = 0n;
  for (const deal of deals) {
    assertMicros(deal.advanceMicros, 'advanceMicros');
    assertMicros(deal.recoupedMicros, 'recoupedMicros');
    advance += BigInt(deal.advanceMicros);
    recouped += BigInt(deal.recoupedMicros);
  }
  if (advance > MAX_SAFE || recouped > MAX_SAFE) throw new RangeError('Advance totals are beyond the supported range.');
  const { status: _status, ...progress } = recoupmentProgress(Number(advance), Number(recouped));
  return { totalAdvanceMicros: Number(advance), totalRecoupedMicros: Number(recouped), ...progress };
}

// ── Saved plans ──────────────────────────────────────────────────────────────

export const BUDGET_PLAN_SCHEMA_VERSION = 'budget-plan.v1';

/** A release key: the release id the artist plans for, which may not exist in the catalog yet. */
export const BudgetPlanReleaseIdSchema = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/, 'releaseId may use letters, digits and _ . : - (up to 120).');

/** users/{uid}/budget_plans/{releaseId}, written only by the saveBudgetPlan callable. */
export const BudgetPlanDocumentSchema = z.object({
  schemaVersion: z.literal(BUDGET_PLAN_SCHEMA_VERSION),
  ownerUid: z.string().min(1).max(128),
  releaseId: BudgetPlanReleaseIdSchema,
  releaseTitle: z.string().trim().min(1).max(160).optional(),
  /** Starts at 1 and goes up by one on each save that changes the plan. */
  revision: z.number().int().positive(),
  contentHash: z.string().regex(/^[0-9a-f]{64}$/),
  budget: ReleaseBudgetInputSchema,
  summary: z.object({
    basis: z.enum(['sourced', 'assumption_based']),
    totalCostMicros: z.number().int().nonnegative(),
    breakEvenStreams: z.number().int().nonnegative().nullable(),
    breakEvenBlockedBy: z.enum(['owner_has_no_share', 'beyond_supported_range']).optional(),
    assumptionCount: z.number().int().nonnegative(),
  }).strict(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
}).strict();
export type BudgetPlanDocument = z.infer<typeof BudgetPlanDocumentSchema>;
