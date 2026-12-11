import { isVerifiedOwnerContinuityCaller } from '../security/ownerQuotaContinuity';
import { onCall, HttpsError, type CallableRequest } from 'firebase-functions/v2/https';
import * as admin from 'firebase-admin';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { budgetTierForEntitlement, requireVerifiedServerEntitlement } from '../auth/entitlements';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { arcjetKey } from '../../config/secrets';
import { policyClassForServerEntitlement, protectAuthenticatedApiRequest } from '../security/arcjet';
import { BUDGET_LIMITS, type BoardroomDispatchPlan, type CostEnforcementRequest, type CostEnforcementResponse, type CostOperationHistoryResponse, type CostStatusResponse, type OperationType, RUNAWAY_LIMIT, UUID_PATTERN, getOperationCostHistoryPage, requireVerifiedCreativeUser, userLedgerDocument } from './operationCostShared';
import { checkOperationBudget, finalizeOperationReservation } from './operationBudget';
import { expireStaleOperationReservations, reconcileStaleClaimedAgentStreamReservations, reconcileStaleClaimedVideoReservations } from './operationReservationLifecycle';
import { buildBoardroomDispatchPlan, completeBoardroomDispatchLease } from './boardroomDispatchLease';
export { getOperationCostHistoryPage, requireVerifiedCreativeUser, serializeCostOperationHistoryItem } from './operationCostShared';
export type { AgentStreamLifecycleState, AgentStreamTerminalState, BoardroomDispatchPlan, CheckOperationBudgetParams, CostOperationHistoryCursor, CostOperationHistoryItem, CostOperationHistoryResponse, CostStatusResponse } from './operationCostShared';
export { checkOperationBudget, claimOperationReservation, finalizeOperationReservation, reduceOperationReservation } from './operationBudget';
export { expireStaleOperationReservations, finalizeAgentStreamReservationTerminal, reconcileStaleClaimedAgentStreamReservations, reconcileStaleClaimedVideoReservations, recordAgentStreamReservationLifecycle } from './operationReservationLifecycle';
export { buildBoardroomDispatchPlan, completeBoardroomDispatchLease } from './boardroomDispatchLease';

function parseCostEnforcementRequest(value: unknown): CostEnforcementRequest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'A cost reservation payload is required.');
  }
  const data = value as Record<string, unknown>;
  const operationType = data.operationType;
  if (!['video', 'image', 'audio', 'agent_stream'].includes(String(operationType))) {
    throw new HttpsError('invalid-argument', 'operationType is invalid.');
  }
  const estimatedCost = data.estimatedCost;
  if (typeof estimatedCost !== 'number' || !Number.isFinite(estimatedCost) || estimatedCost <= 0 || estimatedCost > RUNAWAY_LIMIT) {
    throw new HttpsError('invalid-argument', 'estimatedCost is invalid.');
  }
  const metadataValue = data.metadata;
  if (metadataValue === undefined) {
    return { operationType: operationType as OperationType, estimatedCost };
  }
  if (!metadataValue || typeof metadataValue !== 'object' || Array.isArray(metadataValue)) {
    throw new HttpsError('invalid-argument', 'metadata must be a flat object.');
  }
  const metadataEntries = Object.entries(metadataValue as Record<string, unknown>);
  if (metadataEntries.length > 20 || metadataEntries.some(([key, item]) => (
    !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(key)
    || (typeof item === 'string' && item.length > 512)
    || (typeof item !== 'string' && typeof item !== 'number' && typeof item !== 'boolean' && item !== null)
    || (typeof item === 'number' && !Number.isFinite(item))
  ))) {
    throw new HttpsError('invalid-argument', 'metadata contains an unsupported value.');
  }
  return {
    operationType: operationType as OperationType,
    estimatedCost,
    metadata: Object.fromEntries(metadataEntries),
  };
}

