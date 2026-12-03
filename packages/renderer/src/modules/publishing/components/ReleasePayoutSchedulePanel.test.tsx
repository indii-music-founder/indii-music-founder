import React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
    storeState: { user: { uid: 'owner-1' } as { uid: string } | null },
    readPayoutSchedule: vi.fn(),
    savePayoutSchedule: vi.fn(),
}));
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
}));
vi.mock('@/services/finance/PayoutScheduleService', async () => {
    const actual = await vi.importActual<typeof import('@/services/finance/PayoutScheduleService')>('@/services/finance/PayoutScheduleService');
    return { ...actual, readPayoutSchedule: mocks.readPayoutSchedule, savePayoutSchedule: mocks.savePayoutSchedule };
});

import { ReleasePayoutSchedulePanel } from '@/modules/publishing/components/ReleasePayoutSchedulePanel';

const savedSchedule = {
    schemaVersion: 'payout-schedule.v1',
    ownerUid: 'owner-1',
    releaseId: 'rel-1',
    cadence: 'quarterly',
    minimumPayoutMicros: 25_500_000,
    receipts: [{ masterHash: 'm1', ledgerReceiptId: 'led_v1_dddddddd01' }, { masterHash: 'm2', ledgerReceiptId: 'led_v1_dddddddd02' }],
    payeeUids: ['owner-1', 'u-ben', 'u-cy'],
    createdAt: '2026-12-03T10:00:00.000Z',
    updatedAt: '2026-12-03T10:00:00.000Z',
};
const httpsError = (code: string, message: string) => Object.assign(new Error(message), { code: `functions/${code}` });

beforeEach(() => {
    mocks.storeState.user = { uid: 'owner-1' };
    mocks.readPayoutSchedule.mockReset().mockResolvedValue(null);
    mocks.savePayoutSchedule.mockReset();
});

describe('ReleasePayoutSchedulePanel', () => {
    it('saves the chosen cadence and minimum as exact micros', async () => {
        mocks.savePayoutSchedule.mockResolvedValue({ releaseId: 'rel-1', cadence: 'monthly', minimumPayoutMicros: 19_990_000, payeeUids: ['owner-1'], trackCount: 1, created: true });
        const user = userEvent.setup();
        render(<ReleasePayoutSchedulePanel releaseId="rel-1" />);

        expect(await screen.findByText(/Nothing is paid until you approve each payout/)).toBeInTheDocument();
        await user.selectOptions(screen.getByLabelText('How often'), 'monthly');
        const minimum = screen.getByLabelText('Smallest payout (USD)');
        await user.clear(minimum);
        await user.type(minimum, '19.99');
        await user.click(screen.getByRole('button', { name: 'Save schedule' }));

        await waitFor(() => expect(mocks.savePayoutSchedule).toHaveBeenCalledWith({ releaseId: 'rel-1', cadence: 'monthly', minimumPayoutMicros: 19_990_000 }));
        expect(await screen.findByText('Schedule saved.')).toBeInTheDocument();
        expect(mocks.readPayoutSchedule).toHaveBeenCalledTimes(2);
    });

    it('shows the saved schedule and who it pays', async () => {
        mocks.readPayoutSchedule.mockResolvedValue(savedSchedule);
        render(<ReleasePayoutSchedulePanel releaseId="rel-1" />);

        expect(await screen.findByText('Paying 3 people across 2 tracks, from the signed split sheets.')).toBeInTheDocument();
        expect(screen.getByLabelText('How often')).toHaveValue('quarterly');
        expect(screen.getByLabelText('Smallest payout (USD)')).toHaveValue('25.50');
        expect(screen.getByRole('button', { name: 'Update schedule' })).toBeEnabled();
    });

    it("shows the server's reason when the split sheet is not fully signed", async () => {
        mocks.savePayoutSchedule.mockRejectedValue(httpsError('failed-precondition', '1 recording share(s) on ISRC USABC2600002 were not signed with an indii account. Have everyone sign the split sheet in indii, then try again.'));
        const user = userEvent.setup();
        render(<ReleasePayoutSchedulePanel releaseId="rel-1" />);

        await user.click(await screen.findByRole('button', { name: 'Save schedule' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('were not signed with an indii account');
    });

    it('will not send an amount it cannot read exactly', async () => {
        const user = userEvent.setup();
        render(<ReleasePayoutSchedulePanel releaseId="rel-1" />);

        const minimum = await screen.findByLabelText('Smallest payout (USD)');
        for (const bad of ['12.345', '-5', 'ten', '1e3']) {
            await user.clear(minimum);
            await user.type(minimum, bad);
            expect(screen.getByRole('button', { name: 'Save schedule' })).toBeDisabled();
            expect(minimum).toHaveAttribute('aria-invalid', 'true');
        }
        expect(mocks.savePayoutSchedule).not.toHaveBeenCalled();
    });

    it('asks a signed-out visitor to sign in and reads nothing', () => {
        mocks.storeState.user = null;
        render(<ReleasePayoutSchedulePanel releaseId="rel-1" />);
        expect(screen.getByText('Sign in to manage payouts.')).toBeInTheDocument();
        expect(mocks.readPayoutSchedule).not.toHaveBeenCalled();
    });
});
