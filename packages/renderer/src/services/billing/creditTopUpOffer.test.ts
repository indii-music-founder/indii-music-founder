import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  navigateToModule: vi.fn(),
  requestSettingsSection: vi.fn(),
  useStore: { getState: vi.fn() },
}));

vi.mock('@/components/ui/ConfirmDialog', () => ({
  ConfirmDialog: { call: mocks.confirm },
}));

vi.mock('@/core/store', () => ({
  useStore: mocks.useStore,
}));

vi.mock('@/services/agent/tools/navigationOutcome', () => ({
  navigateToModule: mocks.navigateToModule,
}));

vi.mock('@/modules/settings/SettingsNavigation', () => ({
  requestSettingsSection: mocks.requestSettingsSection,
}));

vi.mock('@/utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  creditTopUpMessage,
  offerCreditTopUp,
  resetCreditTopUpOfferForTests,
} from '@/services/billing/creditTopUpOffer';

describe('offerCreditTopUp', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetCreditTopUpOfferForTests();
    mocks.navigateToModule.mockResolvedValue(true);
  });

  it('opens Settings at the Credit Wallet when the user chooses to buy', async () => {
    mocks.confirm.mockResolvedValue(true);

    await offerCreditTopUp({ reason: "You've used your plan's AI for this month." });

    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({
      message: "You've used your plan's AI for this month.",
      confirmText: 'Buy credits',
      cancelText: 'Not now',
    }));
    expect(mocks.navigateToModule).toHaveBeenCalledWith(mocks.useStore, 'settings');
    expect(mocks.requestSettingsSection).toHaveBeenCalledWith('wallet');
  });

  it('stays where the user is when they choose not now', async () => {
    mocks.confirm.mockResolvedValue(false);

    await offerCreditTopUp({ reason: 'Blocked.' });

    expect(mocks.navigateToModule).not.toHaveBeenCalled();
    expect(mocks.requestSettingsSection).not.toHaveBeenCalled();
  });

  it('does not open the wallet when leaving the current screen was cancelled', async () => {
    mocks.confirm.mockResolvedValue(true);
    mocks.navigateToModule.mockResolvedValue(false);

    await offerCreditTopUp({ reason: 'Blocked.' });

    expect(mocks.requestSettingsSection).not.toHaveBeenCalled();
  });

  it('opens one offer at a time and at most once a minute', async () => {
    let answer: (value: boolean) => void = () => undefined;
    mocks.confirm.mockImplementation(() => new Promise<boolean>((resolve) => { answer = resolve; }));

    const first = offerCreditTopUp({ reason: 'Blocked.' });
    await vi.waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    await offerCreditTopUp({ reason: 'Blocked again.' });
    answer(false);
    await first;
    await offerCreditTopUp({ reason: 'Blocked a third time.' });

    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });

  it('writes a message from the credit numbers when the server gives no reason', () => {
    expect(creditTopUpMessage({ creditsRequired: 2000, creditBalance: 40 }))
      .toBe('This needs 2,000 credits and your wallet has 40. Buy a credit pack to keep going.');
    expect(creditTopUpMessage({})).toBe("Your plan can't pay for this. Buy a credit pack to keep going.");
  });
});
