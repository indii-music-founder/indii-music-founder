/**
 * Operation budget: check and reserve spend for an operation, then finalize or claim the reservation.
 */
import * as admin from 'firebase-admin';
import { FieldValue } from 'firebase-admin/firestore';
import { CREDIT_FUNDED_HOURLY_OPERATION_LIMIT, creditBalanceFrom, creditShortfallReason, creditWalletRefs, creditsForCost, readCreditRefundSnapshots, writeCreditCharge, writeCreditRefund } from './creditFunding';
import { planMediaAdjustmentForReservation } from './planMediaLimits';
import { FREE_PLAN_INBOX_COLLECTION, FREE_PLAN_INBOX_TAKEN_REASON, resolveFreePlanInbox } from './freePlanInbox';
import { type AgentStreamLifecycleState, BOARDROOM_DISPATCH_LEASE_TTL_MS, BUDGET_LIMITS, type CheckOperationBudgetParams, type CostEnforcementResponse, type OperationType, RUNAWAY_LIMIT, TEST_CONFIRMATION_THRESHOLD, TEST_MODE_DAILY_LIMIT, USER_CONFIRMATION_THRESHOLD, hourlyOperationLimitForTier, tierAllowsVideo, userLedgerDocument } from './operationCostShared';

/**
 * Core budget-check logic (transport-agnostic).
 *
 * Extracted from the `enforceOperationCost` onCall wrapper so that background
 * triggers (e.g. Firestore onCreate functions like `processRelayCommand`)
 * can reuse the exact same daily/monthly ledger reads, user-tier lookup, the
 * RUNAWAY_LIMIT ($500/month) global kill-switch, and the daily/monthly limit
 * checks — without going through the HTTPS callable layer.
 *
 * Fail-secure: any error reading the ledger or user tier results in the
 * operation being blocked, never allowed.
 */
