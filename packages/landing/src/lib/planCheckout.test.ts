import { describe, expect, it } from 'vitest';
import { campaignQuery } from './nowWhatCampaign';
import { carryPlanCheckout, planSignupHref, readPlanCheckout } from './planCheckout';

describe('planCheckout', () => {
  it('sends a paid plan to sign-up with its billing and campaign tags', () => {
    expect(planSignupHref('build', 'annual', 'utm_source=ig')).toBe('/signup?utm_source=ig&plan=build&billing=annual');
    expect(planSignupHref('start', 'monthly', '')).toBe('/signup?plan=start&billing=monthly');
  });

  it('reads only paid plans and known billing', () => {
    expect(readPlanCheckout('?plan=Scale')).toEqual({ plan: 'scale', billing: 'monthly' });
    expect(readPlanCheckout('?plan=build&billing=annual')).toEqual({ plan: 'build', billing: 'annual' });
    expect(readPlanCheckout('?plan=free')).toBeNull();
    expect(readPlanCheckout('?plan=build&billing=weekly')).toBeNull();
  });

  it('keeps the choice when moving between sign-up and log-in', () => {
    expect(campaignQuery('?plan=build&billing=annual&utm_source=ig&junk=1')).toBe('?utm_source=ig&plan=build&billing=annual');
    expect(campaignQuery('?plan=founder')).toBe('');
  });

  it('adds nothing for a missing or unknown plan', () => {
    const params = new URLSearchParams('source=founder');
    carryPlanCheckout('?plan=nope', params);
    expect(params.toString()).toBe('source=founder');
  });
});
