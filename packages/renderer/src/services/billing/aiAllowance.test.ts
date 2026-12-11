import { describe, expect, it } from 'vitest';
import { aiAllowanceFrom } from '@/services/billing/aiAllowance';

describe('aiAllowanceFrom', () => {
    it('rounds to a whole percent of the plan limit', () => {
        expect(aiAllowanceFrom(4, 8)).toEqual({ percentUsed: 50, included: true });
        expect(aiAllowanceFrom(14.6, 44)).toEqual({ percentUsed: 33, included: true });
    });

    it('caps at 100 when credits carried the month past the limit', () => {
        expect(aiAllowanceFrom(30, 22)).toEqual({ percentUsed: 100, included: true });
    });

    it('shows 1% after the first small use, and 0% before any use', () => {
        expect(aiAllowanceFrom(0.01, 44)).toEqual({ percentUsed: 1, included: true });
        expect(aiAllowanceFrom(0, 44)).toEqual({ percentUsed: 0, included: true });
        expect(aiAllowanceFrom(Number.NaN, 8)).toEqual({ percentUsed: 0, included: true });
    });

    it('marks a plan with no indii-paid AI as not included', () => {
        expect(aiAllowanceFrom(0, 0)).toEqual({ percentUsed: 0, included: false });
    });
});