function parseOperationReservationId(value: unknown): string {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'A cost reservation payload is required.');
  }
  const operationId = (value as Record<string, unknown>).operationId;
  if (typeof operationId !== 'string' || !operationId.trim() || operationId.length > 256) {
    throw new HttpsError('invalid-argument', 'operationId is invalid.');
  }
  return operationId;
}

async function requireCostCallableAdmission(
  request: CallableRequest<unknown>,
  operation: string,
): Promise<{ userId: string; entitlement: Awaited<ReturnType<typeof requireVerifiedServerEntitlement>> }> {
  validateAppCheckV2(request);
  const userId = requireVerifiedCreativeUser(request.auth);
  const entitlement = await requireVerifiedServerEntitlement(userId);
  const protection = await protectAuthenticatedApiRequest(request.rawRequest, {
    userId,
    policy: policyClassForServerEntitlement({
      tier: entitlement.tier,
      isAdmin: request.auth?.token.admin === true,
    }),
    operationId: `${operation}:${crypto.randomUUID()}`,
    ownerQuotaContinuity: isVerifiedOwnerContinuityCaller(request.auth?.token),
    mode: 'local-rate-limit',
    rateLimit: { bucket: 'cost-ledger', maxRequests: 120, windowMs: 60_000 },
  });
  if (!protection.allowed) {
    const code = protection.status === 429
      ? 'resource-exhausted'
      : protection.status === 403
        ? 'permission-denied'
        : 'unavailable';
    throw new HttpsError(code, protection.message, {
      code: protection.code,
      ...(protection.retryAfterSeconds ? { retryAfterSeconds: protection.retryAfterSeconds } : {}),
    });
  }
  return { userId, entitlement };
}

const costCallableSecurityOptions = {
  secrets: [arcjetKey],
  enforceAppCheck: false,
};

function parseBoardroomDispatchAgentIds(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'A Boardroom dispatch payload is required.');
  }
  const agentIds = (value as Record<string, unknown>).agentIds;
  if (!Array.isArray(agentIds) || agentIds.length === 0 || agentIds.length > 64) {
    throw new HttpsError('invalid-argument', 'agentIds must contain between 1 and 64 agents.');
  }
  const normalized = agentIds.map((agentId) => {
    if (typeof agentId !== 'string' || !/^[a-z][a-z0-9_-]{0,63}$/.test(agentId)) {
      throw new HttpsError('invalid-argument', 'agentIds contains an invalid agent id.');
    }
    return agentId;
  });
  if (new Set(normalized).size !== normalized.length) {
    throw new HttpsError('invalid-argument', 'agentIds must be unique.');
  }
  return normalized;
}

function parseBoardroomDispatchRelease(value: unknown): { leaseId: string; abandoned: boolean } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpsError('invalid-argument', 'A Boardroom lease payload is required.');
  }
  const { leaseId, abandoned } = value as Record<string, unknown>;
  if (typeof leaseId !== 'string' || !UUID_PATTERN.test(leaseId)) {
    throw new HttpsError('invalid-argument', 'leaseId is invalid.');
  }
  if (abandoned !== undefined && typeof abandoned !== 'boolean') {
    throw new HttpsError('invalid-argument', 'abandoned must be a boolean.');
  }
  return { leaseId, abandoned: abandoned === true };
}

export const expireStaleOperationCostReservations = onSchedule(
  { schedule: 'every 5 minutes', timeZone: 'Etc/UTC', region: 'us-central1' },
  async () => {
    const [expired, reconciledVideoClaims, reconciledAgentStreamClaims] = await Promise.all([
      expireStaleOperationReservations(),
      reconcileStaleClaimedVideoReservations(),
      reconcileStaleClaimedAgentStreamReservations(),
    ]);
    console.info('[CostControl] Reconciled stale reservations', { expired, reconciledVideoClaims, reconciledAgentStreamClaims });
  },
);

