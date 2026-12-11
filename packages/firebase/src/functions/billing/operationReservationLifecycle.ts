/**
 * Operation reservation lifecycle: agent stream reservation transitions and terminal settlement,
 * and the sweeps that expire stale reservations and reconcile stale claimed video and agent
 * stream reservations.
 */
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { type AgentStreamLifecycleState, type AgentStreamTerminalState, RESERVATION_TTL_MS } from './operationCostShared';
import { finalizeOperationReservation } from './operationBudget';
import { readCreditRefundSnapshots, writeCreditRefund } from './creditFunding';

const AGENT_STREAM_TRANSITIONS: Record<AgentStreamLifecycleState, ReadonlySet<AgentStreamLifecycleState>> = {
  CLAIMED_NOT_SUBMITTED: new Set(['PROVIDER_SUBMITTING', 'PRE_SUBMISSION_FAILED', 'PRE_SUBMISSION_CANCELLED']),
  PROVIDER_SUBMITTING: new Set(['COMPLETED', 'PROVIDER_FAILED', 'PROVIDER_CANCELLED', 'PRE_SUBMISSION_FAILED', 'PRE_SUBMISSION_CANCELLED']),
  PRE_SUBMISSION_FAILED: new Set(),
  PRE_SUBMISSION_CANCELLED: new Set(),
  PROVIDER_FAILED: new Set(),
  PROVIDER_CANCELLED: new Set(),
  COMPLETED: new Set(),
};

/**
 * Records only the durable provider-submission intent. Terminal lifecycle
 * states are deliberately unavailable here; they must use the atomic terminal
 * helper that couples lifecycle evidence to its financial outcome.
 */
export async function recordAgentStreamReservationLifecycle(params: {
  userId: string;
  operationId: string;
  claimId: string;
  state: 'PROVIDER_SUBMITTING';
}): Promise<void> {
  const db = admin.firestore();
  const operationRef = db.doc(`costLedger/${params.operationId}`);
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(operationRef);
    if (!snapshot.exists) throw new Error(`Missing cost reservation ${params.operationId}`);
    const data = snapshot.data() || {};
    if (data.userId !== params.userId) throw new Error('Cost reservation owner mismatch');
    if (data.type !== 'agent_stream') throw new Error('Cost reservation type mismatch: expected agent_stream');
    if (data.status !== 'CLAIMED') throw new Error(`Cost reservation is already ${String(data.status || 'invalid')}`);
    if (data.claimedJobId !== params.claimId) throw new Error('Cost reservation claim does not match the lifecycle writer');

    const current = data.agentStreamLifecycleState as AgentStreamLifecycleState | undefined;
    if (current === params.state) return;
    if (!current || !AGENT_STREAM_TRANSITIONS[current]?.has(params.state)) {
      throw new Error(`Invalid agent-stream lifecycle transition ${String(current || 'missing')} -> ${params.state}`);
    }

    tx.update(operationRef, {
      agentStreamLifecycleState: params.state,
      agentStreamLifecycleUpdatedAt: FieldValue.serverTimestamp(),
    });
  });
}

function agentStreamFinancialOutcome(state: AgentStreamTerminalState): 'SETTLED' | 'VOIDED' {
  return state === 'PRE_SUBMISSION_FAILED' || state === 'PRE_SUBMISSION_CANCELLED'
    ? 'VOIDED'
    : 'SETTLED';
}

/**
 * Atomically persists the authoritative terminal provider state and its only
 * valid financial outcome. Callers cannot independently choose SETTLED versus
 * VOIDED, so a submitted/possibly-billed request can never be refunded by a
 * generic error path.
 */
