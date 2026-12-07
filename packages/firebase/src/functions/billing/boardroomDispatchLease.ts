/**
 * Boardroom dispatch lease: plan a boardroom turn's agent streams under one lease, and complete it.
 */
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { randomUUID } from 'node:crypto';
import { type BudgetTier } from '../auth/entitlements';
import { BOARDROOM_DISPATCH_LEASE_TTL_MS, BOARDROOM_MAX_ITERATIONS_PER_AGENT, type BoardroomDispatchPlan, MAX_BOARDROOM_AGENTS_PER_TURN, boardroomContinuationReserveForTier, hourlyOperationLimitForTier, userLedgerDocument } from './operationCostShared';

export async function buildBoardroomDispatchPlan(params: {
  userId: string;
  entitlementTier: BudgetTier;
  agentIds: string[];
  now?: Date;
  leaseId?: string;
}): Promise<BoardroomDispatchPlan> {
  const timestamp = params.now ?? new Date();
  const leaseId = params.leaseId ?? randomUUID();
  const hour = timestamp.toISOString().slice(0, 13);
  const hourlyLimit = hourlyOperationLimitForTier(params.entitlementTier);
  const continuationReserve = boardroomContinuationReserveForTier(params.entitlementTier);
  const db = admin.firestore();
  const hourlyRef = db.doc(userLedgerDocument(params.userId, `hourly-${hour}`));
  const continuationRef = db.doc(`users/${params.userId}/boardroomDispatchState/current`);
  return db.runTransaction(async (tx) => {
    const [hourlySnapshot, continuationSnapshot] = await Promise.all([
      tx.get(hourlyRef),
      tx.get(continuationRef),
    ]);
    const hourlyOperationsUsed = hourlySnapshot.exists
      ? Math.max(0, Number(hourlySnapshot.data()?.operationCount) || 0)
      : 0;
    const continuationData = continuationSnapshot.exists ? continuationSnapshot.data() || {} : {};
    const activeLease = continuationData.activeLease && typeof continuationData.activeLease === 'object'
      ? continuationData.activeLease as Record<string, unknown>
      : undefined;
    const activeLeaseExpiresAtMs = Number(activeLease?.expiresAtMs);
    const activeLeaseSlots = activeLease?.remainingSlotsByAgent
      && typeof activeLease.remainingSlotsByAgent === 'object'
      ? activeLease.remainingSlotsByAgent as Record<string, unknown>
      : {};
    const activeLeaseStillOwnsCapacity = typeof activeLease?.id === 'string'
      && Number.isFinite(activeLeaseExpiresAtMs)
      && activeLeaseExpiresAtMs > timestamp.getTime();
    if (activeLeaseStillOwnsCapacity) {
      const activeContinuationId = typeof continuationData.nextContinuationAgentId === 'string'
        ? continuationData.nextContinuationAgentId
        : undefined;
      const activeContinuationIndex = activeContinuationId
        ? params.agentIds.indexOf(activeContinuationId)
        : -1;
      const deferredAgentIds = activeContinuationIndex > 0
        ? [...params.agentIds.slice(activeContinuationIndex), ...params.agentIds.slice(0, activeContinuationIndex)]
        : [...params.agentIds];
      const nextContinuationAgentId = deferredAgentIds[0] ?? null;
      return {
        type: 'BOARDROOM_DISPATCH_PLAN',
        code: 'BOARDROOM_DISPATCH_ACTIVE_TURN',
        executedAgentIds: [],
        deferredAgentIds,
        maxIterationsPerAgent: BOARDROOM_MAX_ITERATIONS_PER_AGENT,
        hourlyOperationsUsed,
        hourlyOperationLimit: Number.isFinite(hourlyLimit) ? hourlyLimit : null,
        continuationReserve,
        nextContinuationAgentId,
        leaseId: null,
        leaseExpiresAtMs: activeLeaseExpiresAtMs,
        sideEffectOwnerAgentId: null,
      };
    }

    const expiredLeaseAgentId = Array.isArray(activeLease?.executedAgentIds)
      ? activeLease.executedAgentIds.find(agentId => (
        typeof agentId === 'string'
        && params.agentIds.includes(agentId)
        && Number(activeLeaseSlots[agentId]) > 0
      ))
      : undefined;
    const continuationAgentId = expiredLeaseAgentId
      || continuationData.nextContinuationAgentId;
    const continuationIndex = typeof continuationAgentId === 'string'
      ? params.agentIds.indexOf(continuationAgentId)
      : -1;
    const continuationOrderedAgentIds = continuationIndex > 0
      ? [...params.agentIds.slice(continuationIndex), ...params.agentIds.slice(0, continuationIndex)]
      : [...params.agentIds];
    const preferredOwnerAgentId = params.agentIds.includes('generalist')
      ? 'generalist'
      : continuationOrderedAgentIds[0];
    const orderedAgentIds = preferredOwnerAgentId
      ? [preferredOwnerAgentId, ...continuationOrderedAgentIds.filter(agentId => agentId !== preferredOwnerAgentId)]
      : continuationOrderedAgentIds;
    const availableCalls = Number.isFinite(hourlyLimit)
      ? Math.max(0, hourlyLimit - hourlyOperationsUsed - continuationReserve)
      : Number.POSITIVE_INFINITY;
    const affordableAgents = Number.isFinite(availableCalls)
      ? Math.floor(availableCalls / BOARDROOM_MAX_ITERATIONS_PER_AGENT)
      : MAX_BOARDROOM_AGENTS_PER_TURN;
    const executeCount = Math.min(
      orderedAgentIds.length,
      MAX_BOARDROOM_AGENTS_PER_TURN,
      affordableAgents,
    );
    const executedAgentIds = orderedAgentIds.slice(0, executeCount);
    const deferredAgentIds = orderedAgentIds.slice(executeCount);
    const nextContinuationAgentId = deferredAgentIds[0] ?? null;
    const leaseExpiresAtMs = executedAgentIds.length > 0
      ? timestamp.getTime() + BOARDROOM_DISPATCH_LEASE_TTL_MS
      : null;
    tx.set(continuationRef, {
      userId: params.userId,
      nextContinuationAgentId,
      lastPlannedHour: hour,
      activeLease: executedAgentIds.length > 0 ? {
        id: leaseId,
        hour,
        executedAgentIds,
        remainingSlotsByAgent: Object.fromEntries(
          executedAgentIds.map(agentId => [agentId, BOARDROOM_MAX_ITERATIONS_PER_AGENT]),
        ),
        reservationIds: [],
        sideEffectOwnerAgentId: executedAgentIds[0] ?? null,
        sideEffectReservationId: null,
        createdAtMs: timestamp.getTime(),
        expiresAtMs: leaseExpiresAtMs,
      } : null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
    return {
      type: 'BOARDROOM_DISPATCH_PLAN',
      code: executedAgentIds.length > 0
        ? 'BOARDROOM_DISPATCH_READY'
        : 'BOARDROOM_DISPATCH_BUDGET_EXHAUSTED',
      executedAgentIds,
      deferredAgentIds,
      maxIterationsPerAgent: BOARDROOM_MAX_ITERATIONS_PER_AGENT,
      hourlyOperationsUsed,
      hourlyOperationLimit: Number.isFinite(hourlyLimit) ? hourlyLimit : null,
      continuationReserve,
      nextContinuationAgentId,
      leaseId: executedAgentIds.length > 0 ? leaseId : null,
      leaseExpiresAtMs,
      sideEffectOwnerAgentId: executedAgentIds[0] ?? null,
    };
  });
}

export async function completeBoardroomDispatchLease(params: {
  userId: string;
  leaseId: string;
  abandoned?: boolean;
}): Promise<void> {
  const db = admin.firestore();
  const stateRef = db.doc(`users/${params.userId}/boardroomDispatchState/current`);
  await db.runTransaction(async tx => {
    const snapshot = await tx.get(stateRef);
    if (!snapshot.exists) return;
    const data = snapshot.data() || {};
    const activeLease = data.activeLease && typeof data.activeLease === 'object'
      ? data.activeLease as Record<string, unknown>
      : undefined;
    if (!activeLease) return;
    if (activeLease.id !== params.leaseId) {
      throw new Error('Boardroom dispatch lease does not match the active owner lease.');
    }
    const reservationIds = Array.isArray(activeLease.reservationIds)
      ? activeLease.reservationIds.filter((id): id is string => typeof id === 'string')
      : [];
    if (reservationIds.length > 0) {
      throw new Error('Boardroom dispatch still has active model work.');
    }
    const executedAgentIds = Array.isArray(activeLease.executedAgentIds)
      ? activeLease.executedAgentIds.filter((id): id is string => typeof id === 'string')
      : [];
    const remainingSlotsByAgent = activeLease.remainingSlotsByAgent
      && typeof activeLease.remainingSlotsByAgent === 'object'
      ? activeLease.remainingSlotsByAgent as Record<string, unknown>
      : {};
    if (!params.abandoned && executedAgentIds.some(agentId => Number(remainingSlotsByAgent[agentId]) >= BOARDROOM_MAX_ITERATIONS_PER_AGENT)) {
      throw new Error('Boardroom dispatch cannot complete before every planned agent starts.');
    }
    const sideEffectReservationId = typeof activeLease.sideEffectReservationId === 'string'
      ? activeLease.sideEffectReservationId
      : undefined;
    if (sideEffectReservationId) {
      const sideEffectReservation = await tx.get(db.doc(`costLedger/${sideEffectReservationId}`));
      const status = sideEffectReservation.exists ? sideEffectReservation.data()?.status : undefined;
      if (status !== 'SETTLED' && status !== 'VOIDED') {
        throw new Error('Boardroom generation work is not terminal.');
      }
    }
    tx.set(stateRef, {
      activeLease: null,
      updatedAt: FieldValue.serverTimestamp(),
    }, { merge: true });
  });
}
