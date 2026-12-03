import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PayoutBatchesPanel } from '@/modules/finance/components/PayoutBatchesPanel';
import type { PayoutBatchView } from '@/services/finance/PayoutBatchService';

const mockConfirm = vi.fn();
vi.mock('@/components/ui/ConfirmDialog', () => ({
    ConfirmDialog: { call: (...args: unknown[]) => mockConfirm(...args) },
}));

const mockList = vi.fn();
const mockApprove = vi.fn();
vi.mock('@/services/finance/PayoutBatchService', async importOriginal => ({
    ...(await importOriginal<typeof import('@/services/finance/PayoutBatchService')>()),
    listPayoutBatches: (...args: unknown[]) => mockList(...args),
    approvePayoutBatch: (...args: unknown[]) => mockApprove(...args),
}));

const storeState: { user: { uid: string } | null } = { user: { uid: 'owner-1' } };
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: typeof storeState) => unknown) => selector(storeState),
}));

function batch(overrides: Partial<PayoutBatchView> = {}): PayoutBatchView {
    return {
        id: 'pb_1',
        payoutPeriod: '2026-11',
        status: 'staged_pending_approval',
        revision: 1,
        contentHash: 'hash-1',
        stagedNetMicros: 80_000_000,
        carriedForwardMicros: 0,
        heldNetMicros: 0,
        awaitingAllocationNetMicros: 0,
        recoupmentAppliedMicros: 0,
        recipients: [
            { uid: 'owner-1', name: 'You', role: 'owner', amountMicros: 50_000_000, accountStatus: 'verified' },
            { uid: 'collab-1', name: 'Dana Producer', role: 'collaborator', amountMicros: 30_000_000, accountStatus: 'verified' },
        ],
        waits: [],
        held: [],
        ...overrides,
    };
}

