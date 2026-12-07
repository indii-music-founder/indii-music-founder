import { useState } from 'react';
import { Loader2, Wallet } from 'lucide-react';
import {
    collaboratorErrorMessage,
    goToStripe,
    startPayoutSetup,
    type PayoutReturnPage,
} from '@/services/legal/CollaboratorService';

/**
 * This account's own Stripe payout account: whether one is linked, and the way
 * to Stripe's setup page. Shown on the collaborator's page and in Finance.
 *
 * `returnState` is what Stripe's return link carried (`?payouts=return` or
 * `?payouts=refresh`). Coming back from Stripe does not mean setup is done, so
 * the wording never says it is.
 */
export interface PayoutAccountCardProps {
    linked: boolean;
    returnState: string | null;
    /** The page Stripe sends the person back to. */
    returnTo: PayoutReturnPage;
    /** Who pays into this account, in one sentence, for an account with none linked. */
    notLinkedHint: string;
}

export function PayoutAccountCard({ linked, returnState, returnTo, notLinkedHint }: PayoutAccountCardProps) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const begin = async () => {
        setBusy(true);
        setError(null);
        try {
            goToStripe(await startPayoutSetup(returnTo));
        } catch (failure) {
            setError(collaboratorErrorMessage(failure));
            setBusy(false);
        }
    };
    return (
        <div className="rounded-lg border border-white/10 bg-black/30 p-4">
            {returnState === 'return' && <p role="status" className="text-xs text-green-300 mb-2">You are back from Stripe. If Stripe still needs details from you, continue below.</p>}
            {returnState === 'refresh' && <p role="status" className="text-xs text-amber-300 mb-2">That Stripe setup link expired. Continue below for a fresh one.</p>}
            <div className="flex items-start gap-3">
                <Wallet size={16} className="mt-0.5 text-amber-400 shrink-0" aria-hidden="true" />
                <div className="flex-1">
                    <p className="text-sm font-semibold">{linked ? 'Payout account linked' : 'Set up payouts'}</p>
                    <p className="text-xs text-gray-400 mt-0.5">
                        {linked ? 'Stripe may still need details from you before money can arrive.' : notLinkedHint}
                    </p>
                </div>
            </div>
            {error && <p role="alert" className="text-xs text-red-400 mt-2">{error}</p>}
            <button
                type="button"
                onClick={() => void begin()}
                disabled={busy}
                className="mt-3 rounded-lg bg-amber-500 text-black font-semibold px-3 py-1.5 text-sm disabled:opacity-40 flex items-center gap-2"
            >
                {busy && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                {linked ? 'Continue on Stripe' : 'Set up payouts'}
            </button>
        </div>
    );
}
