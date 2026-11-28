import { afterEach, describe, expect, it, vi } from 'vitest';
import { boundedBoardroomIntent, boundedBoardroomPlan } from '@/services/agent/orchestration/boardroomRoutingDeadline';

describe('boundedBoardroomIntent (ISSUE-1710)', () => {
    afterEach(() => vi.useRealTimers());

    it('returns the classifier result when it answers in time', async () => {
        await expect(boundedBoardroomIntent(async () => 'action')).resolves.toBe('action');
    });

    it('falls back to read-only (null) when the classifier stalls', async () => {
        vi.useFakeTimers();
        const pending = boundedBoardroomIntent(() => new Promise(() => {}), undefined, 100);
        await vi.advanceTimersByTimeAsync(100);
        await expect(pending).resolves.toBeNull();
    });

    it('passes Stop and classifier errors through', async () => {
        const controller = new AbortController();
        const pending = boundedBoardroomIntent(() => new Promise(() => {}), controller.signal);
        controller.abort('Stopped');
        await expect(pending).rejects.toBe('Stopped');
        await expect(boundedBoardroomIntent(async () => { throw new Error('Request blocked by input validation.'); }))
            .rejects.toThrow('input validation');
    });

    it('ends a stalled plan with the plain "took too long" error', async () => {
        vi.useFakeTimers();
        const pending = boundedBoardroomPlan(() => new Promise(() => {}), undefined, 100);
        const rejected = expect(pending).rejects.toMatchObject({ stage: 'planning the request', message: expect.stringContaining('took too long') });
        await vi.advanceTimersByTimeAsync(100);
        await rejected;
    });
});
