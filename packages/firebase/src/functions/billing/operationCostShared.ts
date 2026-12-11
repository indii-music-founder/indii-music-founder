/**
 * Operation cost shared pieces: request and response types, the verified creative caller check,
 * budget limits and constants, and the cost history page.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { type BudgetTier } from '../auth/entitlements';
import type { PlanMediaAdjustment } from './planMediaLimits';

export type OperationType = 'video' | 'image' | 'audio' | 'agent_stream';

export type AgentStreamLifecycleState =
  | 'CLAIMED_NOT_SUBMITTED'
  | 'PROVIDER_SUBMITTING'
  | 'PRE_SUBMISSION_FAILED'
  | 'PRE_SUBMISSION_CANCELLED'
  | 'PROVIDER_FAILED'
  | 'PROVIDER_CANCELLED'
  | 'COMPLETED';

export type AgentStreamTerminalState = Exclude<
  AgentStreamLifecycleState,
  'CLAIMED_NOT_SUBMITTED' | 'PROVIDER_SUBMITTING'
>;

export interface BoardroomDispatchPlan {
  type: 'BOARDROOM_DISPATCH_PLAN';
  code: 'BOARDROOM_DISPATCH_READY' | 'BOARDROOM_DISPATCH_BUDGET_EXHAUSTED' | 'BOARDROOM_DISPATCH_ACTIVE_TURN';
  executedAgentIds: string[];
  deferredAgentIds: string[];
  maxIterationsPerAgent: number;
  hourlyOperationsUsed: number;
  hourlyOperationLimit: number | null;
  continuationReserve: number;
  nextContinuationAgentId: string | null;
  leaseId: string | null;
  leaseExpiresAtMs: number | null;
  sideEffectOwnerAgentId: string | null;
}

export interface CostEnforcementRequest {
  operationType: OperationType;
  estimatedCost: number;
  metadata?: Record<string, unknown>;
}

export interface CostEnforcementResponse {
  allowed: boolean;
  requiresConfirmation?: boolean;
  reason?: string;
  remainingBudget?: number;
  dailyUsed?: number;
  monthlyUsed?: number;
  operationId?: string;
  /** Who pays for an approved operation: the plan's AI allowance or the credit wallet. */
  fundedBy?: 'plan' | 'credits';
  /** Credits taken from the wallet for an approved credit-funded operation. */
  creditsCharged?: number;
  /** Credits a refused operation needs from the wallet. */
  creditsRequired?: number;
  /** Wallet balance in credits after the check. */
  creditBalance?: number;
  /** A refusal that buying a credit pack (or upgrading) resolves. */
  canBuyCredits?: boolean;
  /**
   * Nothing reserved yet: the plan would cut this image or video down to its
   * own model or size. Reserve again with `payWithCredits` to run it as asked,
   * or with `planMediaChoice: 'plan'` to run it on the plan.
   */
  planAdjustment?: PlanMediaAdjustment;
}

type CallableAuth = {
  uid?: unknown;
  token?: Record<string, unknown>;
} | null | undefined;

/**
 * Creative work consumes a paid backend resource. Authentication alone is not
 * enough: disposable inboxes otherwise become a way to obtain allowances.
 * Firebase's email-verification claim is authoritative; profile data and
 * client-provided flags are never accepted as a substitute.
 */
export function requireVerifiedCreativeUser(auth: CallableAuth): string {
  if (!auth || typeof auth.uid !== 'string' || !auth.uid) {
    throw new HttpsError('unauthenticated', 'User must be authenticated.');
  }
  if (auth.token?.email_verified !== true) {
    throw new HttpsError(
      'failed-precondition',
      'Verify your email before using creative generation.',
    );
  }
  return auth.uid;
}

export interface CostStatusResponse {
  dailyUsed: number;
  monthlyUsed: number;
  dailyRemaining: number;
  monthlyRemaining: number;
  /** The plan's monthly AI limit in USD; 0 means indii pays for no AI. */
  monthlyLimit: number;
  tier: string;
  pendingHoldCost: number;
  pendingHoldCount: number;
  settledCost: number;
  voidedCost: number;
}

