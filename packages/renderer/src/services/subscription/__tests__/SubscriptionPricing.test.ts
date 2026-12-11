import { describe, it, expect } from 'vitest';
import {
  SubscriptionTier,
  BILLING_PERIODS,
  calculateBillingTotal,
  isBillingPeriod,
  TIER_CONFIGS,
  getTierOrder,
} from '@/services/subscription/SubscriptionTier';

describe('Subscription Pricing & Cadence Math', () => {
  it.each([
    [22, 220],
    [55, 550],
    [110, 1100],
  ])('charges ten months of $%s a month every year: $%s', (price, yearly) => {
    const result = calculateBillingTotal(price, 'annual');
    expect(result).toEqual({ total: yearly, renewalTotal: yearly, months: 12, monthlyEquivalent: Math.round(yearly / 12), discountPercent: 17 });
  });

  it('charges monthly plans their monthly price', () => {
    expect(calculateBillingTotal(55, 'monthly')).toEqual({ total: 55, renewalTotal: 55, months: 1, monthlyEquivalent: 55, discountPercent: 0 });
  });

  it('offers monthly and yearly billing only', () => {
    expect(Object.keys(BILLING_PERIODS)).toEqual(['monthly', 'annual']);
    expect(isBillingPeriod('quarterly')).toBe(false);
    expect(isBillingPeriod('six_month')).toBe(false);
    expect(isBillingPeriod('annual')).toBe(true);
  });

  it('prices free plans at zero', () => {
    expect(calculateBillingTotal(0, 'annual').total).toBe(0);
    expect(calculateBillingTotal(-10, 'monthly').renewalTotal).toBe(0);
  });

  describe('TIER_CONFIGS stage-appropriate limits', () => {
    it('verifies Start tier configuration limits and safety floors', () => {
      const start = TIER_CONFIGS[SubscriptionTier.START];
      expect(start.price).toBe(22);
      expect(start.storage.totalGB).toBe(10);
      expect(start.videoGenerations.totalDurationMinutes).toBe(1);
      expect(start.videoGenerations.maxResolution).toBe('720p');
      expect(start.imageGenerations.monthly).toBe(40);
      expect(start.aiChat.tokensPerMonth).toBe(50000);
    });

    it('verifies Build tier configuration limits', () => {
      const build = TIER_CONFIGS[SubscriptionTier.BUILD];
      expect(build.price).toBe(55);
      expect(build.storage.totalGB).toBe(50);
      expect(build.videoGenerations.totalDurationMinutes).toBe(2);
      expect(build.videoGenerations.maxResolution).toBe('1080p');
      expect(build.imageGenerations.monthly).toBe(120);
      expect(build.aiChat.tokensPerMonth).toBe(250000);
    });

    it('verifies Scale tier configuration limits', () => {
      const scale = TIER_CONFIGS[SubscriptionTier.SCALE];
      expect(scale.price).toBe(110);
      expect(scale.storage.totalGB).toBe(200);
      expect(scale.videoGenerations.totalDurationMinutes).toBe(4);
      expect(scale.videoGenerations.maxResolution).toBe('4K');
      expect(scale.imageGenerations.monthly).toBe(200);
      expect(scale.aiChat.tokensPerMonth).toBe(1000000);
    });

    it('verifies Founder tier configuration', () => {
      const founder = TIER_CONFIGS[SubscriptionTier.FOUNDER];
      expect(founder.price).toBe(2500);
      expect(founder.billingPeriod).toBe('once');
      expect(founder.storage.totalGB).toBe(200);
      expect(founder.imageGenerations.monthly).toBe(200);
    });

    it('verifies Free tier configuration', () => {
      const free = TIER_CONFIGS[SubscriptionTier.FREE];
      expect(free.price).toBe(0);
      expect(free.storage.totalGB).toBe(1);
      expect(free.videoGenerations.totalDurationMinutes).toBe(0);
      expect(free.imageGenerations.monthly).toBe(5);
    });
  });

  describe('getTierOrder', () => {
    it('returns tiers ordered by natural progression from Free to Founder', () => {
      const order = getTierOrder();
      expect(order).toEqual([
        SubscriptionTier.FREE,
        SubscriptionTier.START,
        SubscriptionTier.BUILD,
        SubscriptionTier.SCALE,
        SubscriptionTier.FOUNDER,
      ]);
    });
  });
});
