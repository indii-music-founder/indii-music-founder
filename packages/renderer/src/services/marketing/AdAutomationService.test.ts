import { describe, it, expect, vi, beforeEach } from 'vitest';
import { httpsCallable } from 'firebase/functions';
import { AdAutomationService, MetaAdAccountRequiredError } from '@/services/marketing/AdAutomationService';

vi.mock('@/services/firebase', () => ({
    functionsWest1: {},
}));

vi.mock('firebase/functions', () => ({
    httpsCallable: vi.fn(),
}));

/**
 * ISSUE-845: getAdInsights() used to coerce any backend/network failure
 * into real-looking zero metrics ({impressions: 0, clicks: 0, ...}),
 * indistinguishable from a genuinely zero-performance ad. These prove it
 * now returns a typed available/unavailable result instead.
 */
describe('AdAutomationService.getAdInsights (ISSUE-845)', () => {
    let service: AdAutomationService;

    beforeEach(() => {
        vi.clearAllMocks();
        service = new AdAutomationService();
    });

    it('returns available: true with the real metrics when the callable succeeds', async () => {
        vi.mocked(httpsCallable).mockReturnValue(
            vi.fn().mockResolvedValue({
                data: { impressions: 1000, clicks: 50, spend: 25.5, ctr: 5, cpc: 0.51 },
            }) as unknown as ReturnType<typeof httpsCallable>
        );

        const result = await service.getAdInsights('ad-123');

        expect(result.available).toBe(true);
        if (result.available) {
            expect(result.impressions).toBe(1000);
            expect(result.spend).toBe(25.5);
        }
    });

    it('returns available: false with a real error code instead of fabricated zero metrics when the callable fails', async () => {
        vi.mocked(httpsCallable).mockReturnValue(
            vi.fn().mockRejectedValue(new Error('Cloud Function not deployed')) as unknown as ReturnType<typeof httpsCallable>
        );

        const result = await service.getAdInsights('ad-456');

        expect(result.available).toBe(false);
        if (result.available === false) {
            expect(result.errorCode).toBe('INSIGHTS_UNAVAILABLE');
            expect(result.reason).toContain('Cloud Function not deployed');
        }
        // The old behavior returned these as real-looking zeros — confirm they're gone.
        expect(result).not.toHaveProperty('impressions');
        expect(result).not.toHaveProperty('spend');
    });
});

describe('AdAutomationService launch without a Meta ad account (ISSUE-1776)', () => {
    const creative = { creativeId: 'c1', postId: 'p1', headline: 'h', body: 'b', callToAction: 'LEARN_MORE' as const };
    const config = { platform: 'meta' as const, dailyBudget: 10, totalDays: 3 };

    beforeEach(() => vi.clearAllMocks());

    it('says to connect an ad account and that nothing was created, and stops before the ad set', async () => {
        const call = vi.fn().mockRejectedValue(Object.assign(new Error('Meta ad account is not connected.'), {
            code: 'functions/failed-precondition',
            details: { code: 'META_AD_ACCOUNT_NOT_CONNECTED' },
        }));
        vi.mocked(httpsCallable).mockReturnValue(call as unknown as ReturnType<typeof httpsCallable>);

        const launch = new AdAutomationService().deployPLPPipeline([creative], config);
        await expect(launch).rejects.toBeInstanceOf(MetaAdAccountRequiredError);
        await expect(launch).rejects.toThrow('No campaign was created');
        expect(call).toHaveBeenCalledTimes(1);
    });

    it('keeps the cautious message for any other refusal, which may follow partial work', async () => {
        const call = vi.fn().mockRejectedValue(Object.assign(new Error('Meta rejected the campaign'), {
            code: 'functions/failed-precondition',
        }));
        vi.mocked(httpsCallable).mockReturnValue(call as unknown as ReturnType<typeof httpsCallable>);

        const launch = new AdAutomationService().deployPLPPipeline([creative], config);
        await expect(launch).rejects.not.toBeInstanceOf(MetaAdAccountRequiredError);
        await expect(launch).rejects.toThrow('could not create the ad campaign');
    });
});