export interface CostOperationHistoryCursor {
  timestampMs: number;
  operationId: string;
}

export interface CostOperationHistoryItem {
  operationId: string;
  operationType: OperationType | 'unknown';
  status: 'APPROVED' | 'CLAIMED' | 'SETTLED' | 'VOIDED' | 'UNKNOWN';
  estimatedCost: number;
  createdAt: string | null;
  finalizedAt: string | null;
  autoReleaseAt: string | null;
  resolution: 'pending_auto_release' | 'claimed' | 'settled' | 'refunded' | 'unknown';
}

export interface CostOperationHistoryResponse {
  operations: CostOperationHistoryItem[];
  nextCursor: CostOperationHistoryCursor | null;
  hasMore: boolean;
}

/** Parameters for the reusable budget-check helper. */
export interface CheckOperationBudgetParams {
  userId: string;
  /** Server-resolved entitlement. Browser and profile values are never accepted. */
  entitlementTier: BudgetTier;
  estimatedCost: number;
  operationType: OperationType;
  metadata?: Record<string, unknown>;
  /** Server-derived identity for exactly-once background reservations. */
  operationId?: string;
}

export const RUNAWAY_LIMIT = 500; // Global kill-switch: no account can exceed $500/month

export const TEST_MODE_DAILY_LIMIT = 5; // Testing should never cost more than $5/day total

export const USER_CONFIRMATION_THRESHOLD = 20; // $20

export const TEST_CONFIRMATION_THRESHOLD = 2; // $2

export const RESERVATION_TTL_MS = 15 * 60 * 1000;

export const BOARDROOM_DISPATCH_LEASE_TTL_MS = 15 * 60 * 1000;

export const MAX_BOARDROOM_AGENTS_PER_TURN = 9;

export const BOARDROOM_MAX_ITERATIONS_PER_AGENT = 2;

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/**
 * Hard AI-cost limits per plan, in US dollars of provider cost (Jan 1 2027
 * Vertex AI rates). These are what keep each plan profitable:
 * Start $22/month → $8 AI, Build $55 → $22, Scale $110 → $44, Free $0.50.
 * A Founding Owner gets Scale's $44/month for their first 12 months, then
 * `founder_own_key` (no indii-paid AI). The daily limit equals the monthly
 * one so a customer can use their month's allowance on any day.
 */
export const BUDGET_LIMITS: Record<BudgetTier, { daily: number; monthly: number; hourly: number }> = {
  free: { daily: 0.5, monthly: 0.5, hourly: 1 },
  start: { daily: 8, monthly: 8, hourly: 5 },
  build: { daily: 22, monthly: 22, hourly: 5 },
  scale: { daily: 44, monthly: 44, hourly: 20 },
  founder: { daily: 44, monthly: 44, hourly: 20 },
  founder_own_key: { daily: 0, monthly: 0, hourly: 0 },
};

/** Plans whose AI allowance includes video generation. Free has none. */
export function tierAllowsVideo(tier: BudgetTier): boolean {
  return tier !== 'free' && tier !== 'founder_own_key';
}

/**
 * Storage each plan includes, in GB. Storage is billed every month for as long
 * as files are kept, so it is capped like AI spend. A Founding Owner keeps 200 GB
 * after their included AI year ends.
 */
export const STORAGE_LIMIT_GB: Record<BudgetTier, number> = {
  free: 1,
  start: 10,
  build: 50,
  scale: 200,
  founder: 200,
  founder_own_key: 200,
};

export function storageLimitBytesForTier(tier: BudgetTier): number {
  return STORAGE_LIMIT_GB[tier] * 1024 * 1024 * 1024;
}

export function hourlyOperationLimitForTier(tier: BudgetTier): number {
  if (tier === 'free') return 5;
  if (tier === 'start' || tier === 'build') return 20;
  if (tier === 'founder_own_key') return 0;
  return Number.POSITIVE_INFINITY;
}

export function boardroomContinuationReserveForTier(tier: BudgetTier): number {
  if (tier === 'free') return 1;
  if (tier === 'start' || tier === 'build') return 2;
  return 0;
}