/**
 * Cloud Function: Server-side cost enforcement (final kill-switch).
 * Called by client-side operations to verify and lock in cost reservation.
 * Fail-secure: If enforcement is unavailable, blocks the operation.
 *
 * This complements client-side CostControlService by providing a second
 * layer of protection against quota evasion or client-side bypass.
 *
 * The actual budget logic lives in `checkOperationBudget` so it can be shared
 * with background triggers; this wrapper only handles auth + transport.
 */
export const enforceOperationCost = onCall(
  { ...costCallableSecurityOptions, region: 'us-central1', maxInstances: 10, timeoutSeconds: 30 },
  async (
    request: CallableRequest<unknown>,
  ): Promise<CostEnforcementResponse> => {
    const { userId, entitlement } = await requireCostCallableAdmission(request, 'reserve-cost');
    const req = parseCostEnforcementRequest(request.data);
    return checkOperationBudget({
      userId,
      entitlementTier: budgetTierForEntitlement(entitlement),
      estimatedCost: req.estimatedCost,
      operationType: req.operationType,
      metadata: req.metadata,
    });
  },
);

/**
 * Returns the server-owned execution/defer plan for one Boardroom turn.
 * Aggregate operationCount includes active holds and settled work; VOIDED
 * reservations decrement it. The per-call reservation transaction remains the
 * hard boundary if another turn races this advisory allocation.
 */
export const planBoardroomAgentStreamDispatch = onCall(
  { ...costCallableSecurityOptions, region: 'us-central1', maxInstances: 10, timeoutSeconds: 30 },
  async (request: CallableRequest<unknown>): Promise<BoardroomDispatchPlan> => {
    const { userId, entitlement } = await requireCostCallableAdmission(request, 'plan-boardroom-agent-stream');
    const agentIds = parseBoardroomDispatchAgentIds(request.data);
    return buildBoardroomDispatchPlan({
      userId,
      entitlementTier: budgetTierForEntitlement(entitlement),
      agentIds,
    });
  },
);

export const completeBoardroomAgentStreamDispatch = onCall(
  { ...costCallableSecurityOptions, region: 'us-central1', maxInstances: 10, timeoutSeconds: 30 },
  async (request: CallableRequest<unknown>): Promise<{ completed: true }> => {
    const { userId } = await requireCostCallableAdmission(request, 'complete-boardroom-agent-stream');
    await completeBoardroomDispatchLease({
      userId,
      ...parseBoardroomDispatchRelease(request.data),
    });
    return { completed: true };
  },
);

