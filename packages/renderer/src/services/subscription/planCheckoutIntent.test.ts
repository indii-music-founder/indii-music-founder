import { describe, expect, it } from 'vitest';
import { isUpgradeFrom, parsePlanCheckoutIntent, stripPlanCheckoutParams } from '@/services/subscription/planCheckoutIntent';

describe('planCheckoutIntent', () => {
    it.each([
        ['?plan=start', { tier: 'start', billingPeriod: 'monthly' }],
        ['?plan=Build&billing=annual', { tier: 'build', billingPeriod: 'annual' }],
        ['?plan=scale&billing=yearly', { tier: 'scale', billingPeriod: 'annual' }],
    ])('reads %s', (search, expected) => {
        expect(parsePlanCheckoutIntent(search)).toEqual(expected);
    });

    it.each(['', '?plan=free', '?plan=founder', '?plan=build&billing=quarterly', '?billing=annual'])('ignores %s', (search) => {
        expect(parsePlanCheckoutIntent(search)).toBeNull();
    });

    it('removes only the plan choice from the address', () => {
        expect(stripPlanCheckoutParams('?plan=build&billing=annual&source=founder')).toBe('?source=founder');
        expect(stripPlanCheckoutParams('?plan=build')).toBe('');
    });

    it('treats only a higher plan as an upgrade', () => {
        const build = { tier: 'build', billingPeriod: 'monthly' } as const;
        expect(isUpgradeFrom(undefined, build as never)).toBe(true);
        expect(isUpgradeFrom('start', build as never)).toBe(true);
        expect(isUpgradeFrom('build', build as never)).toBe(false);
        expect(isUpgradeFrom('founder', build as never)).toBe(false);
        expect(isUpgradeFrom('pro_monthly', build as never)).toBe(false);
    });
});
