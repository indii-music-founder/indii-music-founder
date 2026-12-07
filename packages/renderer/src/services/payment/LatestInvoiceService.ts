import { z } from 'zod';
import { getLatestInvoice } from '@/services/payment/PaymentService';

/**
 * The subscriber's most recent paid invoice, as Stripe holds it (ISSUE-1824).
 *
 * The server (`generateInvoice`) reads the invoice from Stripe for the signed-in
 * account's own customer record. Nothing here is computed or assumed: an
 * account with no paid invoice gets `null`, never a placeholder.
 */

const InvoiceSchema = z.object({
    invoiceNumber: z.string().min(1),
    status: z.string().min(1),
    created: z.number().int().positive(),
    total: z.number().int().nonnegative(),
    currency: z.string().length(3),
    pdfUrl: z.string().nullable().optional(),
});

export interface LatestInvoice {
    invoiceNumber: string;
    status: string;
    /** When Stripe created the invoice, in milliseconds. */
    createdMs: number;
    /** Total in the currency's smallest unit (cents for USD). */
    totalMinor: number;
    /** Lower-case ISO code, as Stripe returns it. */
    currency: string;
    /** Stripe's hosted PDF, or null when Stripe gave none or the link is not Stripe's. */
    pdfUrl: string | null;
}

/** A problem reading the invoice; the message is written for the person. */
export class LatestInvoiceError extends Error {
    override name = 'LatestInvoiceError';
}

/** Stripe's own https pages only; anything else is dropped rather than linked. */
export function stripeHostedUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value);
        const onStripe = url.hostname === 'stripe.com' || url.hostname.endsWith('.stripe.com');
        return url.protocol === 'https:' && onStripe ? value : null;
    } catch {
        return null;
    }
}

// Stripe amounts for these currencies are already whole units.
const ZERO_DECIMAL = new Set(['bif', 'clp', 'djf', 'gnf', 'jpy', 'kmf', 'krw', 'mga', 'pyg', 'rwf', 'ugx', 'vnd', 'vuv', 'xaf', 'xof', 'xpf']);

export function formatInvoiceTotal(totalMinor: number, currency: string): string {
    const code = currency.toLowerCase();
    const amount = ZERO_DECIMAL.has(code) ? totalMinor : totalMinor / 100;
    return new Intl.NumberFormat('en-US', { style: 'currency', currency: code.toUpperCase() }).format(amount);
}

function errorCode(error: unknown): string {
    return typeof error === 'object' && error !== null && typeof (error as { code?: unknown }).code === 'string'
        ? (error as { code: string }).code
        : '';
}

/**
 * The latest paid invoice, or `null` when the account has none (no
 * subscription record, no Stripe customer, or no paid invoice yet).
 */
export async function loadLatestInvoice(): Promise<LatestInvoice | null> {
    let data: unknown;
    try {
        data = await getLatestInvoice();
    } catch (error) {
        const code = errorCode(error);
        if (code === 'functions/not-found' || code === 'functions/failed-precondition') return null;
        throw new LatestInvoiceError('Your latest invoice could not be loaded. Try again in a minute.');
    }
    const parsed = InvoiceSchema.safeParse(data);
    if (!parsed.success) throw new LatestInvoiceError('Your latest invoice could not be read. Try again in a minute.');
    return {
        invoiceNumber: parsed.data.invoiceNumber,
        status: parsed.data.status,
        createdMs: parsed.data.created,
        totalMinor: parsed.data.total,
        currency: parsed.data.currency.toLowerCase(),
        pdfUrl: stripeHostedUrl(parsed.data.pdfUrl),
    };
}
