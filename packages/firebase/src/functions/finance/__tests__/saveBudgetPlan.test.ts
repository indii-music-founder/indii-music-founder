import { describe, expect, it, vi } from 'vitest';

vi.mock('firebase-admin', () => ({ firestore: vi.fn() }));
vi.mock('../../../config/secrets', () => ({ arcjetKey: {} }));
vi.mock('../../../middleware/appCheck', () => ({ validateAppCheckV2: vi.fn() }));
vi.mock('../../security/arcjet', () => ({ protectAuthenticatedApiRequest: vi.fn() }));

import { BudgetPlanDocumentSchema, type ReleaseBudgetInput } from '@indii/shared';
import { processSaveBudgetPlan } from '../saveBudgetPlan';
import { createFakeFirestore } from '../payouts/__tests__/fakeFirestore';

const OWNER = 'owner_uid_1';
const PLAN = `users/${OWNER}/budget_plans/rel_1`;
const EVENTS = `users/${OWNER}/musicCatalogEvents`;
const clock = (iso: string) => () => new Date(iso);

function budget(overrides: Partial<ReleaseBudgetInput> = {}): ReleaseBudgetInput {
    return {
        costs: [
            { category: 'mastering', amountMicros: 400_000_000, source: 'quoted' },
            { category: 'ads_meta', amountMicros: 600_000_000, source: 'user_estimate' },
        ],
        revenue: { perStreamMicros: 4_000, source: 'user_estimate', assumptionLabel: 'Spotify, my guess' },
        recoupment: { recoupFrom: 'owner_share' },
        recipients: [
            { key: OWNER, label: 'You', role: 'owner', shareBasisUnits: 600_000 },
            { key: 'collab', label: 'Dana', role: 'collaborator', shareBasisUnits: 400_000 },
        ],
        ...overrides,
    };
}

const eventsIn = (docs: Map<string, Record<string, unknown>>) =>
    [...docs.entries()].filter(([path]) => path.startsWith(`${EVENTS}/`)).map(([, data]) => data);

