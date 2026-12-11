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
});
