/**
 * Cost Control Service — Universal Workflow for All Agents
 *
 * MANDATORY: Call this before ANY expensive operation:
 * - Video generation (Vertex Autonomous Veo)
 * - Image generation (Imagen)
 * - Audio generation (Gemini TTS)
 * - Agent streaming (Gemini)
 *
 * This prevents runaway costs by enforcing hard budgets at the client level.
 * Server-side enforcement in enforceOperationCost Cloud Function provides the kill-switch.
 */

import { auth, functions } from '@/services/firebase';
import { httpsCallable } from 'firebase/functions';
import { logger } from '@/utils/logger';
import { BOARDROOM_MAX_EXECUTED_AGENTS } from '@indii/shared';
import { isTestHarnessRuntime } from '@/utils/e2eMode';
import { isAnonymousOrDemoUser, isDemoUserId } from '@/utils/authGuards';
import { offerCreditTopUp } from '@/services/billing/creditTopUpOffer';
import { aiAllowanceFrom, type AiAllowance } from '@/services/billing/aiAllowance';

export type OperationType = 'video' | 'image' | 'audio' | 'agent_stream';
export type UserTier = 'free' | 'pro' | 'enterprise';

export interface CostCheckRequest {
  operationType: OperationType;
  estimatedCost: number;
  userId: string;
  metadata?: Record<string, unknown>;
}

export interface CostCheckResponse {
  allowed: boolean;
  requiresConfirmation?: boolean;
  reason?: string;
  remainingBudget: number;
  dailyUsed: number;
  monthlyUsed: number;
  operationId?: string;
  /** Who pays: the plan's own AI budget, or the user's credit wallet. */
  fundedBy?: 'plan' | 'credits';
  creditsCharged?: number;
  /** Set on a refusal that a credit pack would let through. */
  canBuyCredits?: boolean;
  creditsRequired?: number;
  creditBalance?: number;
  /**
   * Nothing was reserved: the plan would cut this image or video down to its
   * own model or size. Only returned to a caller that sent
   * `offerPlanMediaChoice: true`; see fullQualityOffer.ts.
   */
  planAdjustment?: PlanMediaAdjustment;
}

/** What the plan would change about an image or video request. */
export interface PlanMediaAdjustment {
  plan: string;
  requested: { model: string; size: string };
  applied: { model: string; size: string };
}

function planAdjustmentFrom(value: unknown): PlanMediaAdjustment | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const candidate = value as Record<string, unknown>;
  const side = (entry: unknown): { model: string; size: string } | undefined => {
    if (!entry || typeof entry !== 'object') return undefined;
    const { model, size } = entry as Record<string, unknown>;
    return typeof model === 'string' && typeof size === 'string' ? { model, size } : undefined;
  };
  const requested = side(candidate.requested);
  const applied = side(candidate.applied);
  if (typeof candidate.plan !== 'string' || !requested || !applied) return undefined;
  return { plan: candidate.plan, requested, applied };
}

export interface ServerBoardroomDispatchPlan {
  type: 'BOARDROOM_DISPATCH_PLAN';
  code: 'BOARDROOM_DISPATCH_READY' | 'BOARDROOM_DISPATCH_BUDGET_EXHAUSTED' | 'BOARDROOM_DISPATCH_ACTIVE_TURN';
  executedAgentIds: string[];
  deferredAgentIds: string[];
  maxIterationsPerAgent: number;
  nextContinuationAgentId: string | null;
  leaseId: string | null;
  leaseExpiresAtMs: number | null;
  sideEffectOwnerAgentId: string | null;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface CostOperationHistoryCursor {
  timestampMs: number;
  operationId: string;
}

export interface CostOperationHistoryItem {
  operationId: string;
  operationType: OperationType | 'unknown';
  status: 'APPROVED' | 'SETTLED' | 'VOIDED' | 'UNKNOWN';
  estimatedCost: number;
  createdAt: string | null;
  finalizedAt: string | null;
  autoReleaseAt: string | null;
  resolution: 'pending_auto_release' | 'settled' | 'refunded' | 'unknown';
}

export interface CostOperationHistoryResponse {
  operations: CostOperationHistoryItem[];
  nextCursor: CostOperationHistoryCursor | null;
  hasMore: boolean;
}

const finiteNumberOrZero = (value: unknown): number => (
  typeof value === 'number' && Number.isFinite(value) ? value : 0
);

type ServerCostCheckResponse = Partial<CostCheckResponse> & {
  allowed: boolean;
};

type CostCheckPayload = Omit<CostCheckRequest, 'userId'>;

export class CostControlService {
  private static get isE2EMode(): boolean {
    return isTestHarnessRuntime();
  }

