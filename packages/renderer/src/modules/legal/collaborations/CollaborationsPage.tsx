import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AlertCircle, FileText, Loader2, Wallet } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import {
    formatBasisUnitsPercent,
    formatUsdMicros,
    type CollaboratorAgreement,
    type CollaboratorAgreementStatus,
    type CollaboratorShareLine,
    type CollaboratorView,
} from '@indii/shared';
import { useStore } from '@/core/store';
import { collaboratorErrorMessage, goToStripe, loadCollaboratorView, startPayoutSetup } from '@/services/legal/CollaboratorService';

/**
 * The collaborator's page (BOS plan §6.1), at `/collaborations`: split sheets
 * this account signed for other artists, its own share on each, payouts sent
 * to it, and payout setup on Stripe. Everything comes from the server's view
 * of the caller's own records; this page never estimates.
 */

const STATUS_TEXT: Record<CollaboratorAgreementStatus, { label: string; tone: string; note?: string }> = {
    in_effect: { label: 'In effect', tone: 'text-green-300 border-green-500/30 bg-green-500/10' },
    awaiting_others: { label: 'Waiting on others', tone: 'text-amber-300 border-amber-500/30 bg-amber-500/10' },
    cancelled: {
        label: 'Cancelled',
        tone: 'text-gray-300 border-white/15 bg-white/5',
        note: 'The artist cancelled or restarted this sheet, so your signature no longer applies. If they send a new one, you will get a new link.',
    },
    unavailable: { label: 'Unavailable', tone: 'text-gray-300 border-white/15 bg-white/5', note: 'This sheet cannot be shown right now.' },
};

const sectionLabel = (line: CollaboratorShareLine) => `${line.section === 'composition' ? 'Song' : 'Recording'} (${line.role})`;
const formatDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section className="mt-6">
            <h2 className="text-xs font-bold uppercase tracking-wide text-gray-400 mb-2">{title}</h2>
            {children}
        </section>
    );
}

