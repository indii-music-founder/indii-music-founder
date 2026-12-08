import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    getStatus: vi.fn(),
    connect: vi.fn(),
    setModule: vi.fn(),
}));

vi.mock('@/services/marketing/MetaAdConnectionService', () => ({
    getMetaAdAccountStatus: mocks.getStatus,
    connectMetaAdAccount: mocks.connect,
}));
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: { setModule: typeof mocks.setModule }) => unknown) => selector({ setModule: mocks.setModule }),
}));

import AdBuyingPanel from '@/modules/marketing/components/AdBuyingPanel';

describe('AdBuyingPanel (ISSUE-1776)', () => {
    beforeEach(() => vi.clearAllMocks());

    it('offers a working Connect button when no Meta ad account is connected', async () => {
        mocks.getStatus.mockResolvedValue({ kind: 'not_connected' });
        mocks.connect.mockReturnValue(new Promise(() => {}));
        render(<AdBuyingPanel />);

        const button = await screen.findByRole('button', { name: 'Connect Meta ad account' });
        expect(button).toBeEnabled();
        fireEvent.click(button);
        expect(mocks.connect).toHaveBeenCalledTimes(1);
        expect(await screen.findByRole('button', { name: 'Opening Meta…' })).toBeDisabled();
        expect(screen.queryByText(/Coming Soon/i)).not.toBeInTheDocument();
    });

    it("shows the server's ad account once connected, with no connect button", async () => {
        mocks.getStatus.mockResolvedValue({ kind: 'connected', adAccountId: '1234567890', instagramUsername: 'indii_music' });
        render(<AdBuyingPanel />);

        expect(await screen.findByText('Meta ad account connected')).toBeInTheDocument();
        expect(screen.getByText('1234567890')).toBeInTheDocument();
        expect(screen.getByText(/@indii_music/)).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Connect Meta|Reconnect Meta/ })).not.toBeInTheDocument();
    });

    it('says plainly when Instagram is connected but Meta shared no ad account', async () => {
        mocks.getStatus.mockResolvedValue({ kind: 'no_ad_account' });
        render(<AdBuyingPanel />);

        expect(await screen.findByText('No ad account on your Meta connection')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reconnect Meta' })).toBeEnabled();
    });

    it('asks to reconnect when the Meta connection expired', async () => {
        mocks.getStatus.mockResolvedValue({ kind: 'expired' });
        render(<AdBuyingPanel />);
        expect(await screen.findByText('Your Meta connection expired')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Reconnect Meta' })).toBeEnabled();
    });

    it('shows the reason when Meta cannot be opened and lets the artist try again', async () => {
        mocks.getStatus.mockResolvedValue({ kind: 'not_connected' });
        mocks.connect.mockRejectedValue(new Error('Instagram connection is temporarily unavailable. Please contact support.'));
        render(<AdBuyingPanel />);

        fireEvent.click(await screen.findByRole('button', { name: 'Connect Meta ad account' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('temporarily unavailable');
        expect(screen.getByRole('button', { name: 'Connect Meta ad account' })).toBeEnabled();
    });

    it('does not pretend to know the state when the check fails, and can check again', async () => {
        mocks.getStatus.mockResolvedValueOnce({ kind: 'unavailable' }).mockResolvedValueOnce({ kind: 'not_connected' });
        render(<AdBuyingPanel />);

        fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
        expect(await screen.findByRole('button', { name: 'Connect Meta ad account' })).toBeInTheDocument();
        expect(mocks.getStatus).toHaveBeenCalledTimes(2);
    });

    it('has no inert targeting controls or local campaign toggles, and points to the real launch path', async () => {
        mocks.getStatus.mockResolvedValue({ kind: 'connected', adAccountId: '1' });
        render(<AdBuyingPanel />);
        await screen.findByText('Meta ad account connected');

        expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /Pause|Resume/ })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Open Creative Studio' }));
        expect(mocks.setModule).toHaveBeenCalledWith('creative');
    });
});