export const voidAgentStreamCostReservation = onCall(
  { ...costCallableSecurityOptions, region: 'us-central1', maxInstances: 10, timeoutSeconds: 30 },
  async (request: CallableRequest<unknown>): Promise<{ voided: true }> => {
    const { userId } = await requireCostCallableAdmission(request, 'void-agent-stream-cost');
    const operationId = parseOperationReservationId(request.data);
    try {
      await finalizeOperationReservation({ userId, operationId, outcome: 'VOIDED', expectedType: 'agent_stream' });
      return { voided: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = message.includes('owner mismatch') ? 'permission-denied'
        : message.startsWith('Missing cost reservation') ? 'not-found' : 'failed-precondition';
      throw new HttpsError(code, code === 'permission-denied'
        ? 'Cost reservation does not belong to the authenticated user.' : message);
    }
  },
);

export const voidVideoCostReservation = onCall(
  { ...costCallableSecurityOptions, region: 'us-central1', maxInstances: 10, timeoutSeconds: 30 },
  async (request: CallableRequest<unknown>): Promise<{ voided: true }> => {
    const { userId } = await requireCostCallableAdmission(request, 'void-video-cost');
    const operationId = parseOperationReservationId(request.data);
    try {
      await finalizeOperationReservation({ userId, operationId, outcome: 'VOIDED', expectedType: 'video' });
      return { voided: true };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const code = message.includes('owner mismatch') ? 'permission-denied'
        : message.startsWith('Missing cost reservation') ? 'not-found' : 'failed-precondition';
      throw new HttpsError(code, code === 'permission-denied'
        ? 'Cost reservation does not belong to the authenticated user.' : message);
    }
  },
);

/**
 * Owner-scoped billing receipt for UI. Aggregate ledgers include approved
 * holds, so the pending breakdown is returned explicitly rather than making
 * a renderer guess from mutable client state.
 */
export const getOperationCostStatus = onCall(
  { ...costCallableSecurityOptions, region: 'us-central1', maxInstances: 20, timeoutSeconds: 30 },
  async (request: CallableRequest<unknown>): Promise<CostStatusResponse> => {
    const { userId, entitlement } = await requireCostCallableAdmission(request, 'read-cost-status');
    const timestamp = new Date();
    const today = timestamp.toISOString().slice(0, 10);
    const month = today.slice(0, 7);
    const db = admin.firestore();
    const [dailySnap, monthlySnap, pendingSnap, settledSnap, voidedSnap] = await Promise.all([
      db.doc(userLedgerDocument(userId, `daily-${today}`)).get(),
      db.doc(userLedgerDocument(userId, `monthly-${month}`)).get(),
      db.collection('costLedger')
        .where('userId', '==', userId)
        .where('status', '==', 'APPROVED')
        .limit(100)
        .get(),
      db.collection('costLedger').where('userId', '==', userId).where('status', '==', 'SETTLED').limit(100).get(),
      db.collection('costLedger').where('userId', '==', userId).where('status', '==', 'VOIDED').limit(100).get(),
    ]);
    const tier = budgetTierForEntitlement(entitlement);
    const limits = BUDGET_LIMITS[tier];
    const dailyUsed = Number(dailySnap.data()?.totalCost || 0);
    const monthlyUsed = Number(monthlySnap.data()?.totalCost || 0);
    const pendingHoldCost = pendingSnap.docs.reduce((sum, operation) => {
      const value = Number(operation.data().estimatedCost || 0);
      return Number.isFinite(value) && value > 0 ? sum + value : sum;
    }, 0);
    const sumCost = (snapshot: FirebaseFirestore.QuerySnapshot) => snapshot.docs.reduce((sum, operation) => {
      const value = Number(operation.data().estimatedCost || 0);
      return Number.isFinite(value) && value > 0 ? sum + value : sum;
    }, 0);
    return {
      dailyUsed,
      monthlyUsed,
      dailyRemaining: Math.max(0, limits.daily - dailyUsed),
      monthlyRemaining: Math.max(0, limits.monthly - monthlyUsed),
      monthlyLimit: limits.monthly,
      tier,
      pendingHoldCost,
      pendingHoldCount: pendingSnap.size,
      settledCost: sumCost(settledSnap),
      voidedCost: sumCost(voidedSnap),
    };
  },
);

/**
 * Owner-scoped, cursor-paginated operation receipts for Creative Studio.
 * Pending holds expose their automatic release deadline; settled and voided
 * entries expose finalization state without leaking prompts or metadata.
 */
export const getOperationCostHistory = onCall(
  { ...costCallableSecurityOptions, region: 'us-central1', maxInstances: 20, timeoutSeconds: 30 },
  async (request: CallableRequest<unknown>): Promise<CostOperationHistoryResponse> => {
    const { userId } = await requireCostCallableAdmission(request, 'read-cost-history');
    const data = (request.data || {}) as {
      limit?: unknown;
      cursor?: { timestampMs?: unknown; operationId?: unknown } | null;
    };
    const limit = typeof data.limit === 'number' ? data.limit : 10;
    const cursor = data.cursor
      && typeof data.cursor.timestampMs === 'number'
      && typeof data.cursor.operationId === 'string'
      ? { timestampMs: data.cursor.timestampMs, operationId: data.cursor.operationId }
      : null;
    return getOperationCostHistoryPage(userId, { limit, cursor });
  },
);
