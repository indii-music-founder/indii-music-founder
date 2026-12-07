import { describe, expect, it, vi } from 'vitest';
import { ExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';
import { runBudgetedModelCall } from '@/services/agent/governance/ModelCallBudget';

const PARTS = [{ text: 'Score this cut.' }, { inlineData: { data: 'A'.repeat(4000), mimeType: 'image/jpeg' } }];

describe('runBudgetedModelCall', () => {
    it('runs unbudgeted outside an agent execution', async () => {
        const call = vi.fn().mockResolvedValue('ok');
        expect(await runBudgetedModelCall(undefined, PARTS, 512, call)).toEqual({ admitted: true, value: 'ok' });
        expect(call).toHaveBeenCalledTimes(1);
    });

    it('reserves the projected cost and keeps it, because the call reports no usage', async () => {
        const budget = new ExecutionTokenBudget(1_000_000);
        const result = await runBudgetedModelCall(budget, PARTS, 512, async () => 'ok');
        expect(result).toEqual({ admitted: true, value: 'ok' });
        expect(budget.spent).toBeGreaterThan(512);
    });

    it('keeps the reservation when the call throws', async () => {
        const budget = new ExecutionTokenBudget(1_000_000);
        await expect(runBudgetedModelCall(budget, PARTS, 512, async () => { throw new Error('boom'); })).rejects.toThrow('boom');
        expect(budget.spent).toBeGreaterThan(512);
    });

    it('does not make the call when the allowance cannot cover it', async () => {
        const budget = new ExecutionTokenBudget(100);
        const call = vi.fn().mockResolvedValue('ok');
        expect(await runBudgetedModelCall(budget, PARTS, 512, call)).toEqual({ admitted: false });
        expect(call).not.toHaveBeenCalled();
        expect(budget.spent).toBe(0);
    });
});
