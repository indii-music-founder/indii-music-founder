import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { CollaboratorView } from '@indii/shared';

const mocks = vi.hoisted(() => ({
    storeState: { user: null, setModule: vi.fn(), userProfile: null, setUserProfile: vi.fn() } as {
        user: Record<string, unknown> | null;
        setModule: ReturnType<typeof vi.fn>;
        userProfile: Record<string, unknown> | null;
        setUserProfile: ReturnType<typeof vi.fn>;
    },
    loadCollaboratorView: vi.fn(),
    startPayoutSetup: vi.fn(),
    goToStripe: vi.fn(),
}));
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
}));
vi.mock('@/services/legal/CollaboratorService', async () => {
    const actual = await vi.importActual<typeof import('@/services/legal/CollaboratorService')>('@/services/legal/CollaboratorService');
    return { ...actual, loadCollaboratorView: mocks.loadCollaboratorView, startPayoutSetup: mocks.startPayoutSetup, goToStripe: mocks.goToStripe };
});

import CollaborationsPage from '@/modules/legal/collaborations/CollaborationsPage';

const id = (n: string) => `owner-1_agr_${n.repeat(40)}`;
const view: CollaboratorView = {
    agreements: [
        {
            collaborationId: id('a'), agreementId: `agr_${'a'.repeat(40)}`, songTitle: 'Water Finds a Way', holderName: 'Ada Writer',
            signedAt: '2026-12-04T12:00:00.000Z', status: 'awaiting_others', signedCount: 1, signerCount: 3,
            shares: [{ section: 'composition', role: 'songwriter', shareBasisUnits: 500_000 }, { section: 'recording', role: 'artist', shareBasisUnits: 125_000 }],
        },
        {
            collaborationId: id('b'), agreementId: `agr_${'b'.repeat(40)}`, songTitle: 'Old Song', holderName: 'Ada Writer',
            signedAt: '2026-11-01T12:00:00.000Z', status: 'cancelled', signedCount: 0, signerCount: 2, shares: [],
        },
    ],
    payouts: [
        { payoutPeriod: '2026-11', amountMicros: 12_340_000, state: 'sent', attempt: 2, occurredAt: '2026-12-02T10:00:00.000Z', fromSongs: ['Water Finds a Way'] },
        { payoutPeriod: '2026-10', amountMicros: 5_000_000, state: 'failed', attempt: 1, occurredAt: '2026-11-03T10:00:00.000Z', fromSongs: ['Water Finds a Way'] },
    ],
    waiting: [
        { payoutPeriod: '2026-11', amountMicros: 7_500_000, reason: 'no_payout_account', stagedAt: '2026-12-01T09:00:00.000Z', fromSongs: ['Water Finds a Way'] },
    ],
    payoutAccount: 'not_linked',
    truncated: false,
};
const httpsError = (code: string, message: string) => Object.assign(new Error(message), { code: `functions/${code}` });

beforeEach(() => {
    mocks.storeState.user = { uid: 'uid-ada', isAnonymous: false, email: 'ada@example.com', emailVerified: true };
    mocks.storeState.setModule = vi.fn().mockResolvedValue(undefined);
    mocks.storeState.userProfile = { id: 'uid-ada', uid: 'uid-ada', homeModule: 'collaborations' };
    mocks.storeState.setUserProfile = vi.fn();
    mocks.loadCollaboratorView.mockReset().mockResolvedValue(view);
    mocks.startPayoutSetup.mockReset();
    mocks.goToStripe.mockReset();
    window.history.replaceState(null, '', '/collaborations');
});
afterEach(() => window.history.replaceState(null, '', '/'));

