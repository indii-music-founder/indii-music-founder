/**
 * Which video and image models, and how large an output, each plan includes.
 *
 * The monthly AI limit caps what a plan can spend; these limits keep each
 * request inside what the plan sells: Start has Veo Lite at 720p, Build has
 * Veo Lite at 1080p and images up to 2K, and Scale and Founding Owner have
 * every model up to 4K. A request above the plan is brought down to the best
 * the plan includes, and the response says so, rather than being refused,
 * because several Studio tools ask for Pro by default.
 */
import { HttpsError } from 'firebase-functions/v2/https';
import { type BudgetTier } from '../auth/entitlements';

export type PlanVideoModel = 'lite' | 'fast' | 'pro';
export type PlanVideoResolution = '720p' | '1080p' | '4k';
export type PlanImageModel = 'fast' | 'pro' | 'legacy';
export type PlanImageSize = '512' | '1K' | '2K' | '4K';

export interface PlanMediaLimits {
  /** Veo models the plan includes, cheapest first. Empty means no video. */
  videoModels: readonly PlanVideoModel[];
  maxVideoResolution: PlanVideoResolution | null;
  /** Gemini Omni video remix, priced above Veo Lite. */
  omniVideo: boolean;
  imageModels: readonly PlanImageModel[];
  maxImageSize: PlanImageSize;
}

const ALL_VIDEO_MODELS: readonly PlanVideoModel[] = ['lite', 'fast', 'pro'];
const ALL_IMAGE_MODELS: readonly PlanImageModel[] = ['legacy', 'fast', 'pro'];
const FULL_ACCESS: PlanMediaLimits = {
  videoModels: ALL_VIDEO_MODELS,
  maxVideoResolution: '4k',
  omniVideo: true,
  imageModels: ALL_IMAGE_MODELS,
  maxImageSize: '4K',
};

export const PLAN_MEDIA_LIMITS: Record<BudgetTier, PlanMediaLimits> = {
  free: { videoModels: [], maxVideoResolution: null, omniVideo: false, imageModels: ['legacy', 'fast'], maxImageSize: '1K' },
  start: { videoModels: ['lite'], maxVideoResolution: '720p', omniVideo: false, imageModels: ['legacy', 'fast'], maxImageSize: '1K' },
  build: { videoModels: ['lite'], maxVideoResolution: '1080p', omniVideo: false, imageModels: ALL_IMAGE_MODELS, maxImageSize: '2K' },
  scale: FULL_ACCESS,
  founder: FULL_ACCESS,
  founder_own_key: FULL_ACCESS,
};

const PLAN_NAMES: Record<BudgetTier, string> = {
  free: 'Free',
  start: 'Start',
  build: 'Build',
  scale: 'Scale',
  founder: 'Founding Owner',
  founder_own_key: 'Founding Owner',
};

const VIDEO_RESOLUTION_ORDER: readonly PlanVideoResolution[] = ['720p', '1080p', '4k'];
const IMAGE_SIZE_ORDER: readonly PlanImageSize[] = ['512', '1K', '2K', '4K'];

/** What the plan changed about a request, returned to the caller so the Studio can say so. */
export interface PlanMediaAdjustment {
  plan: string;
  requested: { model: string; size: string };
  applied: { model: string; size: string };
  /** Paying with credits runs the request as asked, on any plan. */
  canPayWithCredits: true;
}

/** Who pays for a request. Credits buy any model and size on any plan. */
export type MediaFunding = 'plan' | 'credits';

function limitsFor(tier: BudgetTier, fundedBy: MediaFunding): PlanMediaLimits {
  return fundedBy === 'credits' ? FULL_ACCESS : PLAN_MEDIA_LIMITS[tier];
}

function videoModelKey(model: string | undefined): PlanVideoModel {
  if (model === 'pro' || (model?.includes('pro') ?? false)) return 'pro';
  if (model === 'lite' || (model?.includes('lite') ?? false)) return 'lite';
  return 'fast';
}

function videoResolutionKey(resolution: string | undefined): PlanVideoResolution {
  if (resolution === '1080p' || resolution === '1920x1080') return '1080p';
  if (resolution === '4k' || resolution === '3840x2160') return '4k';
  return '720p';
}

/**
 * The Veo model and resolution a plan runs for a request. Throws when the plan
 * has no video at all.
 */
