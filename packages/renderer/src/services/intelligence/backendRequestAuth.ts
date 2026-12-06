/**
 * Auth and cost reservation for backend generation requests: the ID-token and
 * App Check headers, and the agent_stream cost reservation (and its void).
 */
import { getToken as getAppCheckToken } from 'firebase/app-check';
import { httpsCallable } from 'firebase/functions';
import { appCheck, getAppCheck, auth, functions } from '@/services/firebase';
import { AppErrorCode, AppException } from '@/shared/types/errors';
import { CostControlService } from '@/services/billing/CostControlService';
import { logger } from '@/utils/logger';
import type { GenerateContentOptions } from '@/shared/types/ai.dto';

export async function backendRequestHeaders(): Promise<Record<string, string>> {
    const currentUser = auth.currentUser;
    if (!currentUser) throw new AppException(AppErrorCode.UNAUTHORIZED, 'User must be authenticated for this request.', { retryable: false });
    const getIdToken = currentUser.getIdToken;
    if (typeof getIdToken !== 'function' && import.meta.env.MODE !== 'test') {
        throw new AppException(AppErrorCode.UNAUTHORIZED, 'Authenticated user is missing an ID token provider.', { retryable: false });
    }
    const headers: Record<string, string> = {
        'content-type': 'application/json',
        authorization: `Bearer ${typeof getIdToken === 'function' ? await getIdToken.call(currentUser) : 'test-token'}`,
    };
    const activeAppCheck = appCheck || getAppCheck();
    if (!activeAppCheck) {
        if (import.meta.env.MODE === 'test') return { ...headers, 'x-firebase-appcheck': 'test-app-check-token' };
        // Soft-fail: let the backend's ENFORCE_APP_CHECK flag decide.
        // A placeholder or missing App Check key (e.g. local build deployed
        // to production) should not client-side block authenticated users.
        logger.warn('[FirebaseIntelligenceService] App Check unavailable — request will proceed with auth-only headers. Backend enforcement may reject it.');
        return headers;
    }
    try {
        let tokenResult = await getAppCheckToken(activeAppCheck, false);
        if (!tokenResult?.token) {
            tokenResult = await getAppCheckToken(activeAppCheck, true);
        }
        headers['x-firebase-appcheck'] = tokenResult.token;
    } catch (error: unknown) {
        // Soft-fail: log and proceed without App Check header
        logger.warn('[FirebaseIntelligenceService] App Check token retrieval failed — proceeding without App Check header.', error instanceof Error ? error.message : String(error));
    }
    return headers;
}

export async function voidAgentStreamReservation(operationId: string): Promise<void> {
    if (!functions) throw new Error('Firebase Functions us-central1 client is unavailable.');
    await httpsCallable<{ operationId: string }, { voided: true }>(functions, 'voidAgentStreamCostReservation')({ operationId });
}

export async function reserveAgentStreamCost(userId: string, model: string, streaming: boolean, estimatedCost: number, options?: GenerateContentOptions): Promise<string> {
    const costCheck = await CostControlService.checkAndReserve({
        operationType: 'agent_stream',
        estimatedCost,
        userId,
        metadata: {
            model,
            streaming,
            ...(options?.boardroomDispatchLeaseId && options.boardroomAgentId ? {
                boardroomDispatchLeaseId: options.boardroomDispatchLeaseId,
                boardroomAgentId: options.boardroomAgentId,
            } : {}),
        },
    });
    if (!costCheck.allowed) {
        const unavailable = costCheck.reason?.includes('unavailable') || costCheck.reason?.includes('permission/auth check failed');
        throw new AppException(unavailable ? AppErrorCode.INTERNAL_ERROR : AppErrorCode.QUOTA_EXCEEDED,
            unavailable ? 'Intelligence service temporarily unavailable' : costCheck.reason || 'Budget limit reached');
    }
    if (!costCheck.operationId) {
        throw new AppException(AppErrorCode.INTERNAL_ERROR, 'Cost ledger approved the request without a durable reservation id.');
    }
    return costCheck.operationId;
}
