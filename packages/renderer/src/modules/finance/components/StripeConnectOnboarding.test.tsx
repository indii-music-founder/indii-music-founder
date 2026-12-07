import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';

const service = vi.hoisted(() => ({
    loadCollaboratorView: vi.fn(),
    startPayoutSetup: vi.fn(),
    goToStripe: vi.fn(),
}));

vi.mock('@/services/legal/CollaboratorService', () => ({
    loadCollaboratorView: service.loadCollaboratorView,
    startPayoutSetup: service.startPayoutSetup,
    goToStripe: service.goToStripe,
    collaboratorErrorMessage: (error: unknown) => (error instanceof Error ? error.message : 'Something went wrong.'),
}));

import { StripeConnectOnboarding } from '@/modules/finance/components/StripeConnectOnboarding';

const view = (payoutAccount: 'linked' | 'not_linked') => ({ agreements: [], payouts: [], waiting: [], payoutAccount, truncated: false });

function visit(search: string) {
    window.history.replaceState({}, '', `/finance${search}`);
}

describe('Finance payout account (ISSUE-1778)', () => {
    beforeEach(() => {
        service.loadCollaboratorView.mockReset();
        service.startPayoutSetup.mockReset();
        service.goToStripe.mockReset();
        visit('?tab=onboarding');
    });
    afterEach(() => visit(''));

    it('offers setup when the server says no account is linked, and returns to Finance', async () => {
        service.loadCollaboratorView.mockResolvedValue(view('not_linked'));
        service.startPayoutSetup.mockResolvedValue('https://connect.stripe.com/setup/e/abc');
        render(<StripeConnectOnboarding />);

        fireEvent.click(await screen.findByRole('button', { name: 'Set up payouts' }));

        await waitFor(() => expect(service.goToStripe).toHaveBeenCalledWith('https://connect.stripe.com/setup/e/abc'));
        expect(service.startPayoutSetup).toHaveBeenCalledWith('finance');
    });

    it('says the account is linked only when the server says so, without claiming it is ready', async () => {
        service.loadCollaboratorView.mockResolvedValue(view('linked'));
        render(<StripeConnectOnboarding />);

        expect(await screen.findByText('Payout account linked')).toBeInTheDocument();
        expect(screen.getByText('Stripe may still need details from you before money can arrive.')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Continue on Stripe' })).toBeInTheDocument();
    });

    it('acknowledges a return from Stripe without calling setup finished', async () => {
        visit('?tab=onboarding&payouts=return');
        service.loadCollaboratorView.mockResolvedValue(view('linked'));
        render(<StripeConnectOnboarding />);

        expect(await screen.findByText('You are back from Stripe. If Stripe still needs details from you, continue below.')).toBeInTheDocument();
    });

    it('says an expired setup link expired', async () => {
        visit('?tab=onboarding&payouts=refresh');
        service.loadCollaboratorView.mockResolvedValue(view('not_linked'));
        render(<StripeConnectOnboarding />);

        expect(await screen.findByText('That Stripe setup link expired. Continue below for a fresh one.')).toBeInTheDocument();
    });

    it('shows the failure and a retry when the status cannot be read, and no setup button', async () => {
        service.loadCollaboratorView.mockRejectedValueOnce(new Error('Verify your email address first.'));
        service.loadCollaboratorView.mockResolvedValueOnce(view('not_linked'));
        render(<StripeConnectOnboarding />);

        expect(await screen.findByRole('alert')).toHaveTextContent('Verify your email address first.');
        expect(screen.queryByRole('button', { name: 'Set up payouts' })).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('button', { name: 'Set up payouts' })).toBeInTheDocument();
    });

    it('shows a failed start in place, and stays on the page', async () => {
        service.loadCollaboratorView.mockResolvedValue(view('not_linked'));
        service.startPayoutSetup.mockRejectedValue(new Error('Stripe did not return a setup link. Try again in a minute.'));
        render(<StripeConnectOnboarding />);

        fireEvent.click(await screen.findByRole('button', { name: 'Set up payouts' }));

        expect(await screen.findByRole('alert')).toHaveTextContent('Stripe did not return a setup link.');
        expect(service.goToStripe).not.toHaveBeenCalled();
    });
});
