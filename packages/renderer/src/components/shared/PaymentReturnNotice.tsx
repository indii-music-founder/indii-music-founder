import React, { useEffect, useState } from 'react';
import { AlertTriangle, Check, Info, Loader2, X } from 'lucide-react';
import { useStore } from '@/core/store';
import {
    clearPendingCreditSession,
    describePaymentReturn,
    isVerifiablePaymentReturn,
    parsePaymentReturn,
    readPendingCreditSession,
    stripPaymentReturnParams,
    PAYMENT_CONFIRMATION_WINDOW_MS,
    type PaymentReturnPhase,
    type PaymentServerState,
} from '@/services/payment/paymentReturn';
import {
    watchCreditPackPayment,
    watchFounderPayment,
    watchMarketplacePurchase,
    watchSubscriptionPayment,
} from '@/services/payment/PaymentReturnStatusService';

const PHASE_STYLE: Record<PaymentReturnPhase, string> = {
    confirmed: 'border-emerald-400/30 bg-emerald-950/90 text-emerald-100',
    confirming: 'border-white/15 bg-neutral-900/95 text-gray-100',
    delayed: 'border-amber-400/30 bg-amber-950/90 text-amber-100',
    unverified: 'border-white/15 bg-neutral-900/95 text-gray-100',
    cancelled: 'border-white/15 bg-neutral-900/95 text-gray-100',
};

function PhaseIcon({ phase }: { phase: PaymentReturnPhase }) {
    if (phase === 'confirmed') return <Check size={14} className="mt-0.5 shrink-0 text-emerald-300" aria-hidden="true" />;
    if (phase === 'confirming') return <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin" aria-hidden="true" />;
    if (phase === 'delayed') return <AlertTriangle size={14} className="mt-0.5 shrink-0 text-amber-300" aria-hidden="true" />;
    return <Info size={14} className="mt-0.5 shrink-0 text-gray-400" aria-hidden="true" />;
}

/**
 * Tells a buyer what happened after Stripe sends them back (ISSUE-1828).
 *
 * The URL parameter only says a checkout ended. "Payment received" is shown
 * solely from the server's record, so typing `?payment=success` confirms nothing.
 */
export function PaymentReturnNotice() {
    const uid = useStore(state => state.user?.uid ?? null);
    // Read once at first render, before any URL sync can rewrite the address.
    const [paymentReturn] = useState(() => {
        if (typeof window === 'undefined') return null;
        const parsed = parsePaymentReturn(window.location.search);
        if (parsed?.kind !== 'credit_pack') return parsed;
        // The wallet remembered which checkout this tab started; the URL does not say.
        const creditSessionId = readPendingCreditSession();
        return creditSessionId ? { ...parsed, creditSessionId } : parsed;
    });
    const [serverState, setServerState] = useState<PaymentServerState>('unknown');
    const [startedAt] = useState(() => Date.now());
    const [elapsedMs, setElapsedMs] = useState(0);
    const [dismissed, setDismissed] = useState(false);

    // Remove the result from the address so a reload or a shared link does not replay it.
    useEffect(() => {
        if (!paymentReturn) return;
        const cleaned = stripPaymentReturnParams(window.location.search);
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${cleaned}${window.location.hash}`);
    }, [paymentReturn]);

    const verifiable = paymentReturn !== null && isVerifiablePaymentReturn(paymentReturn);
    const kind = paymentReturn?.kind ?? null;
    const creditSessionId = paymentReturn?.creditSessionId ?? null;
    const purchaseSessionId = paymentReturn?.purchaseSessionId ?? null;

    useEffect(() => {
        if (!verifiable || !uid || dismissed) return;
        if (kind === 'founder') return watchFounderPayment(uid, setServerState);
        if (kind === 'credit_pack' && creditSessionId) {
            return watchCreditPackPayment(uid, creditSessionId, setServerState);
        }
        if (kind === 'purchase' && purchaseSessionId) {
            return watchMarketplacePurchase(uid, purchaseSessionId, setServerState);
        }
        if (kind === 'subscription') return watchSubscriptionPayment(uid, setServerState);
        return undefined;
    }, [verifiable, kind, creditSessionId, purchaseSessionId, uid, dismissed]);

    // The remembered checkout is single-use: forget it once the return is settled.
    const creditReturnSettled = kind === 'credit_pack'
        && (paymentReturn?.outcome === 'cancelled' || serverState === 'confirmed' || dismissed);
    useEffect(() => {
        if (creditReturnSettled) clearPendingCreditSession();
    }, [creditReturnSettled]);

    const waiting = verifiable && serverState === 'unknown' && !dismissed
        && elapsedMs < PAYMENT_CONFIRMATION_WINDOW_MS;

    useEffect(() => {
        if (!waiting) return;
        const timer = setInterval(() => { setElapsedMs(Date.now() - startedAt); }, 1_000);
        return () => { clearInterval(timer); };
    }, [waiting, startedAt]);

    if (!paymentReturn || dismissed) return null;

    const view = describePaymentReturn(paymentReturn, serverState, elapsedMs);

    return (
        <div
            role="status"
            aria-live="polite"
            data-testid="payment-return-notice"
            data-phase={view.phase}
            className={`fixed left-1/2 top-4 z-[70] flex w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-start gap-2 rounded-lg border px-3 py-2 shadow-lg backdrop-blur ${PHASE_STYLE[view.phase]}`}
        >
            <PhaseIcon phase={view.phase} />
            <div className="min-w-0 flex-1">
                <p className="text-xs font-semibold">{view.title}</p>
                <p className="mt-0.5 text-xs opacity-80">{view.body}</p>
            </div>
            <button
                type="button"
                onClick={() => setDismissed(true)}
                aria-label="Dismiss payment status"
                className="shrink-0 rounded p-0.5 opacity-70 hover:opacity-100 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/60"
            >
                <X size={14} aria-hidden="true" />
            </button>
        </div>
    );
}
