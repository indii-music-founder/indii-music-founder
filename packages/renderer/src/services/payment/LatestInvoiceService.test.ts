import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ getLatestInvoice: vi.fn() }));
vi.mock('@/services/payment/PaymentService', () => ({ getLatestInvoice: mocks.getLatestInvoice }));

import {
    LatestInvoiceError,
    formatInvoiceTotal,
    loadLatestInvoice,
    stripeHostedUrl,
} from '@/services/payment/LatestInvoiceService';

const serverInvoice = {
    invoiceId: 'in_1',
    invoiceNumber: 'INDII-0042',
    status: 'paid',
    created: 1_796_000_000_000,
    dueDate: null,
    periodStart: 1_795_000_000_000,
    periodEnd: 1_797_600_000_000,
    customerName: 'A. Artist',
    customerEmail: 'artist@example.com',
    lines: [{ description: 'Studio plan', quantity: 1, unitAmount: 2900, amount: 2900 }],
    subtotal: 2900,
    tax: 0,
    total: 2900,
    currency: 'usd',
    pdfUrl: 'https://pay.stripe.com/invoice/acct_1/test_abc/pdf',
};

const functionsError = (code: string) => Object.assign(new Error(code), { code: `functions/${code}` });

describe('LatestInvoiceService (ISSUE-1824)', () => {
    beforeEach(() => mocks.getLatestInvoice.mockReset());

    it('returns what Stripe holds, with the total left in cents', async () => {
        mocks.getLatestInvoice.mockResolvedValueOnce(serverInvoice);

        await expect(loadLatestInvoice()).resolves.toEqual({
            invoiceNumber: 'INDII-0042',
            status: 'paid',
            createdMs: 1_796_000_000_000,
            totalMinor: 2900,
            currency: 'usd',
            pdfUrl: 'https://pay.stripe.com/invoice/acct_1/test_abc/pdf',
        });
        expect(mocks.getLatestInvoice).toHaveBeenCalledWith();
    });

    it('returns null when the account has no paid invoice, no subscription or no Stripe customer', async () => {
        mocks.getLatestInvoice.mockRejectedValueOnce(functionsError('not-found'));
        await expect(loadLatestInvoice()).resolves.toBeNull();

        mocks.getLatestInvoice.mockRejectedValueOnce(functionsError('failed-precondition'));
        await expect(loadLatestInvoice()).resolves.toBeNull();
    });

    it('reports any other failure as a failure, never as "no invoice"', async () => {
        for (const code of ['internal', 'unavailable', 'permission-denied', 'unauthenticated']) {
            mocks.getLatestInvoice.mockRejectedValueOnce(functionsError(code));
            await expect(loadLatestInvoice()).rejects.toBeInstanceOf(LatestInvoiceError);
        }
        mocks.getLatestInvoice.mockRejectedValueOnce(new Error('network down'));
        await expect(loadLatestInvoice()).rejects.toBeInstanceOf(LatestInvoiceError);
    });

    it('refuses a reply it cannot read instead of showing part of it', async () => {
        for (const bad of [{}, { ...serverInvoice, total: 29.5 }, { ...serverInvoice, total: -1 }, { ...serverInvoice, invoiceNumber: '' }, { ...serverInvoice, currency: 'dollars' }, null]) {
            mocks.getLatestInvoice.mockResolvedValueOnce(bad);
            await expect(loadLatestInvoice()).rejects.toBeInstanceOf(LatestInvoiceError);
        }
    });

    it('links only to Stripe\'s own https pages', async () => {
        expect(stripeHostedUrl('https://pay.stripe.com/invoice/x/pdf')).toBe('https://pay.stripe.com/invoice/x/pdf');
        expect(stripeHostedUrl('https://stripe.com/x')).toBe('https://stripe.com/x');
        for (const bad of ['http://pay.stripe.com/x', 'https://stripe.com.evil.example/x', 'https://evilstripe.com/x', 'javascript:alert(1)', '', null, undefined, 42]) {
            expect(stripeHostedUrl(bad)).toBeNull();
        }

        mocks.getLatestInvoice.mockResolvedValueOnce({ ...serverInvoice, pdfUrl: 'https://stripe.com.evil.example/pdf' });
        await expect(loadLatestInvoice()).resolves.toMatchObject({ pdfUrl: null });
        mocks.getLatestInvoice.mockResolvedValueOnce({ ...serverInvoice, pdfUrl: null });
        await expect(loadLatestInvoice()).resolves.toMatchObject({ pdfUrl: null });
    });

    it('formats cents as money, and whole-unit currencies as they are', () => {
        expect(formatInvoiceTotal(2900, 'usd')).toBe('$29.00');
        expect(formatInvoiceTotal(250000, 'USD')).toBe('$2,500.00');
        expect(formatInvoiceTotal(0, 'usd')).toBe('$0.00');
        expect(formatInvoiceTotal(3000, 'jpy')).toBe('¥3,000');
    });
});
