import React from 'react';
import { Globe } from 'lucide-react';

/* ================================================================== */
/*  Multi-currency ledger (ISSUE-1771)                                 */
/*                                                                     */
/*  This view has no data source yet. It used to show a table that was */
/*  always empty beside fixed exchange rates and a "sync" button that  */
/*  only changed a timestamp. It now says what is true: nothing is     */
/*  converted, because no live rate source is connected.               */
/* ================================================================== */

export function MultiCurrencyLedger() {
    return (
        <div className="space-y-4" data-testid="multi-currency-ledger">
            <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-lg bg-blue-500/10 flex items-center justify-center">
                    <Globe size={14} className="text-blue-400" aria-hidden="true" />
                </div>
                <div>
                    <h2 className="text-sm font-bold text-white">Multi-Currency Ledger</h2>
                    <p className="text-[10px] text-gray-500">Not connected yet</p>
                </div>
            </div>

            <div className="rounded-xl border border-white/5 bg-white/[0.02] px-4 py-6 text-center">
                <p className="text-xs font-semibold text-gray-400">No currency conversion is shown</p>
                <p className="mx-auto mt-1 max-w-md text-[11px] text-gray-600">
                    Your statement totals stay in the currency your distributor reports, and you can see them
                    under Royalties. Converting between currencies needs a live exchange-rate source, which is
                    not connected, so this screen shows no rates and no converted amounts.
                </p>
            </div>
        </div>
    );
}
