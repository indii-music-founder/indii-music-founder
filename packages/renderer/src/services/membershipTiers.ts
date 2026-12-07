/**
 * Membership tiers: what each tier may do (TIER_LIMITS) and the pure rules read
 * from it. MembershipService extends MembershipTierRules with quota, budget and
 * credit enforcement against Firestore.
 */

export type MembershipTier = 'free' | 'pro' | 'founder' | 'enterprise' | 'start' | 'build' | 'scale';


/**
 * Daily usage tracking stored in Firestore
 * Path: users/{userId}/usage/{YYYY-MM-DD}
 */
export interface DailyUsage {
    date: string;              // YYYY-MM-DD
    imagesGenerated: number;
    videosGenerated: number;
    videoSecondsGenerated: number;
    storageUsedMB: number;     // Cumulative, not daily
    totalSpend: number;        // Track daily spend in USD
    updatedAt: number;         // Timestamp
}

export interface TierLimits {
    // Video limits (in seconds)
    maxVideoDuration: number;
    maxVideoGenerationsPerDay: number;

    // Image limits
    maxImagesPerDay: number;
    maxBatchSize: number;

    // Physical Design limits
    maxDesignResolution: number;     // max width/height in px
    maxExportDPI: number;
    hasCMYKSupport: boolean;

    // Storage limits (in MB)
    maxStorageMB: number;

    // Project limits
    maxProjects: number;

    // Cost limits
    maxDailySpend: number;

    // Feature flags
    hasAdvancedEditing: boolean;
    hasCustomBranding: boolean;
    hasPriorityQueue: boolean;
    hasAPIAccess: boolean;
}

export const TIER_LIMITS: Record<MembershipTier, TierLimits> = {
    free: {
        maxVideoDuration: 8 * 60,          // 8 minutes
        maxVideoGenerationsPerDay: 5,
        maxImagesPerDay: 50,
        maxBatchSize: 4,
        maxDesignResolution: 1024,
        maxExportDPI: 150,
        hasCMYKSupport: false,
        maxStorageMB: 500,                  // 500 MB
        maxProjects: 3,
        maxDailySpend: 1.0,                 // $1.00 Daily Limit
        hasAdvancedEditing: false,
        hasCustomBranding: false,
        hasPriorityQueue: false,
        hasAPIAccess: false,
    },
    start: {
        maxVideoDuration: 15 * 60,         // 15 minutes
        maxVideoGenerationsPerDay: 15,
        maxImagesPerDay: 250,
        maxBatchSize: 8,
        maxDesignResolution: 2048,
        maxExportDPI: 300,
        hasCMYKSupport: true,
        maxStorageMB: 25 * 1024,           // 25 GB
        maxProjects: 10,
        maxDailySpend: 5.0,                 // $5.00 Daily Limit
        hasAdvancedEditing: false,
        hasCustomBranding: true,
        hasPriorityQueue: false,
        hasAPIAccess: false,
    },
    build: {
        maxVideoDuration: 60 * 60,         // 60 minutes
        maxVideoGenerationsPerDay: 50,
        maxImagesPerDay: 1000,
        maxBatchSize: 32,
        maxDesignResolution: 4096,          // 4K
        maxExportDPI: 300,
        hasCMYKSupport: true,
        maxStorageMB: 100 * 1024,          // 100 GB
        maxProjects: 50,
        maxDailySpend: 15.0,                // $15.00 Daily Limit
        hasAdvancedEditing: true,
        hasCustomBranding: true,
        hasPriorityQueue: true,
        hasAPIAccess: false,
    },
    scale: {
        maxVideoDuration: 180 * 60,        // 180 minutes
        maxVideoGenerationsPerDay: 200,
        maxImagesPerDay: 3000,
        maxBatchSize: 64,
        maxDesignResolution: 8192,          // 8K
        maxExportDPI: 600,
        hasCMYKSupport: true,
        maxStorageMB: 500 * 1024,          // 500 GB
        maxProjects: 200,
        maxDailySpend: 30.0,                // $30.00 Daily Limit
        hasAdvancedEditing: true,
        hasCustomBranding: true,
        hasPriorityQueue: true,
        hasAPIAccess: true,
    },
    pro: {
        maxVideoDuration: 60 * 60,         // 60 minutes
        maxVideoGenerationsPerDay: 50,
        maxImagesPerDay: 500,
        maxBatchSize: 16,
        maxDesignResolution: 4096,          // 4K
        maxExportDPI: 300,
        hasCMYKSupport: true,
        maxStorageMB: 10 * 1024,           // 10 GB
        maxProjects: 50,
        maxDailySpend: 10.0,                // $10.00 Daily Limit
        hasAdvancedEditing: true,
        hasCustomBranding: true,
        hasPriorityQueue: true,
        hasAPIAccess: false,
    },
    founder: {
        maxVideoDuration: 4 * 60 * 60,     // 4 hours (same as enterprise)
        maxVideoGenerationsPerDay: 500,
        maxImagesPerDay: 5000,
        maxBatchSize: 64,
        maxDesignResolution: 8192,          // 8K
        maxExportDPI: 600,
        hasCMYKSupport: true,
        maxStorageMB: 10 * 1024 * 1024,    // 10 TB
        maxProjects: -1,                    // Unlimited
        maxDailySpend: 500.0,               // $500.00 Daily Limit (pass-through at cost)
        hasAdvancedEditing: true,
        hasCustomBranding: true,
        hasPriorityQueue: true,
        hasAPIAccess: true,
    },
    enterprise: {
        maxVideoDuration: 4 * 60 * 60,     // 4 hours
        maxVideoGenerationsPerDay: 500,
        maxImagesPerDay: 5000,
        maxBatchSize: 64,
        maxDesignResolution: 8192,          // 8K
        maxExportDPI: 600,
        hasCMYKSupport: true,
        maxStorageMB: 100 * 1024,          // 100 GB
        maxProjects: -1,                    // Unlimited
        maxDailySpend: 100.0,               // $100.00 Daily Limit
        hasAdvancedEditing: true,
        hasCustomBranding: true,
        hasPriorityQueue: true,
        hasAPIAccess: true,
    },
};