export function applyPlanVideoLimits(
  tier: BudgetTier,
  requestedModel: string | undefined,
  requestedResolution: string | undefined,
  fundedBy: MediaFunding = 'plan',
): { model: PlanVideoModel; resolution: PlanVideoResolution; adjustment: PlanMediaAdjustment | null } {
  const limits = limitsFor(tier, fundedBy);
  if (limits.videoModels.length === 0 || !limits.maxVideoResolution) {
    throw new HttpsError(
      'permission-denied',
      `Video generation isn't included in the ${PLAN_NAMES[tier]} plan. Pay with credits or upgrade to Start or above to make videos.`,
    );
  }

  const wantedModel = videoModelKey(requestedModel);
  const model = limits.videoModels.includes(wantedModel)
    ? wantedModel
    : limits.videoModels[limits.videoModels.length - 1];

  const wantedResolution = videoResolutionKey(requestedResolution);
  const resolution = VIDEO_RESOLUTION_ORDER.indexOf(wantedResolution) > VIDEO_RESOLUTION_ORDER.indexOf(limits.maxVideoResolution)
    ? limits.maxVideoResolution
    : wantedResolution;

  const adjustment = model !== wantedModel || resolution !== wantedResolution
    ? {
        plan: PLAN_NAMES[tier],
        requested: { model: wantedModel, size: wantedResolution },
        applied: { model, size: resolution },
        canPayWithCredits: true as const,
      }
    : null;
  return { model, resolution, adjustment };
}

/** Gemini Omni remix is only in the plans that include every video model. */
export function assertPlanAllowsOmniVideo(tier: BudgetTier, fundedBy: MediaFunding = 'plan'): void {
  if (!limitsFor(tier, fundedBy).omniVideo) {
    throw new HttpsError(
      'permission-denied',
      `Omni video remix isn't included in the ${PLAN_NAMES[tier]} plan. Pay with credits or upgrade to Scale to use it.`,
    );
  }
}

function imageModelKey(model: string | undefined): PlanImageModel {
  if (model === 'pro') return 'pro';
  if (model === 'legacy') return 'legacy';
  return 'fast';
}

/**
 * The image model and output size a plan runs for a request. A request with
 * no size keeps the model's default size, which is 1K.
 */
export function applyPlanImageLimits(
  tier: BudgetTier,
  requestedModel: string | undefined,
  requestedSize: PlanImageSize | undefined,
  fundedBy: MediaFunding = 'plan',
): { model: PlanImageModel; imageSize: PlanImageSize | undefined; adjustment: PlanMediaAdjustment | null } {
  const limits = limitsFor(tier, fundedBy);
  const wantedModel = imageModelKey(requestedModel);
  const model = limits.imageModels.includes(wantedModel) ? wantedModel : 'fast';
  const imageSize = requestedSize && IMAGE_SIZE_ORDER.indexOf(requestedSize) > IMAGE_SIZE_ORDER.indexOf(limits.maxImageSize)
    ? limits.maxImageSize
    : requestedSize;

  const adjustment = model !== wantedModel || imageSize !== requestedSize
    ? {
        plan: PLAN_NAMES[tier],
        requested: { model: wantedModel, size: requestedSize ?? '1K' },
        applied: { model, size: imageSize ?? '1K' },
        canPayWithCredits: true as const,
      }
    : null;
  return { model, imageSize, adjustment };
}

/**
 * The video limits for a request, reading who pays only when it matters: a
 * request the plan runs as asked never loads the reservation here, so an
 * invalid request still fails before any cost-ledger read (ISSUE-869).
 */
export async function resolvePlanVideoLimits(
  tier: BudgetTier,
  requestedModel: string | undefined,
  requestedResolution: string | undefined,
  loadFunding: () => Promise<MediaFunding>,
): Promise<ReturnType<typeof applyPlanVideoLimits>> {
  const limits = PLAN_MEDIA_LIMITS[tier];
  const planHasVideo = limits.videoModels.length > 0 && limits.maxVideoResolution !== null;
  const planResult = planHasVideo ? applyPlanVideoLimits(tier, requestedModel, requestedResolution) : null;
  if (planResult && !planResult.adjustment) return planResult;
  const fundedBy = await loadFunding();
  return applyPlanVideoLimits(tier, requestedModel, requestedResolution, fundedBy);
}

function reservationImageSize(size: unknown): PlanImageSize | undefined {
  if (typeof size !== 'string') return undefined;
  const key = size.trim().toLowerCase();
  if (key === '512' || key === '0.5k') return '512';
  if (key === '1k') return '1K';
  if (key === '2k') return '2K';
  if (key === '4k') return '4K';
  return undefined;
}

function metadataString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

/**
 * What the plan would change about an image or video request, read from the
 * reservation's metadata before anything is reserved, so the Studio can offer
 * to run the request as asked with credits. Only a caller that says it can
 * show that offer (`offerPlanMediaChoice`) gets it, and a request the plan
 * can't run at all (video on Free) is left to the credit-funding path.
 */
export function planMediaAdjustmentForReservation(
  tier: BudgetTier,
  operationType: string,
  metadata: Record<string, unknown> | undefined,
): PlanMediaAdjustment | null {
  if (metadata?.offerPlanMediaChoice !== true) return null;
  const model = metadataString(metadata.model);
  if (operationType === 'image') {
    return applyPlanImageLimits(tier, model, reservationImageSize(metadata.imageSize)).adjustment;
  }
  if (operationType === 'video') {
    const limits = PLAN_MEDIA_LIMITS[tier];
    if (limits.videoModels.length === 0 || !limits.maxVideoResolution) return null;
    return applyPlanVideoLimits(tier, model, metadataString(metadata.resolution)).adjustment;
  }
  return null;
}
