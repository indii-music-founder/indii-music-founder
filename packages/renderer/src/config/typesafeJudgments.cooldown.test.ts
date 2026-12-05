/**
 * Judgment failure-cooldown tests (ISSUE-1442, "use jev moving forward").
 *
 * Structural callable-error checks cover shared outage cooldown and scoped
 * request/response failures. No live provider path is exercised.
 */
import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest';

const mocks = vi.hoisted(() => ({
    httpsCallable: vi.fn(),
    enabled: vi.fn(),
}));

vi.mock('firebase/functions', () => ({
    getFunctions: vi.fn(() => ({})),
    httpsCallable: (_fns: unknown, name: string) => {
        expect(name).toBe('typesafeJudge');
        return mocks.httpsCallable(name);
    },
}));

vi.mock('@/config/featureFlags', () => ({
    featureFlags: { isEnabled: mocks.enabled },
    FEATURE_FLAG_NAMES: { TYPESAFE_JUDGMENTS: 'enable_typesafe_judgments' },
}));

import {
    invokeTypesafeJudge,
    judgmentsAvailable,
    noteJudgmentFailure,
    judgeTransientError,
    JUDGMENT_FAILURE_COOLDOWN_MS,
    __resetJudgmentCooldownForTests,
} from '@/config/typesafeJudgments';

describe('judgment failure cooldown', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        __resetJudgmentCooldownForTests();
        mocks.enabled.mockReturnValue(true);
    });

    afterAll(() => {
        __resetJudgmentCooldownForTests();
    });

    it('skips judgment calls while the failure cooldown is armed', async () => {
        vi.useFakeTimers();
        try {
            mocks.httpsCallable.mockReturnValue(async () => { throw new Error('TYPESAFE_API_KEY missing'); });

            // First failure arms the cooldown.
            expect(await judgeTransientError(new Error('timeout'), true)).toBeNull();
            const callsAfterFailure = mocks.httpsCallable.mock.calls.length;

            // Within the cooldown: no new network attempt, deterministic baseline answers.
            expect(await judgeTransientError(new Error('timeout'), true)).toBeNull();
            expect(await judgeSkillIntentShim()).toBeNull();
            expect(mocks.httpsCallable.mock.calls.length).toBe(callsAfterFailure);
        } finally {
            vi.useRealTimers();
        }
    });

    it.each(['invalid-argument', 'internal', 'deadline-exceeded'])(
        'keeps other judgments available after a callable %s failure',
        async code => {
            vi.useFakeTimers();
            try {
                mocks.httpsCallable.mockReturnValueOnce(async () => {
                    throw Object.assign(new Error('Judgment failed'), { code: `functions/${code}` });
                });
                expect(await judgeTransientError(new Error('timeout'), true)).toBeNull();
                const callsAfterFailure = mocks.httpsCallable.mock.calls.length;
                expect(await judgeTransientError(new Error('timeout'), true)).toBeNull();
                expect(mocks.httpsCallable.mock.calls.length).toBe(callsAfterFailure);

                mocks.httpsCallable.mockReturnValueOnce(async () => ({ data: { answers: { skill: { type: 'choice', choice: 's', confidence: 0.9 } } } }));
                expect(await judgeSkillIntentShim()).toBe('s');
                vi.advanceTimersByTime(JUDGMENT_FAILURE_COOLDOWN_MS + 1);
                mocks.httpsCallable.mockReturnValueOnce(async () => ({ data: { answers: { transient: 0.9 } } }));
                expect(await judgeTransientError(new Error('timeout'), true)).toBe(true);
            } finally {
                vi.useRealTimers();
            }
        },
    );

    it('cools down only the slow scope when the local timeout fires', async () => {
        vi.useFakeTimers();
        try {
            mocks.httpsCallable.mockReturnValue(() => new Promise(() => {}));
            const pending = invokeTypesafeJudge({ state: {}, questions: {} }, undefined, { timeoutMs: 5_000 });
            const settled = pending.then(() => null, (error: unknown) => error);
            await vi.advanceTimersByTimeAsync(5_000);
            const error = await settled;
            expect(error).toMatchObject({ code: 'functions/deadline-exceeded' });

            noteJudgmentFailure(error, 'slow judgment', 'slowScope');
            expect(judgmentsAvailable('slowScope')).toBe(false);
            expect(judgmentsAvailable('otherScope')).toBe(true);
            expect(judgmentsAvailable()).toBe(true);
        } finally {
            vi.useRealTimers();
        }
    });

    it('resumes judgment calls after the cooldown expires', async () => {
        vi.useFakeTimers();
        try {
            mocks.httpsCallable.mockReturnValue(async () => { throw new Error('TYPESAFE_API_KEY missing'); });
            expect(await judgeTransientError(new Error('timeout'), true)).toBeNull();

            vi.advanceTimersByTime(JUDGMENT_FAILURE_COOLDOWN_MS + 1);

            mocks.httpsCallable.mockReturnValue(async () => ({ data: { answers: { transient: 0.9 } } }));
            expect(await judgeTransientError(new Error('timeout'), true)).toBe(true);
        } finally {
            vi.useRealTimers();
            __resetJudgmentCooldownForTests();
        }
    });

    // judgeSkillIntent shares the same cooldown — exercised via the same proxy path.
    async function judgeSkillIntentShim(): Promise<string | null> {
        const { judgeSkillIntent } = await import('@/config/typesafeJudgments');
        return judgeSkillIntent('anything', [{ id: 's', name: 's', description: 's' }]);
    }
});