  static async voidUnclaimedVideoReservation(operationId: string): Promise<void> {
    if (!functions) {
      throw new Error('Firebase Functions us-central1 client is unavailable.');
    }
    if (!operationId.trim()) {
      throw new Error('Video cost reservation ID is required.');
    }
    const voidReservation = httpsCallable<{ operationId: string }, { voided: true }>(
      functions,
      'voidVideoCostReservation',
    );
    await voidReservation({ operationId });
  }

  /**
   * Check if an operation is allowed under current budget.
   * MUST be called before any expensive API operation.
   *
   * Returns { allowed: true } if within budget.
   * Returns { allowed: false, reason: "..." } if operation would exceed limit.
   *
   * Fail-secure: If ledger is unavailable, blocks the operation.
   */
  static async checkAndReserve(req: CostCheckRequest): Promise<CostCheckResponse> {
    // E2E BYPASS: Allow E2E mock runs to proceed without checking/writing to Firestore ledgers
    if (this.isE2EMode) {
      if (!import.meta.env.DEV && import.meta.env.MODE !== 'test') {
        logger.error('[CostControl] CRITICAL: E2E Bypass attempted in production mode. Failing closed.');
        return {
          allowed: false,
          reason: 'E2E Cost Bypass is strictly blocked in production.',
          remainingBudget: 0,
          dailyUsed: 0,
          monthlyUsed: 0,
        };
      }
      return {
        allowed: true,
        remainingBudget: 1000,
        dailyUsed: 0,
        monthlyUsed: 0,
        operationId: `e2e-${Date.now()}`
      };
    }

    if (import.meta.env.VITE_INTELLIGENCE_MOCK_MODE === 'true') {
      return {
        allowed: false,
        reason: 'VITE_INTELLIGENCE_MOCK_MODE=true is no longer supported. Configure live billing/cost ledgers.',
        remainingBudget: 0,
        dailyUsed: 0,
        monthlyUsed: 0,
      };
    }

    const user = auth.currentUser;
    const isGuestSession = isAnonymousOrDemoUser(user) || isDemoUserId(req.userId);
    if (isGuestSession) {
      logger.warn('[CostControl] Guest / unauthenticated session blocked. Cost ledger requires a real authenticated user.');
      return {
        allowed: false,
        reason: 'Authenticated user is required for cost-controlled operations.',
        remainingBudget: 0,
        dailyUsed: 0,
        monthlyUsed: 0,
      };
    }

    try {
      if (!functions) {
        throw new Error('Firebase Functions us-central1 client is unavailable.');
      }
      const enforceOperationCost = httpsCallable<CostCheckPayload, ServerCostCheckResponse>(
        functions,
        'enforceOperationCost',
      );
      // Ownership is derived exclusively from Firebase Auth by the callable.
      // Keep userId for local UX/logging, but never send a claimed identity
      // across the trust boundary.
      const { userId: _clientUserId, ...requestWithoutClaimedUser } = req;
      const result = await enforceOperationCost({
        ...requestWithoutClaimedUser,
        metadata: {
          ...(req.metadata || {}),
          isTest: req.metadata?.isTest === true || import.meta.env.VITE_TEST_MODE === 'true',
        },
      });
      const data = result.data;

      logger.info('[CostControl] Server reservation completed', {
        userId: req.userId,
        operationType: req.operationType,
        estimatedCost: req.estimatedCost,
        allowed: data.allowed,
        operationId: data.operationId,
      });

      const planAdjustment = data.allowed ? undefined : planAdjustmentFrom(data.planAdjustment);

      if (!data.allowed && data.canBuyCredits === true) {
        // The refusal still reaches the caller; the offer opens beside it.
        void offerCreditTopUp({
          reason: data.reason,
          creditsRequired: data.creditsRequired,
          creditBalance: data.creditBalance,
        });
      }

      return {
        allowed: data.allowed,
        requiresConfirmation: data.requiresConfirmation,
        reason: data.reason,
        remainingBudget: data.remainingBudget ?? 0,
        dailyUsed: data.dailyUsed ?? 0,
        monthlyUsed: data.monthlyUsed ?? 0,
        operationId: data.operationId,
        ...(data.fundedBy ? { fundedBy: data.fundedBy } : {}),
        ...(typeof data.creditsCharged === 'number' ? { creditsCharged: data.creditsCharged } : {}),
        ...(data.canBuyCredits === true ? { canBuyCredits: true } : {}),
        ...(typeof data.creditsRequired === 'number' ? { creditsRequired: data.creditsRequired } : {}),
        ...(typeof data.creditBalance === 'number' ? { creditBalance: data.creditBalance } : {}),
        ...(planAdjustment ? { planAdjustment } : {}),
      };
    } catch (err) {
      logger.error('[CostControl] Check failed', err);

      // Permission/auth failures block the operation so spend is never untracked.
      const errMsg = err instanceof Error ? err.message : String(err);
      const lowerMsg = errMsg.toLowerCase();

      if (lowerMsg.includes('verify your email') || lowerMsg.includes('email_verified')) {
        logger.warn('[CostControl] Email verification required for operation:', err);
        return {
          allowed: false,
          reason: 'Email verification required. Please sign out and sign back in to refresh your account verification status.',
          remainingBudget: 0,
          dailyUsed: 0,
          monthlyUsed: 0,
        };
      }
      const isPermissionError = lowerMsg.includes('permission') || 
                                lowerMsg.includes('unauthorized') ||
                                lowerMsg.includes('unauthenticated') ||
                                lowerMsg.includes('forbidden') ||
                                lowerMsg.includes('appcheck') ||
                                lowerMsg.includes('app-check') ||
                                lowerMsg.includes('auth');

      if (isPermissionError) {
        logger.warn('[CostControl] Permission/Auth error on server cost reservation. Blocking operation.', err);
        return {
          allowed: false,
          reason: 'Cost ledger permission/auth check failed. Operation blocked to prevent untracked spend.',
          remainingBudget: 0,
          dailyUsed: 0,
          monthlyUsed: 0,
        };
      }

      // Fail-closed in every runtime. Local development must use the E2E harness
      // or a real cost ledger so spend is never silently untracked.
      if (import.meta.env.DEV) {
        // ALLOW bypass only in explicit E2E environments.
        if (import.meta.env.VITE_E2E_MOCK === 'true' || import.meta.env.VITE_PLAYWRIGHT_E2E === 'true') {
          logger.warn('[CostControl] Local dev cost ledger unavailable. Bypassing because E2E mock mode is present.');
          return {
            allowed: true,
            reason: 'Bypassed cost control: E2E environment detected.',
            remainingBudget: 999999,
            dailyUsed: 0,
            monthlyUsed: 0,
          };
        }

        logger.warn('[CostControl] Local dev cost ledger unavailable. Blocking operation.');
        return {
          allowed: false,
          reason: 'Cost control ledger unavailable. Run an explicit VITE_E2E test harness or configure Firestore.',
          remainingBudget: 0,
          dailyUsed: 0,
          monthlyUsed: 0,
        };
      }

      // FAIL-SECURE in production: If ledger is unavailable, block the operation
      // This prevents cost overruns if Firestore is down
      logger.error('[CostControl] Fail-secure triggered: blocking operation.');
      return {
        allowed: false,
        reason: 'Cost control system unavailable. Operation blocked for safety.',
        remainingBudget: 0,
        dailyUsed: 0,
        monthlyUsed: 0,
      };
    }
  }

