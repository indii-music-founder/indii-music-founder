import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  confirm: vi.fn(),
  checkAndReserve: vi.fn(),
}));

vi.mock('@/components/ui/ConfirmDialog', () => ({
  ConfirmDialog: { call: mocks.confirm },
}));

vi.mock('@/services/billing/CostControlService', () => ({
  CostControlService: { checkAndReserve: mocks.checkAndReserve },
}));

vi.mock('@/utils/logger', () => ({
  logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import {
  fullQualityOfferMessage,
  reserveWithFullQualityOffer,
  resetFullQualityOfferForTests,
} from '@/services/billing/fullQualityOffer';

const adjustment = {
  plan: 'Start',
  requested: { model: 'pro', size: '4k' },
  applied: { model: 'lite', size: '720p' },
};

const offer = {
  allowed: false,
  remainingBudget: 5,
  dailyUsed: 0,
  monthlyUsed: 0,
  creditsRequired: 480,
  creditBalance: 900,
  planAdjustment: adjustment,
};

const request = {
  operationType: 'video' as const,
  estimatedCost: 1.2,
  userId: 'user-1',
  metadata: { model: 'pro', resolution: '4k' },
};

describe('reserveWithFullQualityOffer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetFullQualityOfferForTests();
  });

  it('asks the server for the offer and reserves once when the plan runs the request as asked', async () => {
    mocks.checkAndReserve.mockResolvedValueOnce({ allowed: true, operationId: 'op-1', remainingBudget: 5, dailyUsed: 0, monthlyUsed: 0 });

    const result = await reserveWithFullQualityOffer(request, 'video');

    expect(result).toMatchObject({ allowed: true, operationId: 'op-1' });
    expect(mocks.checkAndReserve).toHaveBeenCalledTimes(1);
    expect(mocks.checkAndReserve.mock.calls[0]![0].metadata).toMatchObject({ offerPlanMediaChoice: true, model: 'pro' });
    expect(mocks.confirm).not.toHaveBeenCalled();
  });

  it('pays with credits for the full-quality version when the user chooses it', async () => {
    mocks.checkAndReserve
      .mockResolvedValueOnce(offer)
      .mockResolvedValueOnce({ allowed: true, operationId: 'op-2', fundedBy: 'credits', creditsCharged: 480 });
    mocks.confirm.mockResolvedValueOnce(true);

    const result = await reserveWithFullQualityOffer(request, 'video');

    expect(result).toMatchObject({ allowed: true, fundedBy: 'credits' });
    expect(mocks.confirm).toHaveBeenCalledWith(expect.objectContaining({
      confirmText: 'Use credits for full quality',
      cancelText: 'Use my plan',
    }));
    expect(mocks.checkAndReserve.mock.calls[1]![0].metadata).toMatchObject({ payWithCredits: true });
  });

  it('runs on the plan when the user keeps the plan version', async () => {
    mocks.checkAndReserve
      .mockResolvedValueOnce(offer)
      .mockResolvedValueOnce({ allowed: true, operationId: 'op-3' });
    mocks.confirm.mockResolvedValueOnce(false);

    await reserveWithFullQualityOffer(request, 'video');

    const second = mocks.checkAndReserve.mock.calls[1]![0].metadata;
    expect(second).toMatchObject({ planMediaChoice: 'plan' });
    expect(second.payWithCredits).toBeUndefined();
  });

  it('asks once for requests made together and remembers the answer briefly', async () => {
    mocks.checkAndReserve.mockImplementation(async (req: { metadata: Record<string, unknown> }) => (
      req.metadata.payWithCredits ? { allowed: true, operationId: 'op' } : offer
    ));
    let answer: (value: boolean) => void = () => {};
    mocks.confirm.mockImplementationOnce(() => new Promise<boolean>((resolve) => { answer = resolve; }));

    const batch = Promise.all([
      reserveWithFullQualityOffer(request, 'video'),
      reserveWithFullQualityOffer(request, 'video'),
    ]);
    await vi.waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1));
    answer(true);
    await batch;
    await reserveWithFullQualityOffer(request, 'video');

    expect(mocks.confirm).toHaveBeenCalledTimes(1);
  });

  it('asks again when the same model and size would cost more credits', async () => {
    mocks.checkAndReserve
      .mockResolvedValueOnce(offer)
      .mockResolvedValueOnce({ allowed: true, operationId: 'op-a' })
      .mockResolvedValueOnce({ ...offer, creditsRequired: 1440 })
      .mockResolvedValueOnce({ allowed: true, operationId: 'op-b' });
    mocks.confirm.mockResolvedValue(true);

    await reserveWithFullQualityOffer(request, 'video');
    await reserveWithFullQualityOffer({ ...request, estimatedCost: 3.6 }, 'video');

    expect(mocks.confirm).toHaveBeenCalledTimes(2);
    expect(mocks.confirm.mock.calls[1]![0].message).toContain('1,440 credits');
  });

  it('asks another signed-in user again', async () => {
    mocks.checkAndReserve.mockImplementation(async (req: { metadata: Record<string, unknown> }) => (
      req.metadata.payWithCredits ? { allowed: true, operationId: 'op' } : offer
    ));
    mocks.confirm.mockResolvedValue(true);

    await reserveWithFullQualityOffer(request, 'video');
    await reserveWithFullQualityOffer({ ...request, userId: 'user-2' }, 'video');

    expect(mocks.confirm).toHaveBeenCalledTimes(2);
  });

  it('does not offer again after a refusal that is not a plan cut', async () => {
    mocks.checkAndReserve.mockResolvedValueOnce({ allowed: false, reason: 'Hourly limit', remainingBudget: 0, dailyUsed: 0, monthlyUsed: 0 });

    const result = await reserveWithFullQualityOffer(request, 'video');

    expect(result).toMatchObject({ allowed: false, reason: 'Hourly limit' });
    expect(mocks.checkAndReserve).toHaveBeenCalledTimes(1);
    expect(mocks.confirm).not.toHaveBeenCalled();
  });
});

describe('fullQualityOfferMessage', () => {
  it('names the plan version, the asked-for version and the cost', () => {
    expect(fullQualityOfferMessage('video', adjustment, 480, 900)).toBe(
      'Your Start plan makes this video with Veo Lite at 720p. '
      + 'Use 480 credits to make it with Veo Pro at 4K, as you asked? Your wallet has 900 credits.',
    );
    expect(fullQualityOfferMessage('image', {
      plan: 'Build', requested: { model: 'pro', size: '4K' }, applied: { model: 'pro', size: '2K' },
    }, 96)).toBe('Your Build plan makes this image with Pro at 2K. Use 96 credits to make it with Pro at 4K, as you asked?');
  });
});
