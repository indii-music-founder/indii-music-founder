import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Wallet } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/core/store';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
    approvePayoutBatch,
    awaitingFunding,
    centsToMicros,
    createPayoutFundingCheckout,
    formatUsdMicros,
    isStripeCheckoutUrl,
    listPayoutBatches,
    PAYOUT_FUNDING_RETURN_PARAM,
    payoutErrorMessage,
    payoutFundingReturnUrls,
    type PayoutBatchView,
} from '@/services/finance/PayoutBatchService';

/**
 * The owner's payout batches (BOS plan §4.2): what each person gets this
 * time, what waits and why, and what is held. Nothing is paid until the owner
 * approves the exact figures shown here. The owner keeps their own share;
 * they pay collaborators' shares by card (Stripe Checkout), plus card
 * processing so each collaborator gets their full share, and the payments go
 * out once that card payment clears.
 */

const STATUS_TEXT: Record<PayoutBatchView['status'], string> = {
    staged_pending_approval: 'Ready for your approval',
    blocked_no_verified_recipients: 'Blocked: nobody on it can be paid yet',
    blocked_unpayable_recipient: 'Blocked: someone on it can’t be paid yet',
    carried_forward: 'Nothing due this time',
    approved: 'Approved, sending',
    executing: 'Some payments not sent yet',
    partially_settled: 'Partly paid',
    settled: 'Paid',
    unknown: 'Unknown state',
};

const WAIT_TEXT: Record<string, string> = {
    waiting_for_quarter_end: 'waits for the end of the quarter',
    below_minimum: 'is below the smallest payout, so it is added to the next one',
    under_one_cent: 'is under one cent, so it is added to the next one',
    owner_balance_negative: 'is negative, so it comes off later earnings',
};

const HELD_TEXT: Record<string, string> = {
    multi_party_locked_split: 'not everyone on the split sheet has signed in indii',
    invalid_ledger_receipt: 'its locked split record failed a check',
    negative_split_net: 'its earnings are negative on a shared split and need sorting out by hand',
    no_payout_schedule: 'its release has no payout schedule yet',
    schedule_out_of_date: 'its split changed after the payout schedule was saved; save the schedule again',
};

const TRANSFER_TEXT: Record<string, string> = {
    pending: 'Not sent yet',
    in_flight: 'Sending',
    settled: 'Paid',
    failed: 'Failed',
    kept: 'Kept by you',
};

const RETURN_TEXT: Record<string, { tone: 'ok' | 'error'; text: string }> = {
    paid: { tone: 'ok', text: 'Payment received. Your collaborators are paid as soon as Stripe confirms it, usually within a minute.' },
    cancelled: { tone: 'error', text: 'Payment cancelled. Nothing was charged and nothing was sent.' },
};

const usdCents = (cents: number) => formatUsdMicros(centsToMicros(cents));

function statusText(batch: PayoutBatchView): string {
    if (RESUMABLE.has(batch.status) && awaitingFunding(batch)) return 'Approved: waiting for your card payment';
    if (RESUMABLE.has(batch.status) && batch.funding?.state === 'mismatch') return 'Payment needs checking';
    if (batch.status === 'approved' && batch.funding?.state === 'funded') return 'Paid for, sending';
    return STATUS_TEXT[batch.status];
}

/** The approval question: what collaborators get, and what the owner keeps. */
function approvalMessage(batch: PayoutBatchView, month: string): string {
    const total = (role: 'owner' | 'collaborator') => batch.recipients.filter(recipient => recipient.role === role).reduce((sum, recipient) => sum + recipient.amountMicros, 0);
    const collaborators = batch.recipients.filter(recipient => recipient.role === 'collaborator').length;
    const kept = total('owner') > 0 ? ` You keep your ${formatUsdMicros(total('owner'))}.` : '';
    if (collaborators === 0) return `Approve ${month}?${kept} Nothing needs sending.`;
    return `Approve ${formatUsdMicros(total('collaborator'))} for ${collaborators} ${collaborators === 1 ? 'collaborator' : 'collaborators'} for ${month}?${kept} Next you pay the collaborators’ share by card, and it goes out once your payment clears.`;
}