describe('processSaveBudgetPlan', () => {
    it('saves a valid plan with its summary and records budget_plan.saved in the same commit', async () => {
        const { firestore, docs, commits } = createFakeFirestore();
        const result = await processSaveBudgetPlan(OWNER, { releaseId: 'rel_1', releaseTitle: ' Night Drive ', budget: budget() }, firestore, clock('2026-12-04T10:00:00.000Z'));

        expect(result).toEqual({
            releaseId: 'rel_1',
            revision: 1,
            changed: true,
            summary: { basis: 'assumption_based', totalCostMicros: 1_000_000_000, breakEvenStreams: 416_667, assumptionCount: 2 },
        });
        const plan = BudgetPlanDocumentSchema.parse(docs.get(PLAN));
        expect(plan).toMatchObject({ ownerUid: OWNER, releaseId: 'rel_1', releaseTitle: 'Night Drive', revision: 1, createdAt: '2026-12-04T10:00:00.000Z' });
        expect(plan.contentHash).toMatch(/^[0-9a-f]{64}$/);

        const [event] = eventsIn(docs);
        expect(event).toMatchObject({
            eventId: 'budget_plan.saved:rel_1:1',
            eventType: 'budget_plan.saved',
            subject: { entityId: 'budget_plan:rel_1', entityType: 'budget_plan' },
            details: { releaseId: 'rel_1', revision: 1, basis: 'assumption_based', breakEvenStreams: 416_667, moneyMoved: false },
            provenance: { state: 'USER_DECLARED', sourceType: 'USER' },
        });
        // Plan and event land in one commit, so neither can exist without the other.
        expect(commits.at(-1)!.map(([, path]) => path).sort()).toEqual([PLAN, `${EVENTS}/budget_plan.saved:rel_1:1`]);
    });

    it('records nothing for a save that changes nothing, and a new revision for one that does', async () => {
        const { firestore, docs } = createFakeFirestore();
        await processSaveBudgetPlan(OWNER, { releaseId: 'rel_1', budget: budget() }, firestore, clock('2026-12-04T10:00:00.000Z'));
        const again = await processSaveBudgetPlan(OWNER, { releaseId: 'rel_1', budget: budget(), expectedRevision: 1 }, firestore, clock('2026-12-04T11:00:00.000Z'));
        expect(again).toMatchObject({ revision: 1, changed: false });
        expect(eventsIn(docs)).toHaveLength(1);

        const changed = await processSaveBudgetPlan(OWNER, {
            releaseId: 'rel_1',
            budget: budget({ costs: [{ category: 'artwork', amountMicros: 250_000_000, source: 'actual' }] }),
            expectedRevision: 1,
        }, firestore, clock('2026-12-04T12:00:00.000Z'));
        expect(changed).toMatchObject({ revision: 2, changed: true, summary: { basis: 'assumption_based', totalCostMicros: 250_000_000, assumptionCount: 1 } });
        expect(BudgetPlanDocumentSchema.parse(docs.get(PLAN))).toMatchObject({ revision: 2, createdAt: '2026-12-04T10:00:00.000Z', updatedAt: '2026-12-04T12:00:00.000Z' });
        expect(eventsIn(docs).map(event => event.eventId)).toEqual(['budget_plan.saved:rel_1:1', 'budget_plan.saved:rel_1:2']);
    });

    it('refuses to overwrite a plan that changed since the caller loaded it', async () => {
        const { firestore, docs } = createFakeFirestore();
        await processSaveBudgetPlan(OWNER, { releaseId: 'rel_1', budget: budget() }, firestore);
        await expect(processSaveBudgetPlan(OWNER, {
            releaseId: 'rel_1', budget: budget({ costs: [{ category: 'video', amountMicros: 1, source: 'actual' }] }), expectedRevision: 0,
        }, firestore)).rejects.toMatchObject({ code: 'aborted' });
        expect(BudgetPlanDocumentSchema.parse(docs.get(PLAN)).revision).toBe(1);
        expect(eventsIn(docs)).toHaveLength(1);
    });

    it.each([
        ['a release id with a slash', { releaseId: 'a/b', budget: budget() }, 'releaseId is invalid.'],
        ['a missing release id', { releaseId: undefined, budget: budget() }, 'releaseId is invalid.'],
        ['an empty title', { releaseId: 'rel_1', releaseTitle: ' ', budget: budget() }, 'releaseTitle must be 1 to 160 characters.'],
        ['a fractional revision', { releaseId: 'rel_1', budget: budget(), expectedRevision: 1.5 }, 'expectedRevision must be a whole number.'],
        ['shares short of 100%', { releaseId: 'rel_1', budget: budget({ recipients: [{ key: OWNER, label: 'You', role: 'owner', shareBasisUnits: 10 }] }) }, /recipients: Shares total 10 basis units/],
        ['a default per-stream rate', { releaseId: 'rel_1', budget: { ...budget(), revenue: undefined } }, /revenue/],
    ])('refuses %s before writing anything', async (_name, input, message) => {
        const { firestore, docs } = createFakeFirestore();
        await expect(processSaveBudgetPlan(OWNER, input as never, firestore)).rejects.toMatchObject({ code: 'invalid-argument', message: expect.stringMatching(message) });
        expect(docs.size).toBe(0);
    });

    it('refuses to build on a stored plan that fails validation', async () => {
        const { firestore, docs } = createFakeFirestore();
        docs.set(PLAN, { schemaVersion: 'budget-plan.v1', revision: 'two' });
        await expect(processSaveBudgetPlan(OWNER, { releaseId: 'rel_1', budget: budget() }, firestore)).rejects.toMatchObject({ code: 'failed-precondition' });
        expect(eventsIn(docs)).toHaveLength(0);
    });

    it('writes only under the caller', async () => {
        const { firestore, docs } = createFakeFirestore();
        await processSaveBudgetPlan('someone_else', { releaseId: 'rel_1', budget: budget() }, firestore);
        expect([...docs.keys()].every(path => path.startsWith('users/someone_else/'))).toBe(true);
    });
});
