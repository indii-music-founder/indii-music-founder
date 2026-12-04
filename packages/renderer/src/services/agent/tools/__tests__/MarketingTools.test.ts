
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { MarketingTools } from '@/services/agent/tools/MarketingTools';
import { MarketingService } from '@/services/marketing/MarketingService';

import { AutonomousIntelligence } from '@/services/intelligence/AutonomousIntelligence';

vi.mock('@/services/intelligence/FirebaseIntelligenceService', () => {
    const mockFirebaseAI = {
        generateText: vi.fn().mockResolvedValue('Mock Intelligence response'),
        generateStructuredData: vi.fn().mockResolvedValue({ data: {} }),
        generateImage: vi.fn().mockResolvedValue({ url: 'https://mock-image.png' }),
        analyzeImage: vi.fn().mockResolvedValue({ analysis: {} })
    };
    return {
        FirebaseIntelligenceService: class {
            static getInstance() { return mockFirebaseAI; }
        },
        firebaseAI: mockFirebaseAI
    };
});


vi.mock('@/services/marketing/MarketingService', () => ({
    MarketingService: {
        createCampaign: vi.fn(),
    }
}));

describe('MarketingTools', () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it('schedule_content generates real dates', async () => {
        // Start date: 2023-01-01 (Sunday)
        // Frequency: Weekly
        // Should generate 4 posts: Jan 1, Jan 8, Jan 15, Jan 22

        const start = "2023-01-01T00:00:00.000Z";
        const result = await MarketingTools.schedule_content({
            campaign_start: start,
            platforms: ["Twitter"],
            frequency: "weekly"
        });

        expect(result.success).toBe(true);
        const parsed = result.data;
        // ISSUE-835: "scheduled" implied posts would actually go out; this is
        // an in-memory plan only, never persisted or queued for delivery.
        expect(parsed.status).toBe("draft_generated");
        expect(parsed.schedule).toHaveLength(4);

        const firstDate = new Date(parsed.schedule[0].date);
        const secondDate = new Date(parsed.schedule[1].date);

        expect(firstDate.toISOString()).toContain("2023-01-01");

        // Difference should be 7 days (approx 604800000 ms)
        const diff = secondDate.getTime() - firstDate.getTime();
        expect(diff).toBeCloseTo(604800000, -5); // within generous margin
    });

    it('create_campaign_brief calls AI', async () => {
        const mockResponse = {
            campaignName: "Test",
            targetAudience: "All",
            budget: "100",
            channels: [],
            kpis: []
        };
        vi.mocked(AutonomousIntelligence.generateStructuredData).mockResolvedValue(mockResponse as unknown as Awaited<ReturnType<typeof AutonomousIntelligence.generateStructuredData>>);
        vi.mocked(MarketingService.createCampaign).mockResolvedValue('campaign-real-id');

        const result = await MarketingTools.create_campaign_brief({ product: 'Test', goal: 'Win' });
        expect(result.success).toBe(true);
        expect(result.data).toEqual({ ...mockResponse, campaignId: 'campaign-real-id', saved: true });
        expect(MarketingService.createCampaign).toHaveBeenCalledWith(expect.objectContaining({
            assetType: 'campaign',
            title: 'Test',
            description: 'Win Target audience: All. KPIs: TBD.',
            budget: 100,
            durationDays: 30,
            startDate: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
            posts: [expect.objectContaining({
                id: 'brief-post-1',
                platform: 'Instagram',
                copy: 'Test: Win for All.',
                day: 1,
                status: 'PENDING',
            })],
            status: 'PENDING',
            attachedAssets: [],
        }));
    });

    /**
     * ISSUE-835: create_campaign_brief used to catch-and-log a persistence
     * failure, then ALWAYS report "saved to Marketing Dashboard" regardless
     * of whether the write actually succeeded.
     */
    it('create_campaign_brief reports saved: false and does not claim persistence when Firestore write fails', async () => {
        const mockResponse = {
            campaignName: "Test",
            targetAudience: "All",
            budget: "100",
            channels: [],
            kpis: []
        };
        vi.mocked(AutonomousIntelligence.generateStructuredData).mockResolvedValue(mockResponse as unknown as Awaited<ReturnType<typeof AutonomousIntelligence.generateStructuredData>>);
        vi.mocked(MarketingService.createCampaign).mockRejectedValue(new Error('User not authenticated'));

        const result = await MarketingTools.create_campaign_brief({ product: 'Test', goal: 'Win' });

        expect(result.success).toBe(true);
        expect(result.data.saved).toBe(false);
        expect(result.data.campaignId).toBeUndefined();
        expect(result.message).toContain('NOT saved');
        expect(result.message).toContain('User not authenticated');
    });

    /**
     * ISSUE-848: tier_superfans used to catch-and-log both "no user signed
     * in" and a real Firestore read failure into the exact same all-zero
     * success result — indistinguishable from a genuinely empty CRM.
     */
    describe('tier_superfans (ISSUE-848)', () => {
        it('returns AUTH_REQUIRED instead of a fake zero-fan result when no user is signed in', async () => {
            const { auth } = await import('@/services/firebase');
            const originalUser = auth.currentUser;
            (auth as { currentUser: unknown }).currentUser = null;

            try {
                const result = await MarketingTools.tier_superfans({ minSpendForVIP: 50, minSpendForSuperfan: 200 });

                expect(result.success).toBe(false);
                expect(result.metadata?.errorCode).toBe('AUTH_REQUIRED');
            } finally {
                (auth as { currentUser: unknown }).currentUser = originalUser;
            }
        });

        it('returns FAN_PURCHASES_UNAVAILABLE with the real error instead of a fake zero-fan result when the Firestore read fails', async () => {
            const { getDocs } = await import('firebase/firestore');
            vi.mocked(getDocs).mockRejectedValueOnce(new Error('Firestore permission denied'));

            const result = await MarketingTools.tier_superfans({ minSpendForVIP: 50, minSpendForSuperfan: 200 });

            expect(result.success).toBe(false);
            expect(result.metadata?.errorCode).toBe('FAN_PURCHASES_UNAVAILABLE');
            expect(result.error).toContain('Firestore permission denied');
        });

        it('reports a real, honestly-empty CRM (source, recordsRead) when no purchase records exist', async () => {
            const result = await MarketingTools.tier_superfans({ minSpendForVIP: 50, minSpendForSuperfan: 200 });

            expect(result.success).toBe(true);
            expect(result.data.totalFans).toBe(0);
            expect(result.data.source).toBe('fanPurchases');
            expect(result.data.recordsRead).toBe(0);
            expect(result.message).toContain('no purchase records found');
        });
    });

    describe('Multi-Platform Programmatic Ad & Attribution Tools', () => {
        it('dispatch_multi_platform_campaign returns AUTH_REQUIRED when no user is signed in', async () => {
            const { auth } = await import('@/services/firebase');
            const originalUser = auth.currentUser;
            (auth as { currentUser: unknown }).currentUser = null;

            try {
                const res = await MarketingTools.dispatch_multi_platform_campaign({
                    ledgerAccountId: 'ledger_01',
                    objective: 'DSP_STREAM_CONVERSION',
                    platforms: ['META', 'TIKTOK'],
                    totalBudgetCents: 50_000,
                    dailyBudgetCents: 10_000,
                    platformSplitPercentages: { META: 60, TIKTOK: 40 },
                    releaseId: 'rel_01',
                    isrc: 'US-S1Z-26-00412',
                    smartlinkId: 'sl_01',
                    smartlinkUrl: 'https://indii.link/midnight',
                    videoAssetIds: ['vid_01'],
                    imageAssetIds: ['img_01'],
                    geoLocations: ['US'],
                    genreTaxonomyTags: ['electronic'],
                });

                expect(res.success).toBe(false);
                expect(res.metadata?.errorCode).toBe('AUTH_REQUIRED');
            } finally {
                (auth as { currentUser: unknown }).currentUser = originalUser;
            }
        });

        it('dispatch_multi_platform_campaign and record_attribution_conversion invoke Cloud Functions when authenticated', async () => {
            const { httpsCallable } = await import('firebase/functions');
            vi.mocked(httpsCallable).mockImplementation((_fns, name) => {
                if (name === 'executeUnifiedCampaignDirective') {
                    return (async () => ({
                        data: {
                            ok: true,
                            result: {
                                directiveId: 'dir_test_01',
                                totalCommittedBudgetCents: 50_000,
                                receipts: [{ platform: 'META', externalCampaignId: 'm_1' }],
                            },
                        },
                    })) as unknown as ReturnType<typeof httpsCallable>;
                }
                return (async () => ({
                    data: {
                        ok: true,
                        receipt: {
                            eventId: 'evt_test_01',
                            deduplicated: false,
                        },
                    },
                })) as unknown as ReturnType<typeof httpsCallable>;
            });

            const campaignRes = await MarketingTools.dispatch_multi_platform_campaign({
                directiveId: 'dir_test_01',
                ledgerAccountId: 'ledger_01',
                objective: 'DSP_STREAM_CONVERSION',
                platforms: ['META'],
                totalBudgetCents: 50_000,
                dailyBudgetCents: 10_000,
                platformSplitPercentages: { META: 100 },
                releaseId: 'rel_01',
                isrc: 'US-S1Z-26-00412',
                smartlinkId: 'sl_01',
                smartlinkUrl: 'https://indii.link/midnight',
                videoAssetIds: ['vid_01'],
                imageAssetIds: ['img_01'],
                geoLocations: ['US'],
                genreTaxonomyTags: ['electronic'],
            });

            expect(campaignRes.success).toBe(true);
            expect(campaignRes.message).toContain('Committed 50000 cents');

            const attrRes = await MarketingTools.record_attribution_conversion({
                eventId: 'evt_test_01',
                eventName: 'DSPOutboundClick',
                releaseId: 'rel_01',
                isrc: 'US-S1Z-26-00412',
                smartlinkId: 'sl_01',
                targetDsp: 'SPOTIFY',
                fbclid: 'fb_123',
                clientIpAddress: '203.0.113.10',
                clientUserAgent: 'Mozilla/5.0',
            });

            expect(attrRes.success).toBe(true);
            expect(attrRes.message).toContain('AttributionBus');
        });

        it('keeps a failed campaign call identifiable and warns against a blind retry', async () => {
            const { httpsCallable } = await import('firebase/functions');
            vi.mocked(httpsCallable).mockReturnValue((async () => {
                throw new Error('Connection dropped after submission');
            }) as unknown as ReturnType<typeof httpsCallable>);

            const result = await MarketingTools.dispatch_multi_platform_campaign({
                directiveId: 'dir_retry_001',
                ledgerAccountId: 'ledger_01',
                objective: 'DSP_STREAM_CONVERSION',
                platforms: ['META'],
                totalBudgetCents: 50_000,
                dailyBudgetCents: 10_000,
                platformSplitPercentages: { META: 100 },
                releaseId: 'rel_01',
                isrc: 'US-S1Z-26-00412',
                smartlinkId: 'sl_01',
                smartlinkUrl: 'https://indii.link/midnight',
                videoAssetIds: ['vid_01'],
                imageAssetIds: ['img_01'],
                geoLocations: ['US'],
                genreTaxonomyTags: ['electronic'],
            });

            expect(result.success).toBe(false);
            expect(result.metadata?.errorCode).toBe('CAMPAIGN_OUTCOME_UNCONFIRMED');
            expect(result.error).toContain('dir_retry_001');
            expect(result.error).toContain('Check the execution record and ad accounts');
        });
    });

    describe('generate_ad_matrix & assemble_release_launch_kit', () => {
        it('compiles a 4-shape ad matrix and holds back uninspected variants (fail-closed)', async () => {
            const result = await MarketingTools.generate_ad_matrix({
                campaignId: 'camp_unit_matrix_1',
                title: 'Midnight Avenue',
                brandOrArtistName: 'Nova',
                hookHeadline: 'Drop 1 track. Get 4 ad cuts.',
                ctaText: 'Stream now',
                verticalFootageUrl: 'https://storage.googleapis.com/bucket/vertical.mp4',
            });

            expect(result.success).toBe(true);
            expect(result.data.totalVariants).toBe(4);
            expect(result.data.approvedVariants).toHaveLength(0);
            expect(result.data.heldBackVariants).toHaveLength(4);
        });

        it('charges the ad matrix Jev judgments to the calling agent execution budget', async () => {
            const { MultiShapeAdMatrixService } = await import('@/services/marketing/MultiShapeAdMatrixService');
            const { executionTokenBudget } = await import('@/services/agent/governance/ExecutionTokenBudget');
            const spy = vi.spyOn(MultiShapeAdMatrixService, 'generateAndScoreMatrix');
            const context = { userId: 'u1' } as unknown as Parameters<typeof MarketingTools.generate_ad_matrix>[1];

            await MarketingTools.generate_ad_matrix({
                campaignId: 'camp_unit_matrix_budget',
                title: 'Midnight Avenue',
                brandOrArtistName: 'Nova',
                hookHeadline: 'Drop 1 track. Get 4 ad cuts.',
                ctaText: 'Stream now',
                verticalFootageUrl: 'https://storage.googleapis.com/bucket/vertical.mp4',
                shapes: ['9:16'],
            }, context);

            const admission = spy.mock.calls[0]?.[1]?.admission;
            expect(admission?.budget).toBe(executionTokenBudget(context as object, 1_500_000));
            spy.mockRestore();
        });

        it('assembles a schema-valid ReleaseLaunchKit with 6 coordinated social posts', async () => {
            const result = await MarketingTools.assemble_release_launch_kit({
                title: 'Midnight Avenue',
                artistOrBrandName: 'Nova',
                hookHeadline: 'Out now everywhere',
                ctaText: 'Listen on Spotify',
                smartLinkUrl: 'https://indii.link/midnight',
                measuredBpm: 122,
            });

            expect(result.success).toBe(true);
            expect(result.data.title).toBe('Midnight Avenue');
            expect(result.data.socialPosts).toHaveLength(6);
            expect(result.data.socialPosts.map((p: { platform: string }) => p.platform)).toEqual([
                'Instagram',
                'InstagramStory',
                'TikTok',
                'YouTubeShorts',
                'X',
                'XHeader',
            ]);
        });

        it('attaches channel-specific UTM attribution and only approved highest-scoring adVariants per shape', async () => {
            const longHeadline =
                'Midnight Avenue drops everywhere tonight with analog modular synths, Detroit drums, and the official beat-synced video premiere across every screen right now!';
            const result = await MarketingTools.assemble_release_launch_kit({
                title: 'Midnight Avenue',
                artistOrBrandName: 'Nova',
                hookHeadline: longHeadline,
                ctaText: 'Stream everywhere now',
                smartLinkUrl: 'https://indii.link/midnight?ref=bio',
                measuredBpm: 122,
                adVariants: [
                    {
                        variantId: 'cut_9x16_rejected_highest',
                        shape: '9:16',
                        durationSeconds: 15,
                        channelLabel: 'Reels / TikTok',
                        overallScore: 9.8,
                        brandQcApproved: false,
                        approved: true,
                        discardedForRegression: false,
                        attemptsUsed: 1,
                        gapsFound: 'Brand check failed',
                    },
                    {
                        variantId: 'cut_9x16_regressed',
                        shape: '9:16',
                        durationSeconds: 15,
                        channelLabel: 'Reels / TikTok',
                        overallScore: 9.6,
                        brandQcApproved: true,
                        approved: true,
                        discardedForRegression: true,
                        attemptsUsed: 2,
                        gapsFound: 'Regressed on retry',
                    },
                    {
                        variantId: 'cut_9x16_winner',
                        shape: '9:16',
                        durationSeconds: 15,
                        channelLabel: 'Reels / TikTok',
                        overallScore: 9.4,
                        brandQcApproved: true,
                        approved: true,
                        discardedForRegression: false,
                        attemptsUsed: 1,
                        gapsFound: 'None',
                    },
                    {
                        variantId: 'cut_1x1_approved',
                        shape: '1:1',
                        durationSeconds: 15,
                        channelLabel: 'Square Feed',
                        overallScore: 9.1,
                        brandQcApproved: true,
                        approved: true,
                        discardedForRegression: false,
                        attemptsUsed: 1,
                        gapsFound: 'None',
                    },
                ],
            } as unknown as Parameters<typeof MarketingTools.assemble_release_launch_kit>[0]);

            expect(result.success).toBe(true);
            const postsByPlatform = new Map<string, { copy: string; attachedVariantId?: string; status: string }>(
                result.data.socialPosts.map((p: { platform: string; copy: string; attachedVariantId?: string; status: string }) => [p.platform, p]),
            );

            for (const platform of ['Instagram', 'InstagramStory', 'TikTok', 'YouTubeShorts']) {
                const post = postsByPlatform.get(platform)!;
                expect(post.attachedVariantId).toBe('cut_9x16_winner');
                expect(post.copy).toContain('ref=bio');
                expect(post.copy).toContain('utm_source=');
                expect(post.copy).toContain('utm_medium=social');
                expect(post.copy).toContain('utm_campaign=midnight-avenue');
                expect(post.status).toBe('approved');
            }

            const xPost = postsByPlatform.get('X')!;
            expect(xPost.attachedVariantId).toBe('cut_1x1_approved');
            expect(xPost.copy.length).toBeLessThanOrEqual(280);
            expect(xPost.copy).toContain('utm_source=x');
            expect(xPost.copy).toContain('utm_campaign=midnight-avenue');
            expect(xPost.status).toBe('approved');

            const xHeader = postsByPlatform.get('XHeader')!;
            expect(xHeader.attachedVariantId).toBeUndefined();
            expect(xHeader.copy).not.toContain('utm_source=');
        });
    });
});