const RESUMABLE: ReadonlySet<string> = new Set(['approved', 'executing', 'partially_settled']);

function monthLabel(period: string): string {
    const [year, month] = period.split('-').map(Number);
    if (!year || !month) return period;
    return new Date(Date.UTC(year, month - 1, 1)).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

type Load = { kind: 'loading' } | { kind: 'error'; message: string } | { kind: 'ready'; batches: PayoutBatchView[] };

export function PayoutBatchesPanel() {
    const { uid } = useStore(useShallow(state => ({ uid: state.user?.uid ?? null })));
    const [load, setLoad] = useState<Load>({ kind: 'loading' });
    const [busyId, setBusyId] = useState<string | null>(null);
    const [notice, setNotice] = useState<{ batchId: string; tone: 'ok' | 'error'; text: string } | null>(null);
    // How the owner came back from Stripe Checkout, read once from the URL.
    const [returnNotice, setReturnNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

    useEffect(() => {
        const url = new URL(window.location.href);
        const outcome = url.searchParams.get(PAYOUT_FUNDING_RETURN_PARAM);
        if (!outcome) return;
        setReturnNotice(RETURN_TEXT[outcome] ?? null);
        url.searchParams.delete(PAYOUT_FUNDING_RETURN_PARAM);
        window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
    }, []);

    const refresh = useCallback(async () => {
        if (!uid) return;
        try {
            setLoad({ kind: 'ready', batches: await listPayoutBatches(uid) });
        } catch (error) {
            setLoad({ kind: 'error', message: payoutErrorMessage(error) });
        }
    }, [uid]);

    useEffect(() => {
        setLoad({ kind: 'loading' });
        void refresh();
    }, [refresh]);

    const send = async (batch: PayoutBatchView, contentHash: string, resume: boolean) => {
        if (busyId) return;
        const confirmed = await ConfirmDialog.call({
            title: resume ? 'Send unpaid payments' : 'Approve payout',
            message: resume
                ? `Send the payments for ${monthLabel(batch.payoutPeriod)} that haven’t gone through yet? Anyone already paid is not paid again.`
                : approvalMessage(batch, monthLabel(batch.payoutPeriod)),
            confirmText: resume ? 'Send' : 'Approve',
        });
        if (!confirmed) return;
        setBusyId(batch.id);
        setNotice(null);
        try {
            const result = await approvePayoutBatch({ payoutBatchId: batch.id, contentHash });
            const sendable = result.payees.filter(payee => payee.state !== 'kept');
            const paid = sendable.filter(payee => payee.state === 'settled').length;
            setNotice(result.funding && awaitingFunding(result)
                ? { batchId: batch.id, tone: 'ok', text: `Approved. Next, pay ${usdCents(result.funding.totalCents)} by card to send your collaborators’ share.` }
                : sendable.length === 0
                    ? { batchId: batch.id, tone: 'ok', text: 'Approved. Your share stays with you; nothing needed sending.' }
                    : {
                        batchId: batch.id,
                        tone: paid === sendable.length ? 'ok' : 'error',
                        text: paid === sendable.length
                            ? `All ${paid} ${paid === 1 ? 'payment' : 'payments'} sent.`
                            : `${paid} of ${sendable.length} payments sent. The rest can be sent again below.`,
                    });
        } catch (error) {
            setNotice({ batchId: batch.id, tone: 'error', text: payoutErrorMessage(error) });
        } finally {
            setBusyId(null);
            await refresh();
        }
    };

    /** Opens Stripe Checkout for the collaborators' share plus card processing. */
    const pay = async (batch: PayoutBatchView) => {
        const funding = batch.funding;
        if (busyId || !funding) return;
        const confirmed = await ConfirmDialog.call({
            title: 'Pay collaborators',
            message: `Pay ${usdCents(funding.totalCents)} by card for ${monthLabel(batch.payoutPeriod)}? ${usdCents(funding.owedCents)} goes to your collaborators and ${usdCents(funding.feeCents)} covers card processing, so each gets their full share. You finish paying on Stripe.`,
            confirmText: 'Continue to payment',
        });
        if (!confirmed) return;
        setBusyId(batch.id);
        setNotice(null);
        try {
            const result = await createPayoutFundingCheckout({ payoutBatchId: batch.id, ...payoutFundingReturnUrls() });
            if (result.kind === 'processing') {
                setNotice({ batchId: batch.id, tone: 'ok', text: 'Your payment went through and is being confirmed. Your collaborators are paid as soon as it clears.' });
            } else if (isStripeCheckoutUrl(result.url)) {
                window.location.assign(result.url);
            } else {
                setNotice({ batchId: batch.id, tone: 'error', text: 'Something went wrong on our side. Nothing was charged. Try again in a minute.' });
            }
        } catch (error) {
            setNotice({ batchId: batch.id, tone: 'error', text: payoutErrorMessage(error) });
        } finally {
            setBusyId(null);
            await refresh();
        }
    };

    return (
        <section className="bg-[#121212] border border-gray-800 rounded-2xl p-6 shadow-xl space-y-4" aria-labelledby="payout-batches-heading">
            <h3 id="payout-batches-heading" className="text-xs font-bold text-gray-500 uppercase tracking-widest flex items-center justify-between">
                Payouts
                <Wallet size={14} className="text-gray-700" aria-hidden="true" />
            </h3>
            {returnNotice && (
                <p role={returnNotice.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${returnNotice.tone === 'error' ? 'text-amber-300' : 'text-green-400'}`}>{returnNotice.text}</p>
            )}
            {!uid ? (
                <p className="text-sm text-gray-500">Sign in to see payouts.</p>
            ) : load.kind === 'loading' ? (
                <div className="flex justify-center py-6" role="status" aria-label="Loading payouts">
                    <Loader2 size={16} className="animate-spin text-gray-500" aria-hidden="true" />
                </div>
            ) : load.kind === 'error' ? (
                <div role="alert" className="text-sm text-red-400 space-y-2">
                    <p>{load.message}</p>
                    <button type="button" onClick={() => void refresh()} className="underline text-gray-300">Try again</button>
                </div>
            ) : load.batches.length === 0 ? (
                <p className="text-sm text-gray-400">No payouts yet. Once royalty statements come in and everyone has signed the split sheet, each month’s payout appears here for you to approve.</p>
            ) : (
                <ul className="space-y-4">
                    {load.batches.map(batch => (
                        <li key={batch.id} className="rounded-xl border border-gray-800 p-4 space-y-3" aria-labelledby={`batch-${batch.id}`}>
                            <div className="flex items-baseline justify-between gap-2">
                                <h4 id={`batch-${batch.id}`} className="text-sm font-semibold text-gray-100">{monthLabel(batch.payoutPeriod)}</h4>
                                <span className="text-xs text-gray-400">{statusText(batch)}</span>
                            </div>

                            {batch.recipients.length > 0 && (
                                <table className="w-full text-sm">
                                    <caption className="sr-only">Payments for {monthLabel(batch.payoutPeriod)}</caption>
                                    <thead>
                                        <tr className="text-left text-[11px] text-gray-500">
                                            <th scope="col" className="font-medium pb-1">Who</th>
                                            <th scope="col" className="font-medium pb-1 text-right">Amount</th>
                                            <th scope="col" className="font-medium pb-1 text-right">Status</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {batch.recipients.map(recipient => (
                                            <tr key={recipient.uid} className="text-gray-200">
                                                <td className="py-1">{recipient.name}</td>
                                                <td className="py-1 text-right tabular-nums">{formatUsdMicros(recipient.amountMicros)}</td>
                                                <td className="py-1 text-right text-xs text-gray-400">
                                                    {recipient.transferState
                                                        ? `${TRANSFER_TEXT[recipient.transferState] ?? recipient.transferState}${recipient.transferError ? `: ${recipient.transferError}` : ''}`
                                                        : recipient.accountStatus === 'kept_by_owner' ? 'Kept by you'
                                                            : recipient.accountStatus === 'verified' ? 'Ready' : recipient.blockReason ?? 'Can’t be paid yet'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            )}

                            {(batch.waits.length > 0 || batch.held.length > 0 || batch.awaitingAllocationNetMicros > 0 || batch.recoupmentAppliedMicros > 0) && (
                                <ul className="text-xs text-gray-400 space-y-1">
                                    {batch.recoupmentAppliedMicros > 0 && (
                                        <li>{formatUsdMicros(batch.recoupmentAppliedMicros)} of costs came out of your share. Collaborators get their full signed share.</li>
                                    )}
                                    {batch.waits.map(wait => (
                                        <li key={`${wait.uid}-${wait.releaseId ?? 'sole'}`}>{wait.name}: {formatUsdMicros(wait.amountMicros)} {WAIT_TEXT[wait.reason] ?? 'waits for a later payout'}.</li>
                                    ))}
                                    {batch.held.map(entry => (
                                        <li key={entry.isrc}>Held: {formatUsdMicros(entry.netMicros)} for {entry.isrc}, because {HELD_TEXT[entry.reason] ?? 'it needs checking'}.</li>
                                    ))}
                                    {batch.awaitingAllocationNetMicros > 0 && (
                                        <li>{formatUsdMicros(batch.awaitingAllocationNetMicros)} from new statements waits until costs have been taken out.</li>
                                    )}
                                </ul>
                            )}

                            {batch.status === 'staged_pending_approval' && (
                                <button
                                    type="button"
                                    disabled={busyId !== null}
                                    onClick={() => void send(batch, batch.contentHash, false)}
                                    className="w-full rounded-xl bg-white text-black font-bold text-sm py-2.5 disabled:opacity-40"
                                >
                                    {busyId === batch.id ? 'Sending…' : `Approve ${formatUsdMicros(batch.stagedNetMicros)}`}
                                </button>
                            )}
                            {RESUMABLE.has(batch.status) && batch.funding?.state === 'mismatch' && (
                                <p role="alert" className="text-sm text-red-400">Your card payment didn’t match this payout, so nothing was sent. Contact support before paying again.</p>
                            )}
                            {RESUMABLE.has(batch.status) && awaitingFunding(batch) && batch.funding && (
                                <div className="space-y-1">
                                    <button
                                        type="button"
                                        disabled={busyId !== null}
                                        onClick={() => void pay(batch)}
                                        className="w-full rounded-xl bg-white text-black font-bold text-sm py-2.5 disabled:opacity-40"
                                    >
                                        {busyId === batch.id ? 'Opening payment…' : `Pay collaborators ${usdCents(batch.funding.owedCents)} + ${usdCents(batch.funding.feeCents)} card processing`}
                                    </button>
                                    <p className="text-xs text-gray-500">Card processing is Stripe’s fee, added so each collaborator gets their full share.</p>
                                </div>
                            )}
                            {RESUMABLE.has(batch.status) && batch.approvedContentHash && !awaitingFunding(batch) && batch.funding?.state !== 'mismatch' && (
                                <button
                                    type="button"
                                    disabled={busyId !== null}
                                    onClick={() => void send(batch, batch.approvedContentHash!, true)}
                                    className="w-full rounded-xl border border-gray-700 text-gray-100 text-sm py-2.5 disabled:opacity-40"
                                >
                                    {busyId === batch.id ? 'Sending…' : 'Send unpaid payments'}
                                </button>
                            )}
                            {notice?.batchId === batch.id && (
                                <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`text-sm ${notice.tone === 'error' ? 'text-red-400' : 'text-green-400'}`}>{notice.text}</p>
                            )}
                        </li>
                    ))}
                </ul>
            )}
        </section>
    );
}