export async function checkOperationBudget(
  params: CheckOperationBudgetParams,
): Promise<CostEnforcementResponse> {
  const { userId, entitlementTier, estimatedCost, operationType, metadata } = params;
  if (!Number.isFinite(estimatedCost) || estimatedCost < 0) {
    return {
      allowed: false,
      reason: 'Invalid estimated cost.',
      remainingBudget: 0,
      dailyUsed: 0,
      monthlyUsed: 0,
    };
  }

  const timestamp = new Date();
  const isoString = timestamp.toISOString();
  const today = (isoString.split('T')[0] as string) || isoString;
  const month = today.slice(0, 7);
  const hour = isoString.slice(0, 13);
  const isTestMode = metadata?.isTest === true;
  // The caller chose to pay with credits, for example to run a model or size
  // above the plan. A plan that can't pay switches to credits on its own.
  const payWithCredits = metadata?.payWithCredits === true;

  try {
    const db = admin.firestore();
    const dailyRef = db.doc(userLedgerDocument(userId, `daily-${today}`));
    const monthlyRef = db.doc(userLedgerDocument(userId, `monthly-${month}`));
    const hourlyRef = db.doc(userLedgerDocument(userId, `hourly-${hour}`));
    const testLedgerRef = db.doc(userLedgerDocument(userId, `test-${today}`));
    const boardroomLeaseId = typeof metadata?.boardroomDispatchLeaseId === 'string'
      ? metadata.boardroomDispatchLeaseId
      : undefined;
    const boardroomAgentId = typeof metadata?.boardroomAgentId === 'string'
      ? metadata.boardroomAgentId
      : undefined;
    if ((boardroomLeaseId && !boardroomAgentId) || (!boardroomLeaseId && boardroomAgentId)) {
      return {
        allowed: false,
        reason: 'Boardroom reservations require both lease and agent identity.',
        remainingBudget: 0,
        dailyUsed: 0,
        monthlyUsed: 0,
      };
    }
    const boardroomStateRef = boardroomLeaseId
      ? db.doc(`users/${userId}/boardroomDispatchState/current`)
      : undefined;
    const requestedOperationId = params.operationId?.trim();
    if (params.operationId !== undefined && !requestedOperationId) {
      return {
        allowed: false,
        reason: 'Invalid operation id.',
        remainingBudget: 0,
        dailyUsed: 0,
        monthlyUsed: 0,
      };
    }
    const operationId = requestedOperationId
      || `op-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    const operationRef = db.doc(`costLedger/${operationId}`);
    const creditRefs = creditWalletRefs(db, userId);
    // The Free allowance is one per email inbox; look the inbox up only when
    // the Free plan would pay.
    const freePlanInbox = entitlementTier === 'free' && estimatedCost > 0 && !payWithCredits && !isTestMode
      ? await resolveFreePlanInbox(userId)
      : undefined;
    const freePlanInboxRef = freePlanInbox?.ok
      ? db.doc(`${FREE_PLAN_INBOX_COLLECTION}/${freePlanInbox.key}`)
      : undefined;

    return await db.runTransaction(async (tx) => {
      const [dailySnap, monthlySnap, hourlySnap, testSnap, operationSnap, boardroomStateSnap, walletSnap, legacyCreditSnap] = await Promise.all([
        tx.get(dailyRef),
        tx.get(monthlyRef),
        tx.get(hourlyRef),
        isTestMode ? tx.get(testLedgerRef) : Promise.resolve(undefined),
        tx.get(operationRef),
        boardroomStateRef ? tx.get(boardroomStateRef) : Promise.resolve(undefined),
        tx.get(creditRefs.walletRef),
        tx.get(creditRefs.legacyRef),
      ]);
      const freePlanInboxSnap = freePlanInboxRef ? await tx.get(freePlanInboxRef) : undefined;
      const creditBalance = creditBalanceFrom(walletSnap);

      const dailyUsed = dailySnap.exists ? (dailySnap.data()?.totalCost || 0) : 0;
      const monthlyUsed = monthlySnap.exists ? (monthlySnap.data()?.totalCost || 0) : 0;
      const hourlyOps = hourlySnap.exists ? (hourlySnap.data()?.operationCount || 0) : 0;
      const testDailyUsed = testSnap?.exists ? (testSnap.data()?.totalCost || 0) : 0;
      const userTier = entitlementTier;
      const limits = BUDGET_LIMITS[userTier];
      // The global runaway kill-switch never fires below a tier's own monthly
      // budget: founder/enterprise ceilings govern themselves, free/pro stay
      // under the flat $500 guard. (A founder tripping the flat cap at $500
      // while entitled to $10k/month was a live reservation-denial bug.)
      const runawayLimit = Math.max(RUNAWAY_LIMIT, limits.monthly);

      const boardroomState = boardroomStateSnap?.exists ? boardroomStateSnap.data() || {} : {};
      const activeLease = boardroomState.activeLease && typeof boardroomState.activeLease === 'object'
        ? boardroomState.activeLease as Record<string, unknown>
        : undefined;
      const activeLeaseSlots = activeLease?.remainingSlotsByAgent
        && typeof activeLease.remainingSlotsByAgent === 'object'
        ? activeLease.remainingSlotsByAgent as Record<string, unknown>
        : undefined;
      if (boardroomLeaseId) {
        const leaseExpiresAtMs = Number(activeLease?.expiresAtMs);
        const remainingForAgent = Number(activeLeaseSlots?.[boardroomAgentId as string]);
        const sideEffectOwnerAgentId = typeof activeLease?.sideEffectOwnerAgentId === 'string'
          ? activeLease.sideEffectOwnerAgentId
          : undefined;
        const sideEffectReservationId = typeof activeLease?.sideEffectReservationId === 'string'
          ? activeLease.sideEffectReservationId
          : undefined;
        const isBoardroomAgentStream = operationType === 'agent_stream';
        const isBoardroomImage = operationType === 'image';
        if (
          activeLease?.id !== boardroomLeaseId
          || activeLease?.hour !== hour
          || !Number.isFinite(leaseExpiresAtMs)
          || leaseExpiresAtMs <= timestamp.getTime()
          || (!isBoardroomAgentStream && !isBoardroomImage)
          || (isBoardroomAgentStream && (!Number.isInteger(remainingForAgent) || remainingForAgent <= 0))
          || (isBoardroomImage && sideEffectOwnerAgentId !== boardroomAgentId)
          || (isBoardroomImage && sideEffectReservationId && sideEffectReservationId !== operationId)
        ) {
          return {
            allowed: false,
            reason: 'Boardroom dispatch lease is missing, expired, or has no slot for this agent.',
            remainingBudget: Math.max(0, limits.daily - dailyUsed),
            dailyUsed,
            monthlyUsed,
          };
        }
      }

      const writeBoardroomLeaseUse = (): void => {
        if (boardroomLeaseId && boardroomStateRef && activeLease && activeLeaseSlots && boardroomAgentId) {
          const reservationIds = Array.isArray(activeLease.reservationIds)
            ? activeLease.reservationIds.filter((id): id is string => typeof id === 'string')
            : [];
          const isBoardroomImage = operationType === 'image';
          const remainingSlotsByAgent = { ...activeLeaseSlots };
          if (!isBoardroomImage) {
            remainingSlotsByAgent[boardroomAgentId] = Number(remainingSlotsByAgent[boardroomAgentId]) - 1;
          }
          tx.set(boardroomStateRef, {
            activeLease: {
              ...activeLease,
              remainingSlotsByAgent,
              reservationIds: isBoardroomImage ? reservationIds : [...reservationIds, operationId],
              ...(isBoardroomImage ? { sideEffectReservationId: operationId } : {}),
              expiresAtMs: timestamp.getTime() + BOARDROOM_DISPATCH_LEASE_TTL_MS,
            },
            updatedAt: FieldValue.serverTimestamp(),
          }, { merge: true });
        }
      };

      if (operationSnap.exists) {
        const existing = operationSnap.data() || {};
        const sameReservation = existing.userId === userId
          && existing.type === operationType
          && Number(existing.estimatedCost) === estimatedCost;
        if (!sameReservation) {
          return {
            allowed: false,
            reason: 'The operation id is already bound to a different cost reservation.',
            remainingBudget: Math.max(0, limits.daily - dailyUsed),
            dailyUsed,
            monthlyUsed,
          };
        }
        if (existing.status === 'APPROVED' || existing.status === 'SETTLED') {
          return {
            allowed: true,
            remainingBudget: Math.max(0, limits.daily - dailyUsed),
            dailyUsed,
            monthlyUsed,
            operationId,
            fundedBy: existing.fundedBy === 'credits' ? 'credits' : 'plan',
            ...(existing.fundedBy === 'credits' ? { creditsCharged: Number(existing.creditsCharged) || 0, creditBalance } : {}),
          };
        }
        return {
          allowed: false,
          reason: `The cost reservation is already ${String(existing.status || 'invalid')}.`,
          remainingBudget: Math.max(0, limits.daily - dailyUsed),
          dailyUsed,
          monthlyUsed,
        };
      }

      // Reasons the plan can't pay for this operation. Each one falls back to
      // the credit wallet before anyone is refused.
      let planBlockReason: string | undefined;
      let runawayTriggered = false;
      if (userTier === 'founder_own_key' && estimatedCost > 0) {
        planBlockReason = 'Your 12 months of included AI usage as a Founding Owner have ended. Add your own Google AI key or pay with credits to keep generating.';
      } else if (operationType === 'video' && !tierAllowsVideo(userTier)) {
        planBlockReason = 'Video generation is not included in the Free plan. Pay with credits or upgrade to Start or above to make videos.';
      } else if (freePlanInbox && !freePlanInbox.ok) {
        planBlockReason = freePlanInbox.reason;
      } else if (freePlanInboxSnap?.exists && freePlanInboxSnap.data()?.uid !== userId) {
        planBlockReason = FREE_PLAN_INBOX_TAKEN_REASON;
      }

      if (isTestMode && testDailyUsed + estimatedCost > TEST_MODE_DAILY_LIMIT) {
        console.warn('[CostControl] TEST_MODE budget exceeded', {
          userId,
          operationType,
          testDailyUsed,
          estimatedCost,
          limit: TEST_MODE_DAILY_LIMIT,
        });

        return {
          allowed: false,
          requiresConfirmation: true,
          reason: `Testing budget exceeded ($${TEST_MODE_DAILY_LIMIT}/day). Used: $${testDailyUsed.toFixed(2)}, requested: $${estimatedCost.toFixed(2)}. Do you want to proceed and bypass this safety limit?`,
          remainingBudget: Math.max(0, TEST_MODE_DAILY_LIMIT - testDailyUsed),
          dailyUsed: testDailyUsed,
          monthlyUsed,
        };
      }

      if (!planBlockReason && monthlyUsed + estimatedCost > runawayLimit) {
        runawayTriggered = true;
        planBlockReason = `RUNAWAY_PROTECTION: Monthly cost ($${monthlyUsed.toFixed(2)}) + operation ($${estimatedCost.toFixed(2)}) exceeds global limit ($${runawayLimit})`;
      } else if (!planBlockReason && dailyUsed + estimatedCost > limits.daily) {
        console.warn('[CostControl] Daily budget exceeded', {
          userId,
          operationType,
          dailyUsed,
          estimatedCost,
          limit: limits.daily,
        });
        planBlockReason = `Daily budget exceeded. Used: $${dailyUsed.toFixed(2)}/${limits.daily}, requested: $${estimatedCost.toFixed(2)}.`;
      } else if (!planBlockReason && monthlyUsed + estimatedCost > limits.monthly) {
        console.warn('[CostControl] Monthly budget exceeded', {
          userId,
          operationType,
          monthlyUsed,
          estimatedCost,
          limit: limits.monthly,
        });
        planBlockReason = `You've used your plan's AI for this month ($${monthlyUsed.toFixed(2)} of $${limits.monthly}).`;
      }

      const fundWithCredits = estimatedCost > 0 && (payWithCredits || planBlockReason !== undefined);
      const creditsRequired = fundWithCredits ? creditsForCost(estimatedCost) : 0;

      if (planBlockReason && (!fundWithCredits || creditBalance < creditsRequired)) {
        if (runawayTriggered) {
          const incidentRef = db.collection('incidents').doc(`runaway-${Date.now()}`);
          tx.set(incidentRef, {
            type: 'RUNAWAY_KILLED',
            userId,
            operationType,
            projectedCost: monthlyUsed + estimatedCost,
            limit: runawayLimit,
            timestamp: FieldValue.serverTimestamp(),
            action: 'BLOCKED',
            metadata: metadata || {},
          });
          console.warn('[CostControl] RUNAWAY_KILL_SWITCH triggered', {
            userId,
            operationType,
            monthlyUsed,
            estimatedCost,
            limit: runawayLimit,
          });
        }
        return {
          allowed: false,
          reason: creditShortfallReason(planBlockReason, creditsRequired, creditBalance),
          remainingBudget: 0,
          dailyUsed,
          monthlyUsed,
          creditsRequired,
          creditBalance,
          canBuyCredits: true,
        };
      }

      if (fundWithCredits && creditBalance < creditsRequired) {
        return {
          allowed: false,
          reason: creditShortfallReason(undefined, creditsRequired, creditBalance),
          remainingBudget: Math.max(0, limits.daily - dailyUsed),
          dailyUsed,
          monthlyUsed,
          creditsRequired,
          creditBalance,
          canBuyCredits: true,
        };
      }

      // The user chose the plan's version over paying with credits. If the
      // plan can no longer pay (another request used it up meanwhile), refuse
      // rather than fall back to the wallet they declined.
      if (planBlockReason && !payWithCredits && metadata?.planMediaChoice === 'plan') {
        return {
          allowed: false,
          reason: `${planBlockReason} You chose your plan, so no credits were used. Try again to pay with credits.`,
          remainingBudget: 0,
          dailyUsed,
          monthlyUsed,
          creditsRequired,
          creditBalance,
        };
      }

      // A request the plan would cut down to its own model or size is not
      // reserved yet when the caller can ask: the Studio offers to run it as
      // asked with credits, then reserves again with the answer.
      const planAdjustment = fundWithCredits || metadata?.planMediaChoice === 'plan'
        ? null
        : planMediaAdjustmentForReservation(userTier, operationType, metadata);
      if (planAdjustment) {
        return {
          allowed: false,
          reason: `The ${planAdjustment.plan} plan makes this with ${planAdjustment.applied.model} at ${planAdjustment.applied.size}. Credits can make it as asked.`,
          remainingBudget: Math.max(0, limits.daily - dailyUsed),
          dailyUsed,
          monthlyUsed,
          creditsRequired: creditsForCost(estimatedCost),
          creditBalance,
          planAdjustment,
        };
      }

      const hourlyLimit = fundWithCredits
        ? Math.max(hourlyOperationLimitForTier(userTier), CREDIT_FUNDED_HOURLY_OPERATION_LIMIT)
        : hourlyOperationLimitForTier(userTier);
      if (hourlyOps >= hourlyLimit) {
        console.warn('[CostControl] Hourly rate limit exceeded', {
          userId,
          operationType,
          hourlyOps,
          limit: hourlyLimit,
        });

        return {
          allowed: false,
          reason: `Hourly rate limit (${hourlyLimit}/hour) exceeded for ${userTier} tier`,
          remainingBudget: Math.max(0, limits.daily - dailyUsed),
          dailyUsed,
          monthlyUsed,
        };
      }

      if (fundWithCredits) {
        const charge = writeCreditCharge({
          tx,
          db,
          userId,
          operationId,
          operationType,
          credits: creditsRequired,
          refs: creditRefs,
          walletSnap,
          legacySnap: legacyCreditSnap,
        });
        const now = FieldValue.serverTimestamp();
        tx.set(hourlyRef, {
          userId,
          hour,
          totalCost: FieldValue.increment(estimatedCost),
          operationCount: FieldValue.increment(1),
          lastUpdated: now,
        }, { merge: true });
        // Credit-funded work never counts against the plan's daily or monthly
        // AI, so only the hourly rate ledger is held and released.
        tx.set(operationRef, {
          operationId,
          type: operationType,
          userId,
          userTier,
          estimatedCost,
          status: 'APPROVED',
          isTest: isTestMode,
          timestamp: now,
          metadata: metadata || {},
          fundedBy: 'credits',
          creditsCharged: creditsRequired,
          creditTransactionId: charge.transactionId,
          ledgerDocumentIds: { hourly: `hourly-${hour}` },
          ledgerDocumentPaths: { hourly: hourlyRef.path },
        });
        writeBoardroomLeaseUse();
        console.info('[CostControl] Operation approved and paid with credits', {
          operationId,
          userId,
          operationType,
          estimatedCost,
          creditsCharged: creditsRequired,
          planBlocked: planBlockReason !== undefined,
        });
        return {
          allowed: true,
          remainingBudget: Math.max(0, limits.daily - dailyUsed),
          dailyUsed,
          monthlyUsed,
          operationId,
          fundedBy: 'credits',
          creditsCharged: creditsRequired,
          creditBalance: charge.balanceAfter,
        };
      }

      const threshold = isTestMode ? TEST_CONFIRMATION_THRESHOLD : USER_CONFIRMATION_THRESHOLD;
      // Founder (and Scale) accounts are auto-approved below their own
      // budget ceilings: their tier limits ARE the confirmation gate. The
      // per-op $20 prompt otherwise hard-blocks long video renders on the
      // client, which has no confirmation prompt for video.
      const confirmationExempt = userTier === 'founder' || userTier === 'scale';
      if (!confirmationExempt && estimatedCost >= threshold) {
        console.warn(`[CostControl] High cost operation detected ($${estimatedCost}), requesting confirmation`);
        return {
          allowed: false,
          requiresConfirmation: true,
          reason: `This operation will cost $${estimatedCost.toFixed(2)}, which exceeds the automatic approval threshold of $${threshold.toFixed(2)}.`,
          remainingBudget: Math.max(0, limits.daily - dailyUsed),
          dailyUsed,
          monthlyUsed,
        };
      }

      const increment = FieldValue.increment;
      const now = FieldValue.serverTimestamp();

      tx.set(dailyRef, {
        userId,
        date: today,
        totalCost: increment(estimatedCost),
        operationCount: increment(1),
        videoSeconds: dailySnap.exists ? dailySnap.data()?.videoSeconds || 0 : 0,
        imageCount: dailySnap.exists ? dailySnap.data()?.imageCount || 0 : 0,
        lastUpdated: now,
      }, { merge: true });

      tx.set(monthlyRef, {
        userId,
        month,
        totalCost: increment(estimatedCost),
        operationCount: increment(1),
        status: monthlySnap.exists ? monthlySnap.data()?.status || 'ACTIVE' : 'ACTIVE',
        lastUpdated: now,
      }, { merge: true });

      tx.set(hourlyRef, {
        userId,
        hour,
        totalCost: increment(estimatedCost),
        operationCount: increment(1),
        lastUpdated: now,
      }, { merge: true });

      if (isTestMode) {
        tx.set(testLedgerRef, {
          userId,
          date: today,
          totalCost: increment(estimatedCost),
          operationCount: increment(1),
          lastUpdated: now,
        }, { merge: true });
      }

      tx.set(operationRef, {
        operationId,
        type: operationType,
        userId,
        userTier,
        estimatedCost,
        status: 'APPROVED',
        isTest: isTestMode,
        timestamp: now,
        metadata: metadata || {},
        ledgerDocumentIds: {
          daily: `daily-${today}`,
          monthly: `monthly-${month}`,
          hourly: `hourly-${hour}`,
          ...(isTestMode ? { test: `test-${today}` } : {}),
        },
        // Paths make refund/finalization unambiguous now aggregates are
        // owner-scoped. Retain IDs for legacy reservations already in flight.
        ledgerDocumentPaths: {
          daily: dailyRef.path,
          monthly: monthlyRef.path,
          hourly: hourlyRef.path,
          ...(isTestMode ? { test: testLedgerRef.path } : {}),
        },
      });

      writeBoardroomLeaseUse();

      // The first account to spend the Free allowance on an inbox keeps it.
      // Claimed only when the plan actually pays, so a refused request claims nothing.
      if (freePlanInboxRef && freePlanInboxSnap && !freePlanInboxSnap.exists) {
        tx.set(freePlanInboxRef, { uid: userId, claimedAt: now });
      }

      console.info('[CostControl] Operation approved and reserved (server-side)', {
        operationId,
        userId,
        operationType,
        estimatedCost,
        remainingDaily: limits.daily - (dailyUsed + estimatedCost),
        remainingMonthly: limits.monthly - (monthlyUsed + estimatedCost),
      });

      return {
        allowed: true,
        remainingBudget: limits.daily - (dailyUsed + estimatedCost),
        dailyUsed: dailyUsed + estimatedCost,
        monthlyUsed: monthlyUsed + estimatedCost,
        operationId,
      };
    });
  } catch (err) {
    console.error('[CostControl] Enforcement check failed (fail-secure: blocking)', err);

    // FAIL-SECURE: If the budget check fails, block the operation
    return {
      allowed: false,
      reason: 'Cost enforcement system unavailable. Operation blocked for safety.',
      remainingBudget: 0,
      dailyUsed: 0,
      monthlyUsed: 0,
    };
  }
}

export async function finalizeOperationReservation(params: {
  userId: string;
  operationId: string;
  outcome: 'SETTLED' | 'VOIDED';
  jobId?: string;
  expectedType?: OperationType;
}): Promise<void> {
  const db = admin.firestore();
  const operationRef = db.doc(`costLedger/${params.operationId}`);
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(operationRef);
    if (!snapshot.exists) throw new Error(`Missing cost reservation ${params.operationId}`);
    const data = snapshot.data() || {};
    if (data.userId !== params.userId) throw new Error('Cost reservation owner mismatch');
    if (params.expectedType && data.type !== params.expectedType) {
      throw new Error(`Cost reservation type mismatch: expected ${params.expectedType}`);
    }
    if (data.status === params.outcome) return;
    if (data.status !== 'APPROVED' && data.status !== 'CLAIMED') {
      throw new Error(`Cost reservation is already ${data.status}`);
    }
    if (data.status === 'CLAIMED') {
      if (typeof data.claimedJobId !== 'string' || !params.jobId || data.claimedJobId !== params.jobId) {
        throw new Error('Cost reservation claim does not match the finalizing job');
      }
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
    const creditRefundSnapshots = params.outcome === 'VOIDED'
      ? await readCreditRefundSnapshots(tx, db, params.userId, data)
      : undefined;

    tx.update(operationRef, {
      status: params.outcome,
      finalizedAt: FieldValue.serverTimestamp(),
      ...(params.jobId ? { finalizedJobId: params.jobId } : {}),
    });
    if (params.outcome === 'VOIDED') {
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
              [boardroomAgentId]: Number(slots[boardroomAgentId] || 0) + (params.outcome === 'VOIDED' ? 1 : 0),
            },
            reservationIds: reservationIds.filter(id => id !== params.operationId),
          },
          updatedAt: FieldValue.serverTimestamp(),
        }, { merge: true });
      }
    }
  });
}

export async function claimOperationReservation(params: {
  userId: string;
  operationId: string;
  operationType: OperationType;
  claimId: string;
}): Promise<void> {
  if (!params.operationId.trim() || params.operationId.length > 256) throw new Error('Cost reservation id is invalid');
  if (!params.claimId.trim() || params.claimId.length > 256) throw new Error('Cost reservation claim id is invalid');

  const db = admin.firestore();
  const operationRef = db.doc(`costLedger/${params.operationId}`);
  await db.runTransaction(async (tx) => {
    const snapshot = await tx.get(operationRef);
    if (!snapshot.exists) throw new Error(`Missing cost reservation ${params.operationId}`);
    const data = snapshot.data() || {};
    if (data.userId !== params.userId) throw new Error('Cost reservation owner mismatch');
    if (data.type !== params.operationType) throw new Error(`Cost reservation type mismatch: expected ${params.operationType}`);
    if (data.status !== 'APPROVED') throw new Error(`Cost reservation is already ${String(data.status || 'invalid')}`);
    tx.update(operationRef, {
      status: 'CLAIMED',
      claimedJobId: params.claimId,
      claimedAt: FieldValue.serverTimestamp(),
      ...(params.operationType === 'agent_stream' ? {
        agentStreamLifecycleState: 'CLAIMED_NOT_SUBMITTED' satisfies AgentStreamLifecycleState,
        agentStreamLifecycleUpdatedAt: FieldValue.serverTimestamp(),
      } : {}),
    });
  });
}

/**
 * Lower an approved, plan-funded reservation to the price of what will
 * actually run, releasing the difference from every plan ledger it holds.
 * Used when a request above the plan runs at the plan's best model or size,
 * so the plan's AI allowance is charged for what was made, not what was asked.
 * Credit-funded reservations are never lowered here: credits run the request
 * as asked.
 */
export async function reduceOperationReservation(params: {
  userId: string;
  operationId: string;
  expectedType: OperationType;
  newCost: number;
}): Promise<number> {
  if (!Number.isFinite(params.newCost) || params.newCost < 0) {
    throw new Error('Reduced reservation cost is invalid');
  }
  const db = admin.firestore();
  const operationRef = db.doc(`costLedger/${params.operationId}`);
  return db.runTransaction(async (tx) => {
    const snapshot = await tx.get(operationRef);
    if (!snapshot.exists) throw new Error(`Missing cost reservation ${params.operationId}`);
    const data = snapshot.data() || {};
    if (data.userId !== params.userId) throw new Error('Cost reservation owner mismatch');
    if (data.type !== params.expectedType) throw new Error(`Cost reservation type mismatch: expected ${params.expectedType}`);
    if (data.status !== 'APPROVED') throw new Error(`Cost reservation is already ${String(data.status || 'invalid')}`);
    const currentCost = Number(data.estimatedCost);
    if (!Number.isFinite(currentCost) || data.fundedBy === 'credits' || params.newCost >= currentCost) {
      return Number.isFinite(currentCost) ? currentCost : params.newCost;
    }
    const ledgerPaths = data.ledgerDocumentPaths as Record<string, string> | undefined;
    const paths = ledgerPaths ? Object.values(ledgerPaths) : [];
    if (paths.length === 0) throw new Error('Cost reservation cannot be safely reduced');
    const release = currentCost - params.newCost;
    for (const path of paths) {
      tx.set(db.doc(path), {
        totalCost: FieldValue.increment(-release),
        lastUpdated: FieldValue.serverTimestamp(),
      }, { merge: true });
    }
    tx.update(operationRef, {
      estimatedCost: params.newCost,
      reservedCostBeforePlanLimit: currentCost,
      reducedAt: FieldValue.serverTimestamp(),
    });
    return params.newCost;
  });
}
