/**
 * AdAutomationService.ts
 * 
 * Manages automated micro-budget ad deployment on Meta and TikTok.
 * Fulfills PRODUCTION_200 item #142.
 */

import { logger } from '@/utils/logger';

export type AdPlatform = 'meta' | 'tiktok';

export interface AdBudgetConfig {
    platform: AdPlatform;
    dailyBudget: number; // e.g. 10.00
    totalDays: number;
    targetAgeRange?: [number, number];
    targetInterests?: string[];
    placements?: string[];
}

export interface AdCreative {
    creativeId: string; // From CreativeDirector
    postId: string; // Social Media Post ID
    headline: string;
    body: string;
    callToAction: 'LEARN_MORE' | 'SHOP_NOW' | 'LISTEN_NOW';
}

/**
 * ISSUE-845: a real zero-performance ad and a backend/network failure must
 * never be indistinguishable — callers must check `available` before
 * reading metrics.
 */
export type AdInsightsResult =
    | { available: true; impressions: number; clicks: number; spend: number; ctr: number; cpc: number }
    | { available: false; errorCode: 'INSIGHTS_UNAVAILABLE'; reason: string };

/**
 * Thrown when Meta refuses to start a campaign because no ad account is
 * connected (ISSUE-1776). Nothing was created on Meta, so the caller may say
 * so and let the artist retry after connecting in Marketing → Ad Buying.
 */
export class MetaAdAccountRequiredError extends Error {
    constructor() {
        super('Connect a Meta ad account in Marketing → Ad Buying first. No campaign was created.');
        this.name = 'MetaAdAccountRequiredError';
    }
}

/** Matches the detail code `createAdCampaign` sends when no ad account is on record. */
const META_AD_ACCOUNT_NOT_CONNECTED = 'META_AD_ACCOUNT_NOT_CONNECTED';

function isAdAccountMissing(error: unknown): boolean {
    if (typeof error !== 'object' || error === null || !('details' in error)) return false;
    const details = (error as { details?: unknown }).details;
    return typeof details === 'object' && details !== null
        && (details as { code?: unknown }).code === META_AD_ACCOUNT_NOT_CONNECTED;
}

export class AdAutomationService {
    /**
     * Deploys a micro-budget campaign for a specific creative.
     */
    async deployMicroCampaign(creative: AdCreative, config: AdBudgetConfig): Promise<string> {
        logger.info(`[AdAutomation] Deploying ${config.dailyBudget}/day campaign on ${config.platform} for ${config.totalDays} days.`);

        // 1. Create/Retrieve Campaign
        const campaignId = await this.createCampaign(config);

        // 2. Build Ad Set based on target demographics
        const adSetId = await this.createAdSet(campaignId, config);

        // 3. Create Ad with Creative and CTA
        const adId = await this.createAd(adSetId, creative);

        logger.info(`[AdAutomation] Deployment complete! Ad ID: ${adId}`);

        return adId;
    }

    private async createCampaign(config: AdBudgetConfig): Promise<string> {
        logger.debug(`[AdAutomation] Creating ${config.platform} campaign...`);
        try {
            const { functionsWest1 } = await import('@/services/firebase');
            const { httpsCallable } = await import('firebase/functions');

            const createCampaignFn = httpsCallable<
                { platform: string; dailyBudget: number; totalDays: number },
                { campaignId: string }
            >(functionsWest1, 'createAdCampaign');

            const result = await createCampaignFn({
                platform: config.platform,
                dailyBudget: config.dailyBudget,
                totalDays: config.totalDays
            });

            return result.data.campaignId;
        } catch (error: unknown) {
            // ISSUE-497: never fabricate a fake ID / false success. If the backend
            // is unavailable, fail honestly so the caller does not claim a campaign
            // was deployed when nothing happened.
            logger.error('[AdAutomation] createAdCampaign failed:', error);
            if (isAdAccountMissing(error)) throw new MetaAdAccountRequiredError();
            throw new Error('Marketing backend unavailable — could not create the ad campaign.');
        }
    }

    private async createAdSet(campaignId: string, config: AdBudgetConfig): Promise<string> {
        logger.debug(`[AdAutomation] Creating ad set for campaign ${campaignId}...`);
        try {
            const { functionsWest1 } = await import('@/services/firebase');
            const { httpsCallable } = await import('firebase/functions');

            const createAdSetFn = httpsCallable<
                { campaignId: string; platform: string; targetAgeRange?: [number, number]; targetInterests?: string[]; placements?: string[] },
                { adSetId: string }
            >(functionsWest1, 'createAdSet');

            // Enforce "Instagram-Only" marketing placement for Meta
            const placements = config.platform === 'meta'
                ? ['instagram_feed', 'instagram_stories', 'instagram_reels']
                : config.placements;

            const result = await createAdSetFn({
                campaignId,
                platform: config.platform,
                targetAgeRange: config.targetAgeRange,
                targetInterests: config.targetInterests,
                placements
            });

            return result.data.adSetId;
        } catch (error: unknown) {
            logger.error('[AdAutomation] createAdSet failed:', error);
            throw new Error('Marketing backend unavailable — could not create the ad set.');
        }
    }