  static async getBoardroomDispatchPlan(agentIds: string[]): Promise<ServerBoardroomDispatchPlan> {
    if (!functions) throw new Error('Boardroom dispatch admission is unavailable.');
    const callable = httpsCallable<
      { agentIds: string[] },
      unknown
    >(functions, 'planBoardroomAgentStreamDispatch');
    const result = await callable({ agentIds });
    if (!result.data || typeof result.data !== 'object' || Array.isArray(result.data)) {
      throw new Error('Boardroom dispatch admission returned an invalid plan.');
    }
    const data = result.data as Record<string, unknown>;
    const executedAgentIds = data.executedAgentIds;
    const deferredAgentIds = data.deferredAgentIds;
    const combined = Array.isArray(executedAgentIds) && Array.isArray(deferredAgentIds)
      ? [...executedAgentIds, ...deferredAgentIds]
      : [];
    const requestedAgents = new Set(agentIds);
    const code = data.code;
    const maxIterationsPerAgent = data.maxIterationsPerAgent;
    const nextContinuationAgentId = data.nextContinuationAgentId;
    const sideEffectOwnerAgentId = data.sideEffectOwnerAgentId;
    const leaseShapeValid = code === 'BOARDROOM_DISPATCH_READY'
      ? typeof data.leaseId === 'string' && UUID_PATTERN.test(data.leaseId) && Number.isFinite(data.leaseExpiresAtMs)
      : code === 'BOARDROOM_DISPATCH_ACTIVE_TURN'
        ? data.leaseId === null && Number.isFinite(data.leaseExpiresAtMs)
        : data.leaseId === null && data.leaseExpiresAtMs === null;
    const valid = data.type === 'BOARDROOM_DISPATCH_PLAN'
      && (code === 'BOARDROOM_DISPATCH_READY' || code === 'BOARDROOM_DISPATCH_BUDGET_EXHAUSTED' || code === 'BOARDROOM_DISPATCH_ACTIVE_TURN')
      && Array.isArray(executedAgentIds)
      && Array.isArray(deferredAgentIds)
      && executedAgentIds.length <= BOARDROOM_MAX_EXECUTED_AGENTS
      && combined.length === agentIds.length
      && combined.every(agentId => typeof agentId === 'string')
      && new Set(combined).size === combined.length
      && combined.every(agentId => requestedAgents.has(agentId as string))
      && Number.isInteger(maxIterationsPerAgent)
      && Number(maxIterationsPerAgent) > 0
      && Number(maxIterationsPerAgent) <= 2
      && nextContinuationAgentId === (deferredAgentIds[0] ?? null)
      && sideEffectOwnerAgentId === (code === 'BOARDROOM_DISPATCH_READY' ? executedAgentIds[0] : null)
      && (code === 'BOARDROOM_DISPATCH_READY') === (executedAgentIds.length > 0)
      && leaseShapeValid;
    if (!valid) throw new Error('Boardroom dispatch admission returned an invalid plan.');
    return {
      type: 'BOARDROOM_DISPATCH_PLAN',
      code,
      executedAgentIds: executedAgentIds as string[],
      deferredAgentIds: deferredAgentIds as string[],
      maxIterationsPerAgent: Number(maxIterationsPerAgent),
      nextContinuationAgentId: nextContinuationAgentId as string | null,
      leaseId: data.leaseId as string | null,
      leaseExpiresAtMs: data.leaseExpiresAtMs === null ? null : Number(data.leaseExpiresAtMs),
      sideEffectOwnerAgentId: sideEffectOwnerAgentId as string | null,
    };
  }