/** Credits each consumable feature costs. */
export const CONSUMABLE_FEATURE_COSTS = {
    cover_art: { credits: 50, name: 'Cover Art & 4K Upscale Generation' },
    mastering: { credits: 100, name: 'Audio Mastering & Loudness Optimization' },
    distribution: { credits: 250, name: 'Global DSP Distribution Package Delivery' },
    legal_splits: { credits: 75, name: 'Legal Splits & Autonomous Claims Review' },
} as const;

export type ConsumableFeatureKey = keyof typeof CONSUMABLE_FEATURE_COSTS;

export class MembershipTierRules {
    /**
     * Get limits for a specific tier.
     * @param tier - The membership tier.
     * @returns The TierLimits object for the given tier.
     */
    getLimits(tier: MembershipTier): TierLimits {
        return TIER_LIMITS[tier] || TIER_LIMITS.free;
    }

    /**
     * Get maximum video duration in frames for a tier (at specified fps).
     * @param tier - The membership tier.
     * @param fps - Frames per second (default 30).
     * @returns The total number of frames allowed.
     */
    getMaxVideoDurationFrames(tier: MembershipTier, fps: number = 30): number {
        const limits = this.getLimits(tier);
        return limits.maxVideoDuration * fps;
    }

    /**
     * Get maximum video duration in seconds for a tier.
     * @param tier - The membership tier.
     * @returns Maximum duration in seconds.
     */
    getMaxVideoDurationSeconds(tier: MembershipTier): number {
        return this.getLimits(tier).maxVideoDuration;
    }

    /**
     * Check if a duration (in seconds) is within tier limits.
     * @param tier - The membership tier.
     * @param durationSeconds - The duration to check.
     * @returns True if within limits.
     */
    isWithinVideoDurationLimit(tier: MembershipTier, durationSeconds: number): boolean {
        return durationSeconds <= this.getLimits(tier).maxVideoDuration;
    }

    /**
     * Check if user can perform an action based on tier features.
     * @param tier - The membership tier.
     * @param feature - The feature key to check.
     * @returns True if the feature is enabled for the tier.
     */
    canUseFeature(tier: MembershipTier, feature: keyof TierLimits): boolean {
        const limits = this.getLimits(tier);
        const value = limits[feature];
        return typeof value === 'boolean' ? value : value !== 0;
    }

    /**
     * Format duration for display (e.g., "8 minutes", "1 hour").
     * @param seconds - Seconds to format.
     * @returns Formatted string for UI.
     */
    formatDuration(seconds: number): string {
        if (seconds < 60) return `${seconds} seconds`;
        if (seconds < 3600) return `${Math.floor(seconds / 60)} minutes`;
        const hours = Math.floor(seconds / 3600);
        const mins = Math.floor((seconds % 3600) / 60);
        return mins > 0 ? `${hours} hour${hours > 1 ? 's' : ''} ${mins} min` : `${hours} hour${hours > 1 ? 's' : ''}`;
    }

    /**
     * Get tier display name.
     * @param tier - The membership tier.
     * @returns Human-readable tier name.
     */
    getTierDisplayName(tier: MembershipTier): string {
        return ({
            free: 'Free',
            pro: 'Pro',
            founder: 'Founder',
            enterprise: 'Enterprise'
        } as Record<MembershipTier, string>)[tier];
    }

    /**
     * Get upgrade message for a specific limit type.
     * @param currentTier - The user's current tier.
     * @param limitType - The type of limit being hit.
     * @returns A string offering an upgrade path.
     */
    getUpgradeMessage(currentTier: MembershipTier, limitType: 'video' | 'images' | 'storage' | 'projects' | 'resolution' | 'export'): string {
        const nextTier = currentTier === 'free' ? 'Pro' : 'Enterprise';

        const messages = {
            video: `Upgrade to ${nextTier} for longer video durations`,
            images: `Upgrade to ${nextTier} for more image generations`,
            storage: `Upgrade to ${nextTier} for more storage space`,
            projects: `Upgrade to ${nextTier} for more projects`,
            resolution: `Upgrade to ${nextTier} for high-resolution 4K generation`,
            export: `Upgrade to ${nextTier} for professional CMYK/300DPI exports`
        };

        return messages[limitType];
    }
}
