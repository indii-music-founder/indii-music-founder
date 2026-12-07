import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';

const mocks = vi.hoisted(() => ({ loadLatestInvoice: vi.fn() }));
vi.mock('@/services/payment/LatestInvoiceService', async importOriginal => {
    const actual = await importOriginal<typeof import('@/services/payment/LatestInvoiceService')>();
    return { ...actual, loadLatestInvoice: mocks.loadLatestInvoice };
});

import { LatestInvoiceCard } from '@/modules/finance/components/LatestInvoiceCard';

const invoice = {
    invoiceNumber: 'INDII-0042',
    status: 'paid',
    createdMs: Date.UTC(2026, 10, 15, 18),
    totalMinor: 2900,
    currency: 'usd',
    pdfUrl: 'https://pay.stripe.com/invoice/acct_1/test_abc/pdf',
};

describe('LatestInvoiceCard (ISSUE-1824)', () => {
    beforeEach(() => mocks.loadLatestInvoice.mockReset());

    it('shows the invoice Stripe holds and links to its PDF', async () => {
        mocks.loadLatestInvoice.mockResolvedValue(invoice);
        render(<LatestInvoiceCard />);

        expect(await screen.findByText('$29.00')).toBeInTheDocument();
        expect(screen.getByText(/INDII-0042 · Nov 15, 2026/)).toBeInTheDocument();
        expect(screen.getByText('paid')).toBeInTheDocument();
        const link = screen.getByRole('link', { name: /open the pdf on stripe/i });
        expect(link).toHaveAttribute('href', invoice.pdfUrl);
        expect(link).toHaveAttribute('rel', 'noopener noreferrer');
    });

    it('offers no link when Stripe gave no PDF', async () => {
        mocks.loadLatestInvoice.mockResolvedValue({ ...invoice, pdfUrl: null });
        render(<LatestInvoiceCard />);

        expect(await screen.findByText('$29.00')).toBeInTheDocument();
        expect(screen.queryByRole('link')).not.toBeInTheDocument();
    });

    it('says there is no invoice when there is none, with no amount', async () => {
        mocks.loadLatestInvoice.mockResolvedValue(null);
        render(<LatestInvoiceCard />);

        expect(await screen.findByText('No paid subscription invoice yet.')).toBeInTheDocument();
        expect(screen.queryByText(/\$/)).not.toBeInTheDocument();
    });

    it('shows a failed read as a failure and can retry', async () => {
        mocks.loadLatestInvoice.mockRejectedValueOnce(new Error('Your latest invoice could not be loaded. Try again in a minute.'));
        mocks.loadLatestInvoice.mockResolvedValueOnce(invoice);
        render(<LatestInvoiceCard />);

        expect(await screen.findByRole('alert')).toHaveTextContent('could not be loaded');
        expect(screen.queryByText('No paid subscription invoice yet.')).not.toBeInTheDocument();

        fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
        expect(await screen.findByText('$29.00')).toBeInTheDocument();
    });
});