function timestampMillis(value: unknown): number | null {
  let millis: number | null = null;
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    millis = Number(value.toMillis());
  } else if (value instanceof Date) {
    millis = value.getTime();
  } else if (typeof value === 'string' || typeof value === 'number') {
    millis = typeof value === 'number' ? value : Date.parse(value);
  }
  if (millis === null || !Number.isFinite(millis)) return null;
  const normalized = new Date(millis).getTime();
  return Number.isFinite(normalized) ? normalized : null;
}

function isoTimestamp(value: unknown): string | null {
  const millis = timestampMillis(value);
  return millis === null ? null : new Date(millis).toISOString();
}

export function serializeCostOperationHistoryItem(
  documentId: string,
  data: Record<string, unknown>,
): CostOperationHistoryItem {
  const operationId = typeof data.operationId === 'string' ? data.operationId : documentId;
  const operationType = ['video', 'image', 'audio', 'agent_stream'].includes(String(data.type))
    ? data.type as OperationType
    : 'unknown';
  const status = ['APPROVED', 'CLAIMED', 'SETTLED', 'VOIDED'].includes(String(data.status))
    ? data.status as 'APPROVED' | 'CLAIMED' | 'SETTLED' | 'VOIDED'
    : 'UNKNOWN';
  const estimatedCostValue = Number(data.estimatedCost);
  const estimatedCost = Number.isFinite(estimatedCostValue) && estimatedCostValue >= 0
    ? estimatedCostValue
    : 0;
  const createdAtMillis = timestampMillis(data.timestamp);

  return {
    operationId,
    operationType,
    status,
    estimatedCost,
    createdAt: createdAtMillis === null ? null : new Date(createdAtMillis).toISOString(),
    finalizedAt: isoTimestamp(data.finalizedAt),
    autoReleaseAt: status === 'APPROVED' && createdAtMillis !== null
      ? new Date(createdAtMillis + RESERVATION_TTL_MS).toISOString()
      : null,
    resolution: status === 'APPROVED'
      ? 'pending_auto_release'
      : status === 'CLAIMED'
        ? 'claimed'
      : status === 'SETTLED'
        ? 'settled'
        : status === 'VOIDED'
          ? 'refunded'
          : 'unknown',
  };
}

export async function getOperationCostHistoryPage(
  userId: string,
  options: { limit?: number; cursor?: CostOperationHistoryCursor | null } = {},
): Promise<CostOperationHistoryResponse> {
  const requestedLimit = Number(options.limit ?? 10);
  const limit = Number.isFinite(requestedLimit)
    ? Math.min(25, Math.max(1, Math.floor(requestedLimit)))
    : 10;
  const db = admin.firestore();
  let query: FirebaseFirestore.Query = db.collection('costLedger')
    .where('userId', '==', userId)
    .orderBy('timestamp', 'desc')
    .orderBy('operationId', 'desc');

  const cursor = options.cursor;
  if (cursor && Number.isFinite(cursor.timestampMs) && cursor.timestampMs >= 0 && cursor.operationId) {
    query = query.startAfter(admin.firestore.Timestamp.fromMillis(cursor.timestampMs), cursor.operationId);
  }

  const snapshot = await query.limit(limit + 1).get();
  const hasMore = snapshot.docs.length > limit;
  const pageDocs = snapshot.docs.slice(0, limit);
  const operations = pageDocs.map(operation => serializeCostOperationHistoryItem(
    operation.id,
    operation.data() as Record<string, unknown>,
  ));
  const lastDoc = pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : undefined;
  const lastData = lastDoc?.data() as Record<string, unknown> | undefined;
  const lastTimestamp = timestampMillis(lastData?.timestamp);
  const lastOperationId = lastData && typeof lastData.operationId === 'string'
    ? lastData.operationId
    : lastDoc?.id;

  return {
    operations,
    hasMore,
    nextCursor: hasMore && lastTimestamp !== null && lastOperationId
      ? { timestampMs: lastTimestamp, operationId: lastOperationId }
      : null,
  };
}

export function userLedgerDocument(userId: string, id: string): string {
  return `users/${userId}/costLedger/${id}`;
}