  static async completeBoardroomDispatchLease(leaseId: string, abandoned = false): Promise<void> {
    if (!functions) throw new Error('Boardroom dispatch admission is unavailable.');
    try {
      const completion = httpsCallable<{ leaseId: string; abandoned: boolean }, { completed: true }>(
        functions,
        'completeBoardroomAgentStreamDispatch',
      )({ leaseId, abandoned });
      await completion;
    } catch (error) {
      throw new Error('Boardroom dispatch lease completion failed.', { cause: error });
    }
  }

  /**
   * Get current cost status (read-only, no reservation).
   * Useful for UI to show remaining budget.
   */
  static async getStatus(userId: string): Promise<{
    dailyUsed: number;
    monthlyUsed: number;
    dailyRemaining: number;
    monthlyRemaining: number;
    tier: UserTier;
    pendingHoldCost: number;
    pendingHoldCount: number;
    settledCost: number;
    voidedCost: number;
  }> {
    try {
      if (!functions || auth.currentUser?.uid !== userId) throw new Error('Authenticated owner is required for cost status');
      const getOperationCostStatus = httpsCallable<undefined, {
        dailyUsed: number; monthlyUsed: number; dailyRemaining: number; monthlyRemaining: number;
        tier: UserTier; pendingHoldCost: number; pendingHoldCount: number; settledCost: number; voidedCost: number;
      }>(functions, 'getOperationCostStatus');
      const result = await getOperationCostStatus();
      const data = result.data as Partial<typeof result.data>;
      return {
        dailyUsed: finiteNumberOrZero(data.dailyUsed),
        monthlyUsed: finiteNumberOrZero(data.monthlyUsed),
        dailyRemaining: finiteNumberOrZero(data.dailyRemaining),
        monthlyRemaining: finiteNumberOrZero(data.monthlyRemaining),
        tier: data.tier === 'pro' || data.tier === 'enterprise' ? data.tier : 'free',
        pendingHoldCost: finiteNumberOrZero(data.pendingHoldCost),
        pendingHoldCount: finiteNumberOrZero(data.pendingHoldCount),
        settledCost: finiteNumberOrZero(data.settledCost),
        voidedCost: finiteNumberOrZero(data.voidedCost),
      };
    } catch (err) {
      logger.error('[CostControl] Status fetch failed', err);
      return {
        dailyUsed: 0,
        monthlyUsed: 0,
        dailyRemaining: 0,
        monthlyRemaining: 0,
        tier: 'free',
        pendingHoldCost: 0,
        pendingHoldCount: 0,
        settledCost: 0,
        voidedCost: 0,
      };
    }
  }

