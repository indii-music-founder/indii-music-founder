import React, { useCallback, useEffect, useId, useState } from 'react';
import { CalendarClock, Loader2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import type { PayoutCadence, PayoutSchedule } from '@indii/shared';
import { useStore } from '@/core/store';
import {
    dollarsToMicros,
    microsToDollars,
    readPayoutSchedule,
    savePayoutSchedule,
} from '@/services/finance/PayoutScheduleService';
import { signingErrorMessage } from '@/services/legal/AgreementSigningService';

/**
 * Owner's payout schedule for a release (BOS plan §4.1): how often signed
 * collaborators are paid and the smallest amount worth sending. The server
 * refuses until every track's split is locked and signed in indii, and says
 * why. Saving a schedule moves no money; each payout still needs approval.
 */

const CADENCE_LABELS: Record<PayoutCadence, string> = {
    on_statement: 'When each royalty statement arrives',
    monthly: 'Monthly',
    quarterly: 'Quarterly',
};

type Load =
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; schedule: PayoutSchedule | null };

export function ReleasePayoutSchedulePanel({ releaseId }: { releaseId: string }) {
    const { uid } = useStore(useShallow(state => ({ uid: state.user?.uid ?? null })));
    const [load, setLoad] = useState<Load>({ kind: 'loading' });
    const [cadence, setCadence] = useState<PayoutCadence>('monthly');
    const [minimum, setMinimum] = useState('0.00');
    const [busy, setBusy] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [saved, setSaved] = useState(false);
    const cadenceId = useId();
    const minimumId = useId();

    const refresh = useCallback(async () => {
        if (!uid) return;
        try {
            const schedule = await readPayoutSchedule(uid, releaseId);
            setLoad({ kind: 'ready', schedule });
            if (schedule) {
                setCadence(schedule.cadence);
                setMinimum(microsToDollars(schedule.minimumPayoutMicros));
            }
        } catch (error) {
            setLoad({ kind: 'error', message: signingErrorMessage(error) });
        }
    }, [uid, releaseId]);

    useEffect(() => {
        setLoad({ kind: 'loading' });
        setSaved(false);
        setSaveError(null);
        void refresh();
    }, [refresh]);

    const minimumMicros = dollarsToMicros(minimum);

    const handleSave = async (event: React.FormEvent) => {
        event.preventDefault();
        if (minimumMicros === null || busy) return;
        setBusy(true);
        setSaveError(null);
        setSaved(false);
        try {
            await savePayoutSchedule({ releaseId, cadence, minimumPayoutMicros: minimumMicros });
            setSaved(true);
            await refresh();
        } catch (error) {
            setSaveError(signingErrorMessage(error));
        } finally {
            setBusy(false);
        }
    };

    const schedule = load.kind === 'ready' ? load.schedule : null;

    return (
        <section className="bg-[#121212] border border-gray-800 rounded-2xl p-6 shadow-xl" aria-labelledby={`payout-schedule-${releaseId}`}>
            <h3 id={`payout-schedule-${releaseId}`} className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 px-1 flex items-center justify-between">
                Payout schedule
                <CalendarClock size={14} className="text-gray-700" aria-hidden="true" />
            </h3>

            {!uid ? (
                <p className="text-sm text-gray-500">Sign in to manage payouts.</p>
            ) : load.kind === 'loading' ? (
                <div className="flex justify-center py-4" role="status" aria-label="Loading payout schedule">
                    <Loader2 size={16} className="animate-spin text-gray-500" aria-hidden="true" />
                </div>
            ) : load.kind === 'error' ? (
                <div role="alert" className="text-sm text-red-400 space-y-2">
                    <p>{load.message}</p>
                    <button type="button" onClick={() => void refresh()} className="underline text-gray-300">Try again</button>
                </div>
            ) : (
                <form className="space-y-4" onSubmit={event => void handleSave(event)}>
                    <p className="text-sm text-gray-400" role="status">
                        {schedule
                            ? `Paying ${schedule.payeeUids.length} ${schedule.payeeUids.length === 1 ? 'person' : 'people'} across ${schedule.receipts.length} ${schedule.receipts.length === 1 ? 'track' : 'tracks'}, from the signed split sheets.`
                            : 'Once everyone has signed the split sheet, choose how often they get paid. Nothing is paid until you approve each payout.'}
                    </p>
                    <div>
                        <label htmlFor={cadenceId} className="block text-xs font-semibold text-gray-300 mb-1">How often</label>
                        <select
                            id={cadenceId}
                            value={cadence}
                            onChange={event => setCadence(event.target.value as PayoutCadence)}
                            className="w-full rounded-lg bg-black/40 border border-gray-800 px-2 py-2 text-sm text-gray-200"
                        >
                            {(Object.keys(CADENCE_LABELS) as PayoutCadence[]).map(value => (
                                <option key={value} value={value}>{CADENCE_LABELS[value]}</option>
                            ))}
                        </select>
                    </div>
                    <div>
                        <label htmlFor={minimumId} className="block text-xs font-semibold text-gray-300 mb-1">Smallest payout (USD)</label>
                        <input
                            id={minimumId}
                            inputMode="decimal"
                            value={minimum}
                            onChange={event => setMinimum(event.target.value)}
                            aria-invalid={minimumMicros === null}
                            className="w-full rounded-lg bg-black/40 border border-gray-800 px-2 py-2 text-sm text-gray-200"
                        />
                        <p className="text-[11px] text-gray-500 mt-1">
                            {minimumMicros === null ? 'Enter an amount like 25 or 25.00.' : 'Smaller amounts wait and are added to the next payout.'}
                        </p>
                    </div>
                    <button
                        type="submit"
                        disabled={busy || minimumMicros === null}
                        className="w-full rounded-xl bg-white text-black font-bold text-sm py-2.5 disabled:opacity-40"
                    >
                        {busy ? 'Saving…' : schedule ? 'Update schedule' : 'Save schedule'}
                    </button>
                    {saved && <p className="text-sm text-green-400" role="status">Schedule saved.</p>}
                    {saveError && <p className="text-sm text-red-400" role="alert">{saveError}</p>}
                </form>
            )}
        </section>
    );
}