    private async createAd(adSetId: string, creative: AdCreative): Promise<string> {
        logger.debug(`[AdAutomation] Creating ad in ad set ${adSetId}...`);
        try {
            const { functionsWest1 } = await import('@/services/firebase');
            const { httpsCallable } = await import('firebase/functions');

            const createAdFn = httpsCallable<
                { adSetId: string; creativeId: string; headline: string; body: string; callToAction: string },
                { adId: string }
            >(functionsWest1, 'createAd');

            const result = await createAdFn({
                adSetId,
                creativeId: creative.creativeId,
                headline: creative.headline,
                body: creative.body,
                callToAction: creative.callToAction
            });

            return result.data.adId;
        } catch (error: unknown) {
            logger.error('[AdAutomation] createAd failed:', error);
            throw new Error('Marketing backend unavailable — could not create the ad.');
        }
    }

    /**
     * Retrieves basic performance metrics for an active campaign.
     *
     * ISSUE-845: never coerce a backend/network failure into real-looking
     * zero metrics — a missing Cloud Function deploy, auth failure, or
     * provider API error must not read as "this ad has zero impressions."
     */
    async getAdInsights(adId: string): Promise<AdInsightsResult> {
        logger.info(`[AdAutomation] Fetching insights for ad ${adId}.`);

        try {
            const { functionsWest1 } = await import('@/services/firebase');
            const { httpsCallable } = await import('firebase/functions');

            const getInsightsFn = httpsCallable<
                { adId: string },
                { impressions: number; clicks: number; spend: number; ctr: number; cpc: number }
            >(functionsWest1, 'getAdInsights');

            const result = await getInsightsFn({ adId });
            return { available: true, ...result.data };
        } catch (error: unknown) {
            const message = error instanceof Error ? error.message : String(error);
            logger.warn(`[AdAutomation] Insights Cloud Function unavailable for ad ${adId}: ${message}`);
            return {
                available: false,
                errorCode: 'INSIGHTS_UNAVAILABLE',
                reason: `Ad insights are unavailable for ${adId}: ${message}`,
            };
        }
    }

    /**
     * Executes the Meta PLP Pipeline: deploys 15 creative variations 
     * simultaneously for robust algorithmic A/B testing.
     */
    async deployPLPPipeline(creatives: AdCreative[], config: AdBudgetConfig): Promise<string[]> {
        logger.info(`[AdAutomation] Deploying Meta PLP Pipeline with ${creatives.length} variations...`);

        // Enforce 15 variations as per PLP specification
        if (creatives.length > 15) creatives.length = 15;

        const campaignId = await this.createCampaign(config);
        const adSetId = await this.createAdSet(campaignId, config);

        const adIds: string[] = [];
        for (const creative of creatives) {
            const adId = await this.createAd(adSetId, creative);
            adIds.push(adId);
        }

        logger.info(`[AdAutomation] PLP Pipeline deployed successfully. Ad IDs: ${adIds.join(', ')}`);
        return adIds;
    }

    /**
     * Evaluates a heuristic save-rate threshold for human review. This method
     * never mutates a provider campaign from the heuristic alone.
     */
    async evaluateCampaignHealth(campaignId: string, currentSaveRate: number): Promise<void> {
        logger.info(`[AdAutomation] Evaluating campaign health for ${campaignId} with Save Rate: ${(currentSaveRate * 100).toFixed(1)}%`);

        // Import viralScoreService dynamically to avoid circular dependencies if any
        const { viralScoreService } = await import('@/services/analytics/ViralScoreService');
        const health = viralScoreService.evaluateSaveRateHealth(currentSaveRate);

        if (health.action === 'review_pause') {
            logger.warn(`[AdAutomation] Campaign pause review recommended. No provider mutation was made. Reason: ${health.message}`);
        } else if (health.action === 'refresh_creatives') {
            logger.info(`[AdAutomation] Campaign Warning: ${health.message}. Action required: Refresh creatives.`);
        } else {
            logger.debug(`[AdAutomation] Campaign Healthy: ${health.message}`);
        }
    }

    /**
     * Pauses an active campaign. Used by the CPS kill-switch.
     */
    async pauseCampaign(campaignId: string): Promise<boolean> {
        logger.info(`[AdAutomation] Pausing campaign ${campaignId}...`);
        try {
            const { functionsWest1 } = await import('@/services/firebase');
            const { httpsCallable } = await import('firebase/functions');

            const pauseCampaignFn = httpsCallable<{ campaignId: string }, { success: boolean }>(
                functionsWest1,
                'pauseAdCampaign'
            );

            const result = await pauseCampaignFn({ campaignId });
            return result.data.success;
        } catch (_error: unknown) {
            logger.error(`[AdAutomation] Failed to pause campaign ${campaignId} via Cloud Function. Manual intervention required.`);
            return false;
        }
    }
}

export const adAutomationService = new AdAutomationService();