  /**
   * The signed-in owner's share of this month's AI allowance, or null when it
   * can't be read (so the screen says so instead of showing 0%).
   */
  static async getMonthlyAiAllowance(userId: string): Promise<AiAllowance | null> {
    try {
      if (!functions || auth.currentUser?.uid !== userId) throw new Error('Authenticated owner is required for AI allowance');
      const getOperationCostStatus = httpsCallable<undefined, {
        monthlyUsed?: number; monthlyRemaining?: number; monthlyLimit?: number;
      }>(functions, 'getOperationCostStatus');
      const { data } = await getOperationCostStatus();
      const used = finiteNumberOrZero(data.monthlyUsed);
      // Older servers send no limit; used + remaining equals it until the month runs over.
      const limit = typeof data.monthlyLimit === 'number' && Number.isFinite(data.monthlyLimit)
        ? data.monthlyLimit
        : used + finiteNumberOrZero(data.monthlyRemaining);
      return aiAllowanceFrom(used, limit);
    } catch (err) {
      logger.warn('[CostControl] AI allowance fetch failed', err);
      return null;
    }
  }

  static async getHistory(
    userId: string,
    cursor: CostOperationHistoryCursor | null = null,
    limit = 5,
  ): Promise<CostOperationHistoryResponse> {
    try {
      if (!functions || auth.currentUser?.uid !== userId) {
        throw new Error('Authenticated owner is required for cost history');
      }
      const getOperationCostHistory = httpsCallable<
        { cursor: CostOperationHistoryCursor | null; limit: number },
        CostOperationHistoryResponse
      >(functions, 'getOperationCostHistory');
      const result = await getOperationCostHistory({ cursor, limit });
      const data = result.data as Partial<CostOperationHistoryResponse>;
      return {
        operations: Array.isArray(data.operations) ? data.operations : [],
        nextCursor: data.nextCursor ?? null,
        hasMore: data.hasMore === true,
      };
    } catch (err) {
      logger.error('[CostControl] History fetch failed', err);
      return { operations: [], nextCursor: null, hasMore: false };
    }
  }
}