export async function finalizeAgentStreamReservationTerminal(params: {
  userId: string;
  operationId: string;
  claimId: string;
  state: AgentStreamTerminalState;
}): Promise<void> {
  const outcome = agentStreamFinancialOutcome(params.state);
  const db = admin.firestore();
  const operationRef = db.doc(`costLedger/${params.operationId}`);
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(operationRef);
    if (!snapshot.exists) throw new Error(`Missing cost reservation ${params.operationId}`);
    const data = snapshot.data() || {};
    if (data.userId !== params.userId) throw new Error('Cost reservation owner mismatch');
    if (data.type !== 'agent_stream') throw new Error('Cost reservation type mismatch: expected agent_stream');
    if (data.claimedJobId !== params.claimId) throw new Error('Cost reservation claim does not match the finalizing job');
    if (data.status === outcome && data.agentStreamLifecycleState === params.state) return;
    if (data.status !== 'CLAIMED') throw new Error(`Cost reservation is already ${String(data.status || 'invalid')}`);

    const current = data.agentStreamLifecycleState as AgentStreamLifecycleState | undefined;
    if (current !== params.state && (!current || !AGENT_STREAM_TRANSITIONS[current]?.has(params.state))) {
      throw new Error(`Invalid agent-stream lifecycle transition ${String(current || 'missing')} -> ${params.state}`);
    }

    const metadata = data.metadata && typeof data.metadata === 'object'
      ? data.metadata as Record<string, unknown>
      : undefined;
    const leaseId = typeof metadata?.boardroomDispatchLeaseId === 'string'
      ? metadata.boardroomDispatchLeaseId
      : undefined;
    const boardroomAgentId = typeof metadata?.boardroomAgentId === 'string'
      ? metadata.boardroomAgentId
      : undefined;
    const boardroomStateRef = leaseId && boardroomAgentId
      ? db.doc(`users/${params.userId}/boardroomDispatchState/current`)
      : undefined;
    const boardroomStateSnapshot = boardroomStateRef ? await tx.get(boardroomStateRef) : undefined;
    const creditRefundSnapshots = outcome === 'VOIDED'
      ? await readCreditRefundSnapshots(tx, db, params.userId, data)
      : undefined;

    tx.update(operationRef, {
      status: outcome,
      agentStreamLifecycleState: params.state,
      agentStreamLifecycleUpdatedAt: FieldValue.serverTimestamp(),
      finalizedAt: FieldValue.serverTimestamp(),
      finalizedJobId: params.claimId,
    });
    if (outcome === 'VOIDED') {
      const cost = Number(data.estimatedCost);
      const ledgerPaths = data.ledgerDocumentPaths as Record<string, string> | undefined;
      const legacyLedgerIds = data.ledgerDocumentIds as Record<string, string> | undefined;
      const paths = ledgerPaths
        ? Object.values(ledgerPaths)
        : legacyLedgerIds ? Object.values(legacyLedgerIds).map(id => `costLedger/${id}`) : [];
      if (!Number.isFinite(cost) || cost < 0 || paths.length === 0) {
        throw new Error('Cost reservation cannot be safely released');
      }
      for (const path of paths) {
        tx.set(db.doc(path), {
          totalCost: FieldValue.increment(-cost),
          operationCount: FieldValue.increment(-1),
          lastUpdated: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
      writeCreditRefund({
        tx,
        db,
        userId: params.userId,
        operationId: params.operationId,
        reservation: data,
        snapshots: creditRefundSnapshots,
      });
    }
    if (boardroomStateRef && boardroomStateSnapshot?.exists && leaseId && boardroomAgentId) {
      const state = boardroomStateSnapshot.data() || {};
      const activeLease = state.activeLease && typeof state.activeLease === 'object'
        ? state.activeLease as Record<string, unknown>
        : undefined;
      const slots = activeLease?.remainingSlotsByAgent && typeof activeLease.remainingSlotsByAgent === 'object'
        ? activeLease.remainingSlotsByAgent as Record<string, unknown>
        : undefined;
      const reservationIds = Array.isArray(activeLease?.reservationIds)
        ? activeLease.reservationIds.filter((id): id is string => typeof id === 'string')
        : [];
      if (activeLease?.id === leaseId && slots && reservationIds.includes(params.operationId)) {
        tx.set(boardroomStateRef, {
          activeLease: {
            ...activeLease,
            remainingSlotsByAgent: {
              ...slots,
              [boardroomAgentId]: Number(slots[boardroomAgentId] || 0) + (outcome === 'VOIDED' ? 1 : 0),
            },
            reservationIds: reservationIds.filter(id => id !== params.operationId),
          },
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
    }
  });
}

/**
 * Reconciles abandoned provisional holds. A gateway settlement/void is still
 * authoritative; this is only the bounded recovery path for clients that die
 * after reserving but before submitting a job.
 */
export async function expireStaleOperationReservations(
  now = new Date(),
  finalize: typeof finalizeOperationReservation = finalizeOperationReservation,
): Promise<number> {
  const db = admin.firestore();
  const cutoff = admin.firestore.Timestamp.fromMillis(now.getTime() - RESERVATION_TTL_MS);
  const stale = await db.collection('costLedger')
    .where('status', '==', 'APPROVED')
    .where('timestamp', '<=', cutoff)
    .orderBy('timestamp', 'asc')
    .limit(100)
    .get();

  let expired = 0;
  for (const operation of stale.docs) {
    const data = operation.data();
    const userId = typeof data.userId === 'string' ? data.userId : null;
    if (!userId) {
      console.error('[CostControl] Cannot expire malformed reservation', operation.id);
      continue;
    }
    try {
      const metadata = data.metadata && typeof data.metadata === 'object'
        ? data.metadata as Record<string, unknown>
        : undefined;
      const jobId = typeof metadata?.jobId === 'string' ? metadata.jobId : undefined;
      const videoSessionId = typeof metadata?.videoSessionId === 'string'
        ? metadata.videoSessionId
        : undefined;
      let outcome: 'SETTLED' | 'VOIDED' = 'VOIDED';
      if (videoSessionId) {
        const sessionSnapshot = await db.doc(`videoSessions/${videoSessionId}`).get();
        const status = sessionSnapshot.exists ? sessionSnapshot.data()?.status : undefined;
        if (status === 'completed') {
          outcome = 'SETTLED';
        } else if (status !== 'failed' && status !== 'cancelled' && sessionSnapshot.exists) {
          // Long uploads and proxy work can legitimately outlive the generic
          // 15-minute hold TTL. Their durable session plus retention cleanup
          // is the authoritative lifecycle, so do not refund active work.
          continue;
        }
      } else if (jobId) {
        const jobSnapshot = await db.doc(`creative_jobs/${jobId}`).get();
        if (jobSnapshot.exists && jobSnapshot.data()?.status === 'completed') {
          outcome = 'SETTLED';
        } else if (!jobSnapshot.exists) {
          // Long-form video jobs (`triggerLongFormVideoJob`) and stitch
          // renders (`renderVideo`) track their job exclusively in
          // `videoJobs`, not `creative_jobs`. Multi-segment generation and
          // master-audio stitching legitimately outlive the generic 15-minute
          // hold TTL (segment polling alone can run 30+ minutes). Treating the
          // missing creative_jobs doc as "no work happened" refunded the hold
          // mid-flight; the worker's later SETTLED finalize then threw
          // "already VOIDED", failing the stitch step and eventually
          // overwriting a completed render with `failed` in a retry loop.
          const videoJobSnapshot = await db.doc(`videoJobs/${jobId}`).get();
          if (videoJobSnapshot.exists) {
            const videoStatus = videoJobSnapshot.data()?.status;
            if (videoStatus === 'completed') {
              outcome = 'SETTLED';
            } else if (videoStatus === 'failed' || videoStatus === 'cancelled') {
              outcome = 'VOIDED';
            } else {
              // queued/processing/stitching: the worker owns this lifecycle
              // and finalizes the hold itself. Never refund active work.
              continue;
            }
          }
        }
      }
      await finalize({ userId, operationId: operation.id, outcome });
      expired += 1;
    } catch (error) {
      // Another gateway/scheduler may have finalized it first. The transactional
      // finalizer is idempotent for an identical outcome and prevents double refunds.
      console.warn('[CostControl] Reservation expiry reconciliation skipped', operation.id, error);
    }
  }
  return expired;
}

/**
 * Reconciles stale video reservations that have already been atomically claimed
 * by an authoritative job. Claimed work is never refunded merely because it is
 * old: only durable evidence that the provider was not called permits a void.
 */
export async function reconcileStaleClaimedVideoReservations(
  now = new Date(),
  finalize: typeof finalizeOperationReservation = finalizeOperationReservation,
): Promise<number> {
  const db = admin.firestore();
  const cutoff = admin.firestore.Timestamp.fromMillis(now.getTime() - RESERVATION_TTL_MS);
  const stale = await db.collection('costLedger')
    .where('status', '==', 'CLAIMED')
    .where('type', '==', 'video')
    .where('timestamp', '<=', cutoff)
    .orderBy('timestamp', 'asc')
    .limit(100)
    .get();

  let reconciled = 0;
  for (const operation of stale.docs) {
    const data = operation.data();
    const userId = typeof data.userId === 'string' ? data.userId : null;
    const jobId = typeof data.claimedJobId === 'string' ? data.claimedJobId : null;
    if (!userId || !jobId) {
      console.error('[CostControl] Cannot reconcile malformed claimed video reservation', operation.id);
      continue;
    }

    try {
      const jobSnapshot = await db.doc(`videoJobs/${jobId}`).get();
      if (!jobSnapshot.exists) {
        // A claim without its transactionally-created job is inconsistent and
        // requires operator review. Never turn absence of evidence into a refund.
        console.error('[CostControl] Claimed video reservation has no authoritative job', operation.id, jobId);
        continue;
      }
      const job = jobSnapshot.data() || {};
      if (
        job.userId !== userId
        || job.costReservationId !== operation.id
        || job.workerVersion !== 'gateway-video-v3'
      ) {
        console.error('[CostControl] Claimed video reservation does not match its authoritative job', operation.id, jobId);
        continue;
      }

      const hasDurableResult = typeof job.resultUri === 'string' && job.resultUri.startsWith('gs://');
      if (
        job.status === 'completed'
        || (job.providerSubmissionState === 'succeeded_pending_settlement' && hasDurableResult)
      ) {
        await finalize({ userId, operationId: operation.id, outcome: 'SETTLED', jobId });
        reconciled += 1;
        continue;
      }

      if (
        (job.status === 'failed' || job.status === 'cancelled')
        && job.providerSubmissionState === 'not_submitted'
      ) {
        await finalize({ userId, operationId: operation.id, outcome: 'VOIDED', jobId });
        reconciled += 1;
      } else if (
        (job.status === 'failed' || job.status === 'cancelled')
        && job.providerSubmissionState === 'ambiguous_or_failed'
        && job.reconciliationRequired === true
      ) {
        // The gateway recorded an attempted provider submission it could not
        // resolve before dying. Fail closed financially: the submission may
        // still have been billed, so settle rather than refund.
        await finalize({ userId, operationId: operation.id, outcome: 'SETTLED', jobId });
        reconciled += 1;
      }
      // queued, processing, or ambiguous outcomes without a reconciliation
      // flag remain CLAIMED. A later scheduler pass can settle them when
      // durable evidence appears.
    } catch (error) {
      console.warn('[CostControl] Claimed video reservation reconciliation skipped', operation.id, error);
    }
  }
  return reconciled;
}

export async function reconcileStaleClaimedAgentStreamReservations(
  now = new Date(),
  finalize: typeof finalizeOperationReservation = finalizeOperationReservation,
): Promise<number> {
  const db = admin.firestore();
  const cutoff = admin.firestore.Timestamp.fromMillis(now.getTime() - RESERVATION_TTL_MS);
  const stale = await db.collection('costLedger')
    .where('status', '==', 'CLAIMED')
    .where('type', '==', 'agent_stream')
    .where('claimedAt', '<=', cutoff)
    .orderBy('claimedAt', 'asc')
    .limit(100)
    .get();
  let reconciled = 0;
  for (const operation of stale.docs) {
    const data = operation.data();
    const userId = typeof data.userId === 'string' ? data.userId : null;
    const claimId = typeof data.claimedJobId === 'string' ? data.claimedJobId : null;
    if (!userId || !claimId) {
      console.error('[CostControl] Cannot reconcile malformed claimed agent-stream reservation', operation.id);
      continue;
    }
    try {
      const lifecycleState = data.agentStreamLifecycleState as AgentStreamLifecycleState | undefined;
      if (
        lifecycleState === 'COMPLETED'
        || lifecycleState === 'PROVIDER_FAILED'
        || lifecycleState === 'PROVIDER_CANCELLED'
      ) {
        await finalize({ userId, operationId: operation.id, outcome: 'SETTLED', jobId: claimId, expectedType: 'agent_stream' });
        reconciled += 1;
      } else if (
        lifecycleState === 'CLAIMED_NOT_SUBMITTED'
        || lifecycleState === 'PRE_SUBMISSION_FAILED'
        || lifecycleState === 'PRE_SUBMISSION_CANCELLED'
      ) {
        await finalize({ userId, operationId: operation.id, outcome: 'VOIDED', jobId: claimId, expectedType: 'agent_stream' });
        reconciled += 1;
      } else if (lifecycleState !== 'PROVIDER_SUBMITTING') {
        console.error('[CostControl] Claimed agent-stream reservation lacks authoritative lifecycle evidence', operation.id);
      }
      // PROVIDER_SUBMITTING may represent paid work. Age alone is never
      // evidence for a refund. CLAIMED_NOT_SUBMITTED is safe only because the
      // gateway records it transactionally before any provider call and this
      // query's 15-minute cutoff exceeds the gateway's five-minute lifetime.
    } catch (error) {
      console.warn('[CostControl] Claimed agent-stream reconciliation skipped', operation.id, error);
    }
  }
  return reconciled;
}