describe('PayoutBatchesPanel', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        storeState.user = { uid: 'owner-1' };
    });

    it('shows each payee and amount for a staged batch', async () => {
        mockList.mockResolvedValue([batch()]);
        render(<PayoutBatchesPanel />);
        expect(await screen.findByText('November 2026')).toBeInTheDocument();
        expect(mockList).toHaveBeenCalledWith('owner-1');
        expect(screen.getByText('Ready for your approval')).toBeInTheDocument();
        expect(screen.getByText('Dana Producer')).toBeInTheDocument();
        expect(screen.getByText('$30.00')).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Approve $80.00' })).toBeInTheDocument();
    });

    it('sends nothing when the owner cancels the confirmation', async () => {
        mockList.mockResolvedValue([batch()]);
        mockConfirm.mockResolvedValue(false);
        render(<PayoutBatchesPanel />);
        fireEvent.click(await screen.findByRole('button', { name: 'Approve $80.00' }));
        await waitFor(() => expect(mockConfirm).toHaveBeenCalledTimes(1));
        expect(mockConfirm.mock.calls[0]![0]).toMatchObject({ confirmText: 'Approve and send' });
        expect(mockConfirm.mock.calls[0]![0].message).toContain('Send $80.00 to 2 people for November 2026');
        expect(mockApprove).not.toHaveBeenCalled();
    });

    it('approves with the hash of the figures shown and reports the result', async () => {
        mockList.mockResolvedValueOnce([batch()]).mockResolvedValueOnce([batch({ status: 'settled' })]);
        mockConfirm.mockResolvedValue(true);
        mockApprove.mockResolvedValue({ payoutBatchId: 'pb_1', approvedNow: true, status: 'settled', payees: [
            { payeeUid: 'owner-1', amountMicros: 50_000_000, state: 'settled' },
            { payeeUid: 'collab-1', amountMicros: 30_000_000, state: 'settled' },
        ] });
        render(<PayoutBatchesPanel />);
        fireEvent.click(await screen.findByRole('button', { name: 'Approve $80.00' }));
        expect(await screen.findByText('All 2 payments sent.')).toBeInTheDocument();
        expect(mockApprove).toHaveBeenCalledWith({ payoutBatchId: 'pb_1', contentHash: 'hash-1' });
        expect(await screen.findByText('Paid')).toBeInTheDocument();
    });

    it('shows the server reason when the batch changed since it was shown', async () => {
        mockList.mockResolvedValue([batch()]);
        mockConfirm.mockResolvedValue(true);
        mockApprove.mockRejectedValue({ code: 'functions/aborted', message: 'This payout changed since you opened it. Review it again.' });
        render(<PayoutBatchesPanel />);
        fireEvent.click(await screen.findByRole('button', { name: 'Approve $80.00' }));
        expect(await screen.findByRole('alert')).toHaveTextContent('This payout changed since you opened it. Review it again.');
    });

    it('offers to resend unpaid payments with the approved hash, and shows failures', async () => {
        mockList.mockResolvedValue([batch({
            status: 'partially_settled',
            contentHash: 'hash-2',
            approvedContentHash: 'hash-1',
            recipients: [
                { uid: 'owner-1', name: 'You', role: 'owner', amountMicros: 50_000_000, accountStatus: 'verified', transferState: 'settled' },
                { uid: 'collab-1', name: 'Dana Producer', role: 'collaborator', amountMicros: 30_000_000, accountStatus: 'verified', transferState: 'failed', transferError: 'Account closed' },
            ],
        })]);
        mockConfirm.mockResolvedValue(true);
        mockApprove.mockResolvedValue({ payoutBatchId: 'pb_1', approvedNow: false, status: 'partially_settled', payees: [
            { payeeUid: 'owner-1', amountMicros: 50_000_000, state: 'settled' },
            { payeeUid: 'collab-1', amountMicros: 30_000_000, state: 'failed', error: 'Account closed' },
        ] });
        render(<PayoutBatchesPanel />);
        expect(await screen.findByText('Failed: Account closed')).toBeInTheDocument();
        expect(screen.queryByRole('button', { name: /^Approve/ })).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Send unpaid payments' }));
        expect(await screen.findByText('1 of 2 payments sent. The rest can be sent again below.')).toBeInTheDocument();
        expect(mockApprove).toHaveBeenCalledWith({ payoutBatchId: 'pb_1', contentHash: 'hash-1' });
    });

    it('explains waits, holds, recoupment and unallocated earnings in plain words', async () => {
        mockList.mockResolvedValue([batch({
            status: 'carried_forward',
            recipients: [],
            recoupmentAppliedMicros: 12_000_000,
            awaitingAllocationNetMicros: 4_000_000,
            waits: [{ uid: 'collab-1', name: 'Dana Producer', releaseId: 'rel-1', amountMicros: 3_000_000, reason: 'waiting_for_quarter_end' }],
            held: [{ isrc: 'USABC2600001', netMicros: 9_000_000, reason: 'multi_party_locked_split' }],
        })]);
        render(<PayoutBatchesPanel />);
        expect(await screen.findByText('Nothing due this time')).toBeInTheDocument();
        expect(screen.getByText('Dana Producer: $3.00 waits for the end of the quarter.')).toBeInTheDocument();
        expect(screen.getByText(/Held: \$9\.00 for USABC2600001, because not everyone on the split sheet has signed/)).toBeInTheDocument();
        expect(screen.getByText(/\$12\.00 of costs came out of your share/)).toBeInTheDocument();
        expect(screen.getByText(/\$4\.00 from new statements waits/)).toBeInTheDocument();
        expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });

    it('shows an empty state, and a retryable error without leaking internals', async () => {
        mockList.mockResolvedValueOnce([]);
        const { unmount } = render(<PayoutBatchesPanel />);
        expect(await screen.findByText(/No payouts yet/)).toBeInTheDocument();
        unmount();

        mockList.mockRejectedValueOnce(new Error('internal stack')).mockResolvedValueOnce([batch()]);
        render(<PayoutBatchesPanel />);
        expect(await screen.findByRole('alert')).toHaveTextContent('Nothing was paid');
        expect(screen.queryByText(/internal stack/)).not.toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('November 2026')).toBeInTheDocument();
    });

    it('asks a signed-out visitor to sign in and reads nothing', () => {
        storeState.user = null;
        render(<PayoutBatchesPanel />);
        expect(screen.getByText('Sign in to see payouts.')).toBeInTheDocument();
        expect(mockList).not.toHaveBeenCalled();
    });
});