function AgreementCard({ agreement }: { agreement: CollaboratorAgreement }) {
    const [text, setText] = useState<string | null>(null);
    const [open, setOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const status = STATUS_TEXT[agreement.status];
    const readable = agreement.status === 'in_effect' || agreement.status === 'awaiting_others';

    const toggleText = async () => {
        if (open) {
            setOpen(false);
            return;
        }
        setOpen(true);
        if (text !== null) return;
        setLoading(true);
        setError(null);
        try {
            const view = await loadCollaboratorView(agreement.collaborationId);
            const found = view.agreements.find(candidate => candidate.collaborationId === agreement.collaborationId)?.text;
            if (found === undefined) setError('The signed text is not available for this sheet.');
            else setText(found);
        } catch (failure) {
            setError(collaboratorErrorMessage(failure));
        } finally {
            setLoading(false);
        }
    };

    return (
        <li className="rounded-lg border border-white/10 bg-black/30 p-4">
            <div className="flex items-start justify-between gap-3">
                <div>
                    <h3 className="text-sm font-semibold">{agreement.songTitle || 'Untitled song'}</h3>
                    <p className="text-xs text-gray-400 mt-0.5">Signed as {agreement.holderName} on {formatDate(agreement.signedAt)}</p>
                </div>
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs ${status.tone}`}>{status.label}</span>
            </div>
            {status.note && <p className="text-xs text-gray-400 mt-2">{status.note}</p>}
            {agreement.status === 'awaiting_others' && (
                <p className="text-xs text-gray-400 mt-2">{agreement.signedCount} of {agreement.signerCount} have signed. It takes effect when everyone has.</p>
            )}
            {agreement.shares.length > 0 && (
                <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                    {agreement.shares.map(line => (
                        <React.Fragment key={`${line.section}:${line.role}`}>
                            <dt className="text-gray-300">Your share, {sectionLabel(line)}</dt>
                            <dd className="text-right font-semibold tabular-nums">{formatBasisUnitsPercent(line.shareBasisUnits)}</dd>
                        </React.Fragment>
                    ))}
                </dl>
            )}
            {readable && (
                <button type="button" onClick={() => void toggleText()} aria-expanded={open} className="mt-3 text-xs underline text-amber-300">
                    {open ? 'Hide what you signed' : 'Read what you signed'}
                </button>
            )}
            {open && loading && <p role="status" className="text-xs text-gray-400 mt-2">Loading the signed text…</p>}
            {open && error && <p role="alert" className="text-xs text-red-400 mt-2">{error}</p>}
            {open && text !== null && (
                <pre
                    className="mt-2 whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-gray-200 bg-black/40 border border-white/10 rounded-lg p-3 max-h-[40vh] overflow-y-auto"
                    tabIndex={0}
                    aria-label={`Signed text of ${agreement.songTitle || 'this split sheet'}`}
                >
                    {text}
                </pre>
            )}
        </li>
    );
}

function PayoutAccount({ linked, returnState }: { linked: boolean; returnState: string | null }) {
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const begin = async () => {
        setBusy(true);
        setError(null);
        try {
            goToStripe(await startPayoutSetup());
        } catch (failure) {
            setError(collaboratorErrorMessage(failure));
            setBusy(false);
        }
    };
    return (
        <Section title="Payout account">
            <div className="rounded-lg border border-white/10 bg-black/30 p-4">
                {returnState === 'return' && <p role="status" className="text-xs text-green-300 mb-2">You are back from Stripe. If Stripe still needs details from you, continue below.</p>}
                {returnState === 'refresh' && <p role="status" className="text-xs text-amber-300 mb-2">That Stripe setup link expired. Continue below for a fresh one.</p>}
                <div className="flex items-start gap-3">
                    <Wallet size={16} className="mt-0.5 text-amber-400 shrink-0" aria-hidden="true" />
                    <div className="flex-1">
                        <p className="text-sm font-semibold">{linked ? 'Payout account linked' : 'Set up payouts'}</p>
                        <p className="text-xs text-gray-400 mt-0.5">
                            {linked
                                ? 'Stripe may still need details from you before money can arrive.'
                                : 'Artists pay you through Stripe. Setup takes a few minutes on Stripe\'s site.'}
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
        </Section>
    );
}

export default function CollaborationsPage() {
    const { user, setModule, userProfile, setUserProfile } = useStore(useShallow(state => ({
        user: state.user,
        setModule: state.setModule,
        userProfile: state.userProfile,
        setUserProfile: state.setUserProfile,
    })));
    // Choosing a workspace makes the studio this account's home from now on (BOS plan §6.1).
    const setUpWorkspace = () => {
        if (userProfile && userProfile.uid === user?.uid && userProfile.homeModule !== 'studio') {
            setUserProfile({ ...userProfile, homeModule: 'studio' });
        }
        void setModule('onboarding');
    };
    const returnState = useMemo(() => (typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('payouts')), []);
    const [view, setView] = useState<CollaboratorView | null>(null);
    const [error, setError] = useState<string | null>(null);

    const accountProblem = !user
        ? 'Sign in to see the split sheets you signed.'
        : user.isAnonymous
            ? 'Guest sessions have no split sheets. Sign in with your own indii account.'
            : user.email && !user.emailVerified
                ? 'Verify your email address first (check your inbox for the link), then reload this page.'
                : null;

    // State changes only once the call settles, never synchronously inside the effect.
    const load = useCallback(() => loadCollaboratorView().then(
        next => {
            setError(null);
            setView(next);
        },
        failure => setError(collaboratorErrorMessage(failure)),
    ), []);
    useEffect(() => {
        if (!accountProblem) void load();
    }, [accountProblem, load]);
    const retry = () => {
        setError(null);
        void load();
    };

    let body: React.ReactNode;
    if (accountProblem) {
        body = <p role="alert" className="text-sm text-gray-300 mt-4">{accountProblem}</p>;
    } else if (error) {
        body = (
            <div role="alert" className="mt-4 text-sm text-red-400 flex items-start gap-2">
                <AlertCircle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                    <p>{error}</p>
                    <button type="button" onClick={retry} className="underline text-amber-300 mt-1">Try again</button>
                </div>
            </div>
        );
    } else if (!view) {
        body = (
            <div className="flex justify-center mt-6" role="status" aria-label="Loading your split sheets">
                <Loader2 size={20} className="animate-spin text-gray-400" aria-hidden="true" />
            </div>
        );
    } else {
        body = (
            <>
                <PayoutAccount linked={view.payoutAccount === 'linked'} returnState={returnState} />
                <Section title="Split sheets you signed">
                    {view.agreements.length === 0
                        ? <p className="text-sm text-gray-400">You have not signed a split sheet for another artist yet.</p>
                        : <ul className="space-y-3">{view.agreements.map(agreement => <AgreementCard key={agreement.collaborationId} agreement={agreement} />)}</ul>}
                </Section>
                {view.waiting.length > 0 && (
                    <Section title="Waiting for your payout setup">
                        <ul className="space-y-2">
                            {view.waiting.map(entry => (
                                <li key={`${entry.stagedAt}:${entry.payoutPeriod}`} className="rounded-lg border border-amber-400/30 bg-amber-400/5 p-3 text-sm">
                                    <div className="flex items-center justify-between gap-3">
                                        <span className="font-semibold tabular-nums">{formatUsdMicros(entry.amountMicros)}</span>
                                        <span className="text-amber-200 text-xs">
                                            {entry.reason === 'no_payout_account' ? 'Needs your payout account' : 'Stripe needs more details from you'}
                                        </span>
                                    </div>
                                    <p className="text-xs text-gray-400 mt-1">
                                        Period {entry.payoutPeriod}{entry.fromSongs.length > 0 ? ` · ${entry.fromSongs.join(', ')}` : ''} · staged {formatDate(entry.stagedAt)}
                                    </p>
                                </li>
                            ))}
                        </ul>
                        <p className="text-xs text-gray-400 mt-2">
                            Nothing in these payouts is sent to anyone until every person on them can be paid. Once your payout account is ready, the artist's next payout run includes you.
                        </p>
                    </Section>
                )}
                <Section title="Payouts to you">
                    {view.payouts.length === 0 ? (
                        <p className="text-sm text-gray-400">No payouts yet. Money reaches you when an artist pays out a period with earnings on a sheet you signed.</p>
                    ) : (
                        <ul className="space-y-2">
                            {view.payouts.map(payout => (
                                <li key={`${payout.occurredAt}:${payout.payoutPeriod}:${payout.attempt}`} className="rounded-lg border border-white/10 bg-black/30 p-3 text-sm">
                                    <div className="flex items-center justify-between gap-3">
                                        <span className="font-semibold tabular-nums">{formatUsdMicros(payout.amountMicros)}</span>
                                        <span className={payout.state === 'sent' ? 'text-green-300 text-xs' : 'text-red-300 text-xs'}>
                                            {payout.state === 'sent' ? `Sent ${formatDate(payout.occurredAt)}` : `Failed ${formatDate(payout.occurredAt)}; the artist can retry`}
                                        </span>
                                    </div>
                                    <p className="text-xs text-gray-400 mt-1">
                                        Period {payout.payoutPeriod}{payout.fromSongs.length > 0 ? ` · ${payout.fromSongs.join(', ')}` : ''}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                </Section>
                {view.truncated && <p className="text-xs text-gray-500 mt-4">Showing your most recent records only.</p>}
                <Section title="Your own music">
                    <div className="rounded-lg border border-white/10 bg-black/30 p-4">
                        <p className="text-sm">Set up your own artist workspace for your releases, splits and payouts.</p>
                        <button type="button" onClick={setUpWorkspace} className="mt-3 rounded-lg border border-white/20 px-3 py-1.5 text-sm hover:bg-white/5">
                            Set up my artist workspace
                        </button>
                    </div>
                </Section>
            </>
        );
    }

    return (
        <main className="min-h-screen w-full bg-black text-white flex justify-center px-4 py-10 overflow-y-auto">
            <div className="w-full max-w-2xl">
                <div className="flex items-center gap-2 mb-8 justify-center">
                    <span className="text-base font-bold">indii.music</span>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.02] p-6">
                    <div className="flex items-center gap-2 mb-1">
                        <FileText size={16} className="text-amber-400" aria-hidden="true" />
                        <h1 className="text-sm font-bold">Your split sheets</h1>
                    </div>
                    <p className="text-sm text-gray-400">Split sheets you signed for other artists, your share on each, and payouts sent to you.</p>
                    {body}
                </div>
            </div>
        </main>
    );
}
