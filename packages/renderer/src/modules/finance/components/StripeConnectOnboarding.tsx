import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, Loader2, Wallet } from 'lucide-react';
import { collaboratorErrorMessage, loadCollaboratorView } from '@/services/legal/CollaboratorService';
import { PayoutAccountCard } from '@/modules/legal/collaborations/PayoutAccountCard';

/**
 * Finance → Payout account (ISSUE-1778).
 *
 * This account's own Stripe payout account, and where Stripe sends the person
 * back to after setup (`/finance?tab=onboarding&payouts=return|refresh`).
 * Whether an account is linked comes from the server's record of the caller;
 * nothing here is assumed.
 *
 * Collaborators do not appear here: each sets up their own account from the
 * page they reach after signing a split sheet, and a payout batch names anyone
 * who cannot be paid yet.
 */
export function StripeConnectOnboarding() {
    const returnState = useMemo(
        () => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('payouts')),
        [],
    );
    const [linked, setLinked] = useState<boolean | null>(null);
    const [error, setError] = useState<string | null>(null);

    // State changes only once the call settles, never synchronously inside the effect.
    const load = useCallback(() => loadCollaboratorView().then(
        view => {
            setError(null);
            setLinked(view.payoutAccount === 'linked');
        },
        failure => setError(collaboratorErrorMessage(failure)),
    ), []);
    useEffect(() => {
        void load();
    }, [load]);
    const retry = () => {
        setError(null);
        void load();
    };

    return (
        <div className="space-y-4 max-w-xl" data-testid="finance-payout-account">
            <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-amber-500/10 flex items-center justify-center">
                    <Wallet size={14} className="text-amber-400" aria-hidden="true" />
                </div>
                <div>
                    <h2 className="text-sm font-bold text-white">Payout account</h2>
                    <p className="text-[10px] text-gray-500">Where Stripe sends money owed to you</p>
                </div>
            </div>

            {error ? (
                <div role="alert" className="rounded-lg border border-red-500/20 bg-red-500/5 p-4">
                    <p className="flex items-start gap-2 text-xs text-red-300">
                        <AlertCircle size={13} className="mt-0.5 shrink-0" aria-hidden="true" />
                        <span>{error}</span>
                    </p>
                    <button
                        type="button"
                        onClick={retry}
                        className="mt-3 rounded-lg bg-white/10 hover:bg-white/15 px-3 py-1.5 text-xs font-semibold text-white"
                    >
                        Try again
                    </button>
                </div>
            ) : linked === null ? (
                <p role="status" className="flex items-center gap-2 text-xs text-gray-400">
                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                    Checking your payout account…
                </p>
            ) : (
                <PayoutAccountCard
                    linked={linked}
                    returnState={returnState}
                    returnTo="finance"
                    notLinkedHint="Your share of a payout reaches you through Stripe. Setup takes a few minutes on Stripe's site."
                />
            )}

            <p className="text-xs text-gray-500 leading-relaxed">
                Collaborators set up their own payout accounts from the page they reach after signing a split sheet.
                A payout batch in the Payouts tab names anyone who cannot be paid yet.
            </p>
        </div>
    );
}