describe('CollaborationsPage', () => {
    it('shows each sheet with its status and only this person\'s shares, and every payout with its outcome', async () => {
        render(<CollaborationsPage />);
        const water = (await screen.findByRole('heading', { name: 'Water Finds a Way' })).closest('li')!;
        expect(within(water).getByText('Waiting on others')).toBeInTheDocument();
        expect(within(water).getByText('1 of 3 have signed. It takes effect when everyone has.')).toBeInTheDocument();
        expect(within(water).getByText('Your share, Song (songwriter)').nextSibling).toHaveTextContent('50%');
        expect(within(water).getByText('Your share, Recording (artist)').nextSibling).toHaveTextContent('12.5%');

        const old = screen.getByRole('heading', { name: 'Old Song' }).closest('li')!;
        expect(within(old).getByText('Cancelled')).toBeInTheDocument();
        expect(within(old).getByText(/your signature no longer applies/)).toBeInTheDocument();
        expect(within(old).queryByRole('button', { name: 'Read what you signed' })).toBeNull();

        expect(screen.getByText('$12.34')).toBeInTheDocument();
        expect(screen.getByText(/^Sent /)).toBeInTheDocument();
        expect(screen.getByText('$5.00').closest('li')).toHaveTextContent('the artist can retry');
        const sent = (screen.getByRole('heading', { name: 'Payouts to you' }).closest('section'))!;
        expect(within(sent).getAllByText(/Period 2026-1\d · Water Finds a Way/)).toHaveLength(2);
        expect(mocks.loadCollaboratorView).toHaveBeenCalledWith();
    });

    it('loads the exact signed text only when asked, for that one sheet', async () => {
        const user = userEvent.setup();
        mocks.loadCollaboratorView.mockResolvedValueOnce(view).mockResolvedValueOnce({
            ...view,
            agreements: [{ ...view.agreements[0]!, text: 'SPLIT SHEET\nAda Writer 50%', textHash: 'f'.repeat(64) }, view.agreements[1]!],
        });
        render(<CollaborationsPage />);
        await user.click(await screen.findByRole('button', { name: 'Read what you signed' }));
        expect(await screen.findByLabelText('Signed text of Water Finds a Way')).toHaveTextContent('Ada Writer 50%');
        expect(mocks.loadCollaboratorView).toHaveBeenLastCalledWith(id('a'));
        await user.click(screen.getByRole('button', { name: 'Hide what you signed' }));
        expect(screen.queryByLabelText('Signed text of Water Finds a Way')).toBeNull();
    });

    it('sends the person to Stripe for payout setup, and explains a failure without leaving', async () => {
        const user = userEvent.setup();
        mocks.startPayoutSetup.mockResolvedValueOnce('https://connect.stripe.com/setup/abc');
        const { unmount } = render(<CollaborationsPage />);
        await user.click(await screen.findByRole('button', { name: 'Set up payouts' }));
        expect(mocks.goToStripe).toHaveBeenCalledWith('https://connect.stripe.com/setup/abc');
        // The page is leaving for Stripe, so the button stays busy rather than inviting a second click.
        expect(screen.getByRole('button', { name: 'Set up payouts' })).toBeDisabled();
        unmount();

        mocks.startPayoutSetup.mockRejectedValueOnce(httpsError('internal', 'stripe secret missing'));
        render(<CollaborationsPage />);
        await user.click(await screen.findByRole('button', { name: 'Set up payouts' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong on our side');
        expect(screen.queryByText(/stripe secret/)).toBeNull();
        expect(mocks.goToStripe).toHaveBeenCalledTimes(1);
    });

    it('says when the person is back from Stripe and the account is linked', async () => {
        window.history.replaceState(null, '', '/collaborations?payouts=return');
        mocks.loadCollaboratorView.mockResolvedValue({ ...view, payoutAccount: 'linked' });
        render(<CollaborationsPage />);
        expect(await screen.findByText('Payout account linked')).toBeInTheDocument();
        expect(screen.getByText(/You are back from Stripe/)).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Continue on Stripe' })).toBeInTheDocument();
    });

    it('shows money waiting on this person\'s payout setup and says why nothing has been sent', async () => {
        render(<CollaborationsPage />);
        const section = (await screen.findByRole('heading', { name: 'Waiting for your payout setup' })).closest('section')!;
        expect(within(section).getByText('$7.50')).toBeInTheDocument();
        expect(within(section).getByText('Needs your payout account')).toBeInTheDocument();
        expect(within(section).getByText(/Period 2026-11 · Water Finds a Way · staged/)).toBeInTheDocument();
        expect(within(section).getByText(/until every person on them can be paid/)).toBeInTheDocument();
    });

    it('has plain empty states and offers the person their own workspace', async () => {
        const user = userEvent.setup();
        mocks.loadCollaboratorView.mockResolvedValue({ agreements: [], payouts: [], waiting: [], payoutAccount: 'not_linked', truncated: false });
        render(<CollaborationsPage />);
        expect(await screen.findByText('You have not signed a split sheet for another artist yet.')).toBeInTheDocument();
        expect(screen.getByText(/^No payouts yet/)).toBeInTheDocument();
        expect(screen.queryByRole('heading', { name: 'Waiting for your payout setup' })).not.toBeInTheDocument();
        await user.click(screen.getByRole('button', { name: 'Set up my artist workspace' }));
        expect(mocks.storeState.setModule).toHaveBeenCalledWith('onboarding');
        // From now on the account opens on the studio, not on its split sheets.
        expect(mocks.storeState.setUserProfile).toHaveBeenCalledWith({ id: 'uid-ada', uid: 'uid-ada', homeModule: 'studio' });
    });

    it('asks guests and unverified accounts to fix their account first, and loads nothing', async () => {
        mocks.storeState.user = { uid: 'anon', isAnonymous: true };
        const { unmount } = render(<CollaborationsPage />);
        expect(screen.getByRole('alert')).toHaveTextContent('Guest sessions have no split sheets');
        unmount();
        mocks.storeState.user = { uid: 'uid-ada', isAnonymous: false, email: 'ada@example.com', emailVerified: false };
        render(<CollaborationsPage />);
        expect(screen.getByRole('alert')).toHaveTextContent('Verify your email address first');
        expect(mocks.loadCollaboratorView).not.toHaveBeenCalled();
    });

    it('shows a refusal in plain words and can try again', async () => {
        const user = userEvent.setup();
        mocks.loadCollaboratorView.mockRejectedValueOnce(httpsError('resource-exhausted', 'Too many requests. Try again shortly.'));
        render(<CollaborationsPage />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Too many requests. Try again shortly.');
        await user.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByRole('heading', { name: 'Water Finds a Way' })).toBeInTheDocument();
    });
});
