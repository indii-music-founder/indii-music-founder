import { beforeEach, describe, expect, it, vi } from 'vitest';
const mocks = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock('firebase/functions', () => ({ getFunctions: () => ({}), httpsCallable: () => mocks.call }));
vi.mock('@/config/featureFlags', () => ({ featureFlags: { isEnabled: () => true }, FEATURE_FLAG_NAMES: { TYPESAFE_JUDGMENTS: 'enable_typesafe_judgments' } }));
import {
    judgeSkillIntent,
    judgePreviewErrorGuidance,
    judgeUpscaleModel,
    judgeBoardroomIntent,
    judgeOrchestrationComplexity,
    judgeSpecialistAgentRoute,
    judgeCreativeJourneyIntent,
    judgeCatalogCollisionRisk,
    invokeTypesafeJudge,
    BOARDROOM_JUDGMENT_TIMEOUT_MS,
    __resetJudgmentCooldownForTests,
} from '@/config/typesafeJudgments';
import { ExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';

// Boundary/abstention checks, not semantic accuracy or production acceptance.
describe.each([
    { name: 'skill routing', key: 'skill', choice: 'distribution', run: () => judgeSkillIntent('release', [{ id: 'distribution', name: 'Distribution', description: 'Release music' }]) },
    { name: 'preview guidance', key: 'guidance', choice: 'fix_media', run: () => judgePreviewErrorGuidance('missing media') },
    { name: 'upscale model', key: 'model', choice: 'realesrgan-x4plus-anime', run: () => judgeUpscaleModel('drawn illustration') },
])('$name uncertainty contract', ({ key, choice, run }) => {
    beforeEach(() => { vi.clearAllMocks(); __resetJudgmentCooldownForTests(); });
    it.each([undefined, null, NaN, Infinity, -Infinity, -0.1, 1.01, '0.9', false, 0.64])('abstains on invalid or low confidence: %s', async confidence => {
        mocks.call.mockResolvedValue({ data: { answers: { [key]: { type: 'choice', choice, confidence } } } });
        expect(await run()).toBeNull();
    });
    it.each([0.65, 0.9, 1])('retains a declared Choice at accepted confidence: %s', async confidence => {
        mocks.call.mockResolvedValue({ data: { answers: { [key]: { type: 'choice', choice, confidence } } } });
        expect(await run()).toBe(choice);
    });
    it.each(['bare', 'wrong-type', 'array', 'unknown'])('abstains on an invalid answer shape: %s', async shape => {
        const answer = shape === 'bare' ? choice : shape === 'array' ? [choice] : { type: shape === 'wrong-type' ? 'score' : 'choice', choice: shape === 'unknown' ? 'not-declared' : choice, confidence: 0.99 };
        mocks.call.mockResolvedValue({ data: { answers: { [key]: answer } } });
        expect(await run()).toBeNull();
    });
});

describe('invokeTypesafeJudge & answer shape hardening', () => {
    beforeEach(() => { vi.clearAllMocks(); __resetJudgmentCooldownForTests(); });

    it('returns null without throwing when result.data or answers is missing', async () => {
        mocks.call.mockResolvedValue({});
        expect(await invokeTypesafeJudge({ state: {}, questions: {} })).toBeNull();
        expect(await judgeBoardroomIntent('check split', '')).toBeNull();
    });

    it('skips the remote judge call when SemanticCallAdmission budget is exhausted', async () => {
        const budget = new ExecutionTokenBudget(10);
        budget.reserve(10);
        const result = await judgeSkillIntent(
            'release',
            [{ id: 'distribution', name: 'Distribution', description: 'Release music' }],
            { budget, checkpoint: async () => {} },
        );
        expect(result).toBeNull();
        expect(mocks.call).not.toHaveBeenCalled();
    });

    it.each([
        ['Boardroom intent', (admission: { budget: ExecutionTokenBudget; checkpoint: () => Promise<void> }) => judgeBoardroomIntent('check split', '', 0, undefined, admission)],
        ['orchestration complexity', (admission: { budget: ExecutionTokenBudget; checkpoint: () => Promise<void> }) => judgeOrchestrationComplexity('plan a release', undefined, admission)],
        ['specialist route', (admission: { budget: ExecutionTokenBudget; checkpoint: () => Promise<void> }) => judgeSpecialistAgentRoute('draft a contract', 'legal', false, undefined, admission)],
    ])('%s judgment honours an exhausted execution budget', async (_name, run) => {
        const budget = new ExecutionTokenBudget(10);
        budget.reserve(10);
        expect(await run({ budget, checkpoint: async () => {} })).toBeNull();
        expect(mocks.call).not.toHaveBeenCalled();
    });

    it('rejects wrong types and zero confidence in whitelistedChoice', async () => {
        const context = {
            prompt: 'make cover art',
            generationMode: 'image' as const,
            viewMode: 'studio',
            ingredients: { audio: false, image: false, video: false },
        };
        mocks.call.mockResolvedValueOnce({ data: { answers: { intent: { type: 'score', choice: 'music_video', confidence: 0.9 } } } });
        expect((await judgeCreativeJourneyIntent(context)).intent).toBe('album_artwork');

        mocks.call.mockResolvedValueOnce({ data: { answers: { intent: { choice: 'music_video', confidence: 0 } } } });
        expect((await judgeCreativeJourneyIntent(context)).intent).toBe('album_artwork');
    });

    it('rejects wrong types in oneIndexedScore', async () => {
        mocks.call.mockResolvedValueOnce({
            data: {
                answers: {
                    disposition: { type: 'choice', choice: 'DELUXE_EDITION', confidence: 0.95 },
                    confidence: { type: 'choice', score: 0 },
                },
            },
        });
        const res = await judgeCatalogCollisionRisk({
            incomingTitle: 'Lunar Eclipse (Deluxe)',
            incomingIsrc: 'USABC2600077',
            existingCatalog: [{ id: 'trk_1', title: 'Lunar Eclipse', isrc: 'USABC2600001' }],
        });
        expect(res.collisionConfidence).toBe(5);
    });

    it('resolves hung Boardroom/routing judgments to null on timeout or abort (ISSUE-1675)', async () => {
        vi.useFakeTimers();
        try {
            mocks.call.mockImplementation(() => new Promise(() => {}));
            const pendingIntent = judgeBoardroomIntent('make cover art', '');
            await vi.advanceTimersByTimeAsync(BOARDROOM_JUDGMENT_TIMEOUT_MS + 10);
            expect(await pendingIntent).toBeNull();

            const controller = new AbortController();
            const pendingRoute = judgeSpecialistAgentRoute('draft contract', undefined, false, controller.signal);
            const pendingComplexity = judgeOrchestrationComplexity('analyze and release', controller.signal);
            controller.abort();
            expect(await pendingRoute).toBeNull();
            expect(await pendingComplexity).toBeNull();
        } finally {
            vi.useRealTimers();
        }
    });
});
