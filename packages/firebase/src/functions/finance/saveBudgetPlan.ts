import { createHash, randomUUID } from 'node:crypto';

import * as admin from 'firebase-admin';
import { HttpsError, onCall } from 'firebase-functions/v2/https';
import {
    BUDGET_PLAN_SCHEMA_VERSION,
    BudgetPlanDocumentSchema,
    BudgetPlanReleaseIdSchema,
    computeWaterfall,
    ReleaseBudgetInputSchema,
    type BudgetPlanDocument,
} from '@indii/shared';

import { arcjetKey } from '../../config/secrets';
import { validateAppCheckV2 } from '../../middleware/appCheck';
import { protectAuthenticatedApiRequest } from '../security/arcjet';
import { recordDomainEventInTransaction } from '../music/canonicalMusicCatalogStore.js';

/**
 * Saves the owner's pre-release budget for one release (BOS plan §5.2) at
 * users/{uid}/budget_plans/{releaseId}, and records `budget_plan.saved` in
 * the same transaction. The release may not exist in the catalog yet (the
 * plan comes before the release), so the release id is a validated key under
 * the caller's own path and nothing else. A save that changes nothing records
 * nothing. `expectedRevision` refuses a save over a plan that changed since
 * the caller loaded it.
 */

export interface SaveBudgetPlanInput {
    releaseId: unknown;
    releaseTitle?: unknown;
    budget: unknown;
    /** The revision the caller loaded; 0 when it believes there is no plan yet. Omit to overwrite. */
    expectedRevision?: unknown;
}

export interface SaveBudgetPlanResult {
    releaseId: string;
    revision: number;
    changed: boolean;
    summary: BudgetPlanDocument['summary'];
}

const hashBudget = (budget: unknown) => createHash('sha256').update(JSON.stringify(budget)).digest('hex');

function firstIssue(error: { issues: { path: (string | number)[]; message: string }[] }): string {
    const issue = error.issues[0];
    if (!issue) return 'The budget is invalid.';
    return issue.path.length > 0 ? `${issue.path.join('.')}: ${issue.message}` : issue.message;
}

export async function processSaveBudgetPlan(
    userId: string,
    rawInput: SaveBudgetPlanInput,
    firestore: FirebaseFirestore.Firestore = admin.firestore(),
    now: () => Date = () => new Date(),
): Promise<SaveBudgetPlanResult> {
    const releaseId = BudgetPlanReleaseIdSchema.safeParse(rawInput?.releaseId);
    if (!releaseId.success) throw new HttpsError('invalid-argument', 'releaseId is invalid.');
    const rawTitle = rawInput?.releaseTitle;
    if (rawTitle !== undefined && (typeof rawTitle !== 'string' || !rawTitle.trim() || rawTitle.length > 160)) {
        throw new HttpsError('invalid-argument', 'releaseTitle must be 1 to 160 characters.');
    }
    const releaseTitle = typeof rawTitle === 'string' ? rawTitle.trim() : undefined;
    const expected = rawInput?.expectedRevision;
    if (expected !== undefined && (!Number.isSafeInteger(expected) || (expected as number) < 0)) {
        throw new HttpsError('invalid-argument', 'expectedRevision must be a whole number.');
    }
    const budget = ReleaseBudgetInputSchema.safeParse(rawInput?.budget);
    if (!budget.success) throw new HttpsError('invalid-argument', firstIssue(budget.error));

    const result = computeWaterfall(budget.data);
    const summary: BudgetPlanDocument['summary'] = {
        basis: result.basis,
        totalCostMicros: result.totalCostMicros,
        breakEvenStreams: result.breakEvenStreams,
        ...(result.breakEvenBlockedBy ? { breakEvenBlockedBy: result.breakEvenBlockedBy } : {}),
        assumptionCount: result.assumptions.length,
    };
    const contentHash = hashBudget(budget.data);
    const planRef = firestore.collection('users').doc(userId).collection('budget_plans').doc(releaseId.data);

    return firestore.runTransaction(async transaction => {
        const existing = await transaction.get(planRef);
        const current = existing.exists ? BudgetPlanDocumentSchema.safeParse(existing.data()) : null;
        if (current && !current.success) {
            throw new HttpsError('failed-precondition', 'The saved plan for this release failed validation. Nothing was saved.');
        }
        const currentRevision = current?.data.revision ?? 0;
        if (expected !== undefined && expected !== currentRevision) {
            throw new HttpsError('aborted', 'This budget changed since you opened it. Reload it, check the figures, and save again.');
        }
        if (current?.data.contentHash === contentHash && current.data.releaseTitle === releaseTitle) {
            return { releaseId: releaseId.data, revision: currentRevision, changed: false, summary: current.data.summary };
        }

        const nowIso = now().toISOString();
        const revision = currentRevision + 1;
        const plan = BudgetPlanDocumentSchema.parse({
            schemaVersion: BUDGET_PLAN_SCHEMA_VERSION,
            ownerUid: userId,
            releaseId: releaseId.data,
            ...(releaseTitle ? { releaseTitle } : {}),
            revision,
            contentHash,
            budget: budget.data,
            summary,
            createdAt: current?.data.createdAt ?? nowIso,
            updatedAt: nowIso,
        });
        transaction.set(planRef, plan);
        recordDomainEventInTransaction(transaction, firestore, { kind: 'user', id: userId }, {
            schemaVersion: 'music-domain-event.v1',
            eventId: `budget_plan.saved:${releaseId.data}:${revision}`,
            eventType: 'budget_plan.saved',
            subject: { entityId: `budget_plan:${releaseId.data}`, entityType: 'budget_plan' },
            relatedEntities: [],
            occurredAt: nowIso,
            recordedAt: nowIso,
            details: {
                releaseId: releaseId.data,
                revision,
                basis: summary.basis,
                totalCostMicros: summary.totalCostMicros,
                breakEvenStreams: summary.breakEvenStreams,
                assumptionCount: summary.assumptionCount,
                moneyMoved: false,
            },
            provenance: { state: 'USER_DECLARED', sourceType: 'USER', sourceId: 'save_budget_plan', evidence: [], observedAt: nowIso },
        });
        return { releaseId: releaseId.data, revision, changed: true, summary };
    });
}

export const saveBudgetPlan = onCall(
    {
        enforceAppCheck: false,
        timeoutSeconds: 30,
        memory: '512MiB',
        secrets: [arcjetKey],
    },
    async request => {
        validateAppCheckV2(request);
        if (!request.auth || !request.auth.uid) {
            throw new HttpsError('unauthenticated', 'Sign in to save a budget.');
        }
        if (request.auth.token?.firebase?.sign_in_provider === 'anonymous') {
            throw new HttpsError('permission-denied', 'Anonymous accounts may not perform this operation.');
        }
        if (request.auth.token?.email_verified === false) {
            throw new HttpsError('permission-denied', 'Verified email is required.');
        }
        if (request.rawRequest) {
            const protection = await protectAuthenticatedApiRequest(request.rawRequest as never, {
                userId: request.auth.uid,
                policy: 'verified-free',
                operationId: `save-budget-plan:${randomUUID()}`,
            });
            if (!protection.allowed) {
                throw new HttpsError(
                    protection.status === 429 ? 'resource-exhausted' : protection.status === 403 ? 'permission-denied' : 'unavailable',
                    protection.message,
                );
            }
        }
        return processSaveBudgetPlan(request.auth.uid, request.data as SaveBudgetPlanInput);
    }
);
