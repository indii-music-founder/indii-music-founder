import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import { SubscriptionTier } from '@/services/subscription/SubscriptionTier';

const createCheckoutSession = vi.fn();

vi.mock('@/modules/finance/hooks/useSubscription', () => ({
    useSubscription: () => ({
        subscription: { tier: SubscriptionTier.FREE, status: 'active' },
        usage: null,
        loading: false,
        error: null,
        createCheckoutSession,
        getPortalUrl: vi.fn(),
        refresh: vi.fn(),
    }),
}));

const aiAllowanceState = vi.hoisted(() => ({ current: { status: 'loading' } as unknown }));
vi.mock('@/modules/finance/hooks/useAiAllowance', () => ({ useAiAllowance: () => aiAllowanceState.current }));

vi.mock('@/modules/finance/components/LatestInvoiceCard', () => ({ LatestInvoiceCard: () => null }));

import { SubscriptionTab } from '@/modules/finance/components/SubscriptionTab';

describe('SubscriptionTab plan purchase', () => {
    beforeEach(() => {
        createCheckoutSession.mockReset();
    });

    it('offers only the three paid plans; Free and the Founding seat are not sold here', () => {
        render(<SubscriptionTab />);
        expect(screen.getByTestId('tier-upgrade-start')).toBeInTheDocument();
        expect(screen.getByTestId('tier-upgrade-build')).toBeInTheDocument();
        expect(screen.getByTestId('tier-upgrade-scale')).toBeInTheDocument();
        expect(screen.queryByTestId('tier-upgrade-free')).not.toBeInTheDocument();
        expect(screen.queryByTestId('tier-upgrade-founder')).not.toBeInTheDocument();
    });

    it('defaults to monthly pricing and sends monthly to checkout', () => {
        render(<SubscriptionTab />);
        expect(screen.getByTestId('billing-period-monthly')).toHaveAttribute('aria-checked', 'true');

        const scalePrice = screen.getByTestId('tier-price-scale');
        expect(within(scalePrice).getByText('$110')).toBeInTheDocument();
        expect(within(scalePrice).getByText('/month')).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('tier-upgrade-scale'));
        expect(createCheckoutSession).toHaveBeenCalledWith(SubscriptionTier.SCALE, 'monthly');
    });

    it('prices yearly at ten months every year and sends annual to checkout', () => {
        render(<SubscriptionTab />);
        fireEvent.click(screen.getByTestId('billing-period-annual'));

        const buildPrice = screen.getByTestId('tier-price-build');
        expect(within(buildPrice).getByText('$550')).toBeInTheDocument();
        expect(within(buildPrice).getByText(/Renews at \$550 a year until you cancel/)).toBeInTheDocument();

        fireEvent.click(screen.getByTestId('tier-upgrade-build'));
        expect(createCheckoutSession).toHaveBeenCalledWith(SubscriptionTier.BUILD, 'annual');
    });

    describe('AI allowance', () => {
        const usage = {
            imagesGenerated: 1, imagesPerMonth: 40, videoDurationMinutes: 0, videoTotalMinutes: 1,
            aiChatTokensUsed: 0, aiChatTokensPerMonth: 1, storageUsedGB: 0.5, storageTotalGB: 10,
        };

        it('shows the percent of the month used and no dollar amount', async () => {
            const hook = await import('@/modules/finance/hooks/useSubscription');
            vi.spyOn(hook, 'useSubscription').mockReturnValue({
                subscription: { tier: SubscriptionTier.BUILD, status: 'active' }, usage, loading: false, error: null,
                createCheckoutSession, getPortalUrl: vi.fn(), refresh: vi.fn(),
            } as never);
            aiAllowanceState.current = { status: 'ready', allowance: { percentUsed: 42, included: true } };
            render(<SubscriptionTab />);
            const row = screen.getByTestId('ai-allowance');
            expect(within(row).getByText('42% used')).toBeInTheDocument();
            expect(row.textContent).not.toMatch(/\$/);
            expect(screen.getByText('0.50 / 10GB')).toBeInTheDocument();
        });

        it('says when the plan includes no indii-paid AI, and when the read failed', async () => {
            const hook = await import('@/modules/finance/hooks/useSubscription');
            vi.spyOn(hook, 'useSubscription').mockReturnValue({
                subscription: { tier: SubscriptionTier.FREE, status: 'active' }, usage, loading: false, error: null,
                createCheckoutSession, getPortalUrl: vi.fn(), refresh: vi.fn(),
            } as never);
            aiAllowanceState.current = { status: 'ready', allowance: { percentUsed: 0, included: false } };
            const { unmount } = render(<SubscriptionTab />);
            expect(screen.getByText('Not included')).toBeInTheDocument();
            unmount();
            aiAllowanceState.current = { status: 'unavailable' };
            render(<SubscriptionTab />);
            expect(screen.getByText("We couldn't load this month's use just now.")).toBeInTheDocument();
        });
    });
});
