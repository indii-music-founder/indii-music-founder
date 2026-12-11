/**
 * "Use credits for full quality": when a plan would cut an image or video
 * request down to the plan's own model or size, ask before anything is
 * reserved. Credits run the request exactly as asked; the plan runs the
 * smaller version at no extra charge.
 *
 * The server decides whether the plan would cut the request (it alone knows
 * the plan), and only answers with the offer when the caller asks for it with
 * `offerPlanMediaChoice`. Requests made at the same time share one question,
 * and an answer holds for a minute for the same request at the same
 * credit cost, so a batch of
 * images asks once.
 */
import {
  CostControlService,
  type CostCheckRequest,
  type CostCheckResponse,
  type PlanMediaAdjustment,
} from '@/services/billing/CostControlService';
import { logger } from '@/utils/logger';

export type PlanMediaKind = 'image' | 'video';

const ANSWER_REMEMBERED_MS = 60_000;

const IMAGE_MODEL_NAMES: Record<string, string> = { fast: 'Flash', pro: 'Pro', legacy: 'Standard', lite: 'Lite' };
const VIDEO_MODEL_NAMES: Record<string, string> = { lite: 'Veo Lite', fast: 'Veo Fast', pro: 'Veo Pro' };

const pendingAnswers = new Map<string, Promise<boolean>>();
const recentAnswers = new Map<string, { useCredits: boolean; at: number }>();

function sizeLabel(size: string): string {
  return /^\d+k$/i.test(size) ? size.toUpperCase() : size;
}

function versionLabel(kind: PlanMediaKind, side: { model: string; size: string }): string {
  const names = kind === 'video' ? VIDEO_MODEL_NAMES : IMAGE_MODEL_NAMES;
  return `${names[side.model] ?? side.model} at ${sizeLabel(side.size)}`;
}

export function fullQualityOfferMessage(
  kind: PlanMediaKind,
  adjustment: PlanMediaAdjustment,
  creditsRequired?: number,
  creditBalance?: number,
): string {
  const noun = kind === 'video' ? 'video' : 'image';
  const lines = [
    `Your ${adjustment.plan} plan makes this ${noun} with ${versionLabel(kind, adjustment.applied)}.`,
  ];
  const cost = typeof creditsRequired === 'number'
    ? `${creditsRequired.toLocaleString('en-US')} credits`
    : 'credits';
  lines.push(`Use ${cost} to make it with ${versionLabel(kind, adjustment.requested)}, as you asked?`);
  if (typeof creditBalance === 'number') {
    lines.push(`Your wallet has ${creditBalance.toLocaleString('en-US')} credits.`);
  }
  return lines.join(' ');
}

/** An answer covers only the same user, request and credit cost. */
function answerKey(userId: string, kind: PlanMediaKind, adjustment: PlanMediaAdjustment, creditsRequired?: number): string {
  return [userId, kind, adjustment.plan, adjustment.requested.model, adjustment.requested.size,
    adjustment.applied.model, adjustment.applied.size, creditsRequired ?? 'unknown'].join('|');
}

async function askOnce(
  userId: string,
  kind: PlanMediaKind,
  adjustment: PlanMediaAdjustment,
  creditsRequired?: number,
  creditBalance?: number,
): Promise<boolean> {
  if (typeof document === 'undefined') return false;
  const key = answerKey(userId, kind, adjustment, creditsRequired);
  const recent = recentAnswers.get(key);
  if (recent && Date.now() - recent.at < ANSWER_REMEMBERED_MS) return recent.useCredits;
  const pending = pendingAnswers.get(key);
  if (pending) return pending;

  const answer = (async () => {
    try {
      const { ConfirmDialog } = await import('@/components/ui/ConfirmDialog');
      return await ConfirmDialog.call({
        title: 'Make it at full quality?',
        message: fullQualityOfferMessage(kind, adjustment, creditsRequired, creditBalance),
        confirmText: 'Use credits for full quality',
        cancelText: 'Use my plan',
      });
    } catch (error) {
      logger.warn('[FullQualityOffer] Could not ask; using the plan', error);
      return false;
    }
  })();
  pendingAnswers.set(key, answer);
  try {
    const useCredits = await answer;
    recentAnswers.set(key, { useCredits, at: Date.now() });
    return useCredits;
  } finally {
    pendingAnswers.delete(key);
  }
}

/**
 * Reserve an image or video request, offering credits for full quality when
 * the plan would cut it down. Returns the final reservation answer, exactly as
 * `CostControlService.checkAndReserve` does.
 */
export async function reserveWithFullQualityOffer(
  request: CostCheckRequest,
  kind: PlanMediaKind,
): Promise<CostCheckResponse> {
  const metadata = { ...(request.metadata || {}), offerPlanMediaChoice: true };
  const first = await CostControlService.checkAndReserve({ ...request, metadata });
  if (first.allowed || !first.planAdjustment) return first;

  const useCredits = await askOnce(request.userId, kind, first.planAdjustment, first.creditsRequired, first.creditBalance);
  return CostControlService.checkAndReserve({
    ...request,
    metadata: useCredits
      ? { ...metadata, payWithCredits: true }
      : { ...metadata, planMediaChoice: 'plan' },
  });
}

/** Test hook: forget earlier answers. */
export function resetFullQualityOfferForTests(): void {
  pendingAnswers.clear();
  recentAnswers.clear();
}
