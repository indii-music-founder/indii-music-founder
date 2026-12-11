/**
 * Offer a credit pack when the server refuses an AI operation that credits
 * could pay for (the plan's limit is used up, the plan doesn't include the
 * model, or the wallet is short). One tap opens Settings → Credit Wallet,
 * where the packs are sold.
 *
 * The offer never blocks the caller: generation services throw their refusal
 * as before, and the dialog opens beside it. It opens at most once a minute,
 * so a batch of refused requests doesn't stack dialogs.
 */
import { logger } from '@/utils/logger';
import { requestSettingsSection } from '@/modules/settings/SettingsNavigation';

const OFFER_COOLDOWN_MS = 60_000;

let offerOpen = false;
let lastOfferAt = 0;

export interface CreditTopUpDetails {
  reason?: string;
  creditsRequired?: number;
  creditBalance?: number;
}

export function creditTopUpMessage(details: CreditTopUpDetails): string {
  if (details.reason?.trim()) return details.reason.trim();
  if (typeof details.creditsRequired === 'number' && typeof details.creditBalance === 'number') {
    return `This needs ${details.creditsRequired.toLocaleString('en-US')} credits and your wallet has `
      + `${details.creditBalance.toLocaleString('en-US')}. Buy a credit pack to keep going.`;
  }
  return 'Your plan can\'t pay for this. Buy a credit pack to keep going.';
}

/** Show the offer. Resolves once it is answered; callers may leave it unawaited. */
export async function offerCreditTopUp(details: CreditTopUpDetails): Promise<void> {
  const now = Date.now();
  if (offerOpen || now - lastOfferAt < OFFER_COOLDOWN_MS) return;
  offerOpen = true;
  lastOfferAt = now;
  try {
    const { ConfirmDialog } = await import('@/components/ui/ConfirmDialog');
    const buy = await ConfirmDialog.call({
      title: 'Keep going with credits',
      message: creditTopUpMessage(details),
      confirmText: 'Buy credits',
      cancelText: 'Not now',
    });
    if (!buy) return;
    const [{ useStore }, { navigateToModule }] = await Promise.all([
      import('@/core/store'),
      import('@/services/agent/tools/navigationOutcome'),
    ]);
    if (await navigateToModule(useStore, 'settings')) {
      requestSettingsSection('wallet');
    }
  } catch (error) {
    logger.warn('[CreditTopUp] Could not show the credit offer', error);
  } finally {
    offerOpen = false;
  }
}

/** Test hook: forget the last offer so the next one opens. */
export function resetCreditTopUpOfferForTests(): void {
  offerOpen = false;
  lastOfferAt = 0;
}
