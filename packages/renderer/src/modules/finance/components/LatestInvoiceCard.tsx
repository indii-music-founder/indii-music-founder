import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, FileText, Loader2 } from 'lucide-react';
import {
    formatInvoiceTotal,
    loadLatestInvoice,
    type LatestInvoice,
} from '@/services/payment/LatestInvoiceService';

/**
 * The subscriber's latest paid invoice, read from Stripe by the server
 * (ISSUE-1824). Shown under "Manage Billing" for a paid plan. An account with
 * no paid invoice is told so; a failed read is shown as a failure.
 */

type State =
    | { kind: 'loading' }
    | { kind: 'none' }
    | { kind: 'failed'; message: string }
    | { kind: 'loaded'; invoice: LatestInvoice };

export function LatestInvoiceCard() {
    const [state, setState] = useState<State>({ kind: 'loading' });

    // State changes only once the call settles, never synchronously inside the effect.
    const load = useCallback(() => loadLatestInvoice().then(
        invoice => setState(invoice ? { kind: 'loaded', invoice } : { kind: 'none' }),
        failure => setState({
            kind: 'failed',
            message: failure instanceof Error ? failure.message : 'Your latest invoice could not be loaded.',
        }),
    ), []);
    useEffect(() => {
        void load();
    }, [load]);
    const retry = () => {
        setState({ kind: 'loading' });
        void load();
    };

    return (
        <div className="rounded-xl border border-white/10 bg-white/[0.03] p-3" data-testid="latest-invoice-card">
            <p className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-widest text-gray-500">
                <FileText size={11} aria-hidden="true" /> Latest invoice
            </p>

            {state.kind === 'loading' && (
                <p role="status" className="mt-2 flex items-center gap-2 text-xs text-gray-400">
                    <Loader2 size={12} className="animate-spin" aria-hidden="true" /> Loading…
                </p>
            )}

            {state.kind === 'none' && (
                <p className="mt-2 text-xs text-gray-400">No paid subscription invoice yet.</p>
            )}

            {state.kind === 'failed' && (
                <div className="mt-2">
                    <p role="alert" className="text-xs text-red-300">{state.message}</p>
                    <button type="button" onClick={retry} className="mt-2 text-xs font-semibold text-gray-200 underline hover:text-white">
                        Try again
                    </button>
                </div>
            )}

            {state.kind === 'loaded' && (
                <div className="mt-2 space-y-1">
                    <div className="flex items-baseline justify-between gap-3">
                        <p className="text-sm font-semibold text-white">{formatInvoiceTotal(state.invoice.totalMinor, state.invoice.currency)}</p>
                        <p className="text-[10px] uppercase tracking-wider text-gray-400">{state.invoice.status}</p>
                    </div>
                    <p className="text-xs text-gray-400">
                        {state.invoice.invoiceNumber} · {new Date(state.invoice.createdMs).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                    </p>
                    {state.invoice.pdfUrl && (
                        <a
                            href={state.invoice.pdfUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-semibold text-gray-200 underline hover:text-white"
                        >
                            Open the PDF on Stripe <ExternalLink size={11} aria-hidden="true" />
                        </a>
                    )}
                </div>
            )}
        </div>
    );
}
