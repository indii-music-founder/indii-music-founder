import React, { useCallback, useEffect, useState } from 'react';
import { Check, Copy, FileSignature, Loader2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/core/store';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import {
    cancelAgreement,
    createReleaseSplitSheet,
    issueSigningLinks,
    listReleaseAgreements,
    localIsoDate,
    signingErrorMessage,
    type AgreementSummary,
    type IssuedSigningLink,
} from '@/services/legal/AgreementSigningService';
import { buildSigningUrl } from '@/modules/legal/signing/signingLink';

/**
 * Owner's side of in-app split sheet signing (BOS plan §3.3), shown on a
 * release. Creates the sheet from the release's splits, issues one link per
 * person (shown once: only hashes are stored), tracks who has signed, and lets
 * the owner cancel an unfinished sheet.
 */

type Load =
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; current: AgreementSummary | null };

const formatDate = (iso: string) => new Date(iso).toLocaleDateString();

function LinkRow({ link }: { link: IssuedSigningLink }) {
    const [copied, setCopied] = useState(false);
    const url = buildSigningUrl(link.token, window.location.origin);
    const copy = async () => {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(true);
        } catch {
            setCopied(false);
        }
    };
    return (
        <li className="space-y-1">
            <p className="text-xs font-semibold text-gray-300">{link.holderName}</p>
            <div className="flex items-center gap-2">
                <input
                    readOnly
                    value={url}
                    aria-label={`Signing link for ${link.holderName}`}
                    onFocus={event => event.currentTarget.select()}
                    className="min-w-0 flex-1 rounded-lg bg-black/40 border border-gray-800 px-2 py-1.5 text-[11px] font-mono text-gray-400"
                />
                <button
                    type="button"
                    onClick={() => void copy()}
                    aria-label={`Copy link for ${link.holderName}`}
                    className="p-2 rounded-lg bg-gray-900 border border-gray-800 text-gray-400 hover:text-white"
                >
                    {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
                </button>
            </div>
        </li>
    );
}

export function SplitSheetSigningPanel({ releaseId }: { releaseId: string }) {
    const { uid } = useStore(useShallow(state => ({ uid: state.user?.uid ?? null })));
    const [load, setLoad] = useState<Load>({ kind: 'loading' });
    const [links, setLinks] = useState<IssuedSigningLink[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [actionError, setActionError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        if (!uid) return;
        try {
            const agreements = await listReleaseAgreements(uid, releaseId);
            setLoad({ kind: 'ready', current: agreements.find(agreement => agreement.status !== 'voided') ?? null });
        } catch (error) {
            setLoad({ kind: 'error', message: signingErrorMessage(error) });
        }
    }, [uid, releaseId]);

    useEffect(() => {
        setLoad({ kind: 'loading' });
        setLinks(null);
        void refresh();
    }, [refresh]);

    const run = async (action: () => Promise<void>) => {
        setBusy(true);
        setActionError(null);
        setNotice(null);
        try {
            await action();
        } catch (error) {
            setActionError(signingErrorMessage(error));
        } finally {
            setBusy(false);
            await refresh();
        }
    };

    const create = () => run(async () => {
        const result = await createReleaseSplitSheet(releaseId, localIsoDate());
        if (result.status === 'executed') {
            setNotice('These exact splits are already signed by everyone.');
            return;
        }
        setLinks(await issueSigningLinks(result.agreementId));
    });

    const reissue = async (agreement: AgreementSummary) => {
        if (agreement.status !== 'draft') {
            const ok = await ConfirmDialog.call({
                title: 'Issue new links?',
                message: 'Everyone who has not signed gets a new link. Links you sent earlier stop working.',
                confirmText: 'Issue new links',
            });
            if (!ok) return;
        }
        await run(async () => { setLinks(await issueSigningLinks(agreement.agreementId)); });
    };

    // ISSUE-1818: a new link for one person; everyone else's link keeps working.
    const resendTo = async (agreement: AgreementSummary, signer: AgreementSummary['signers'][number]) => {
        const ok = await ConfirmDialog.call({
            title: `New link for ${signer.holderName}?`,
            message: `The link you sent ${signer.holderName} earlier stops working. Everyone else's link keeps working.`,
            confirmText: 'Issue new link',
        });
        if (!ok) return;
        await run(async () => {
            const [fresh] = await issueSigningLinks(agreement.agreementId, [signer.signerId]);
            if (!fresh) return;
            // Keep the other links on screen: they still work, and only their hashes are stored.
            setLinks(previous => [...(previous ?? []).filter(link => link.signerId !== fresh.signerId), fresh]);
        });
    };

    const cancel = async (agreement: AgreementSummary) => {
        const ok = await ConfirmDialog.call({
            title: 'Cancel this split sheet?',
            message: 'Every signing link stops working and signatures already given on this sheet no longer count.',
            confirmText: 'Cancel sheet',
            cancelText: 'Keep it',
            variant: 'destructive',
        });
        if (!ok) return;
        await run(async () => {
            await cancelAgreement(agreement.agreementId);
            setLinks(null);
        });
    };

    const startOver = async () => {
        const ok = await ConfirmDialog.call({
            title: 'Start a new split sheet?',
            message: 'Use this only if the splits changed. Everyone signs the new sheet; until then the release cannot lock its splits.',
            confirmText: 'Start new sheet',
        });
        if (ok) await create();
    };

    const current = load.kind === 'ready' ? load.current : null;
    const signedCount = current?.signers.filter(signer => signer.status === 'signed').length ?? 0;

    return (
        <section className="bg-[#121212] border border-gray-800 rounded-2xl p-6 shadow-xl" aria-labelledby={`split-sheet-${releaseId}`}>
            <h3 id={`split-sheet-${releaseId}`} className="text-xs font-bold text-gray-500 uppercase tracking-widest mb-4 px-1 flex items-center justify-between">
                Split sheet
                <FileSignature size={14} className="text-gray-700" aria-hidden="true" />
            </h3>

            {!uid ? (
                <p className="text-sm text-gray-500">Sign in to manage split sheets.</p>
            ) : load.kind === 'loading' ? (
                <div className="flex justify-center py-4" role="status" aria-label="Loading split sheet">
                    <Loader2 size={16} className="animate-spin text-gray-500" aria-hidden="true" />
                </div>
            ) : load.kind === 'error' ? (
                <div role="alert" className="text-sm text-red-400 space-y-2">
                    <p>{load.message}</p>
                    <button type="button" onClick={() => void refresh()} className="underline text-gray-300">Try again</button>
                </div>
            ) : (
                <div className="space-y-4">
                    {!current ? (
                        <>
                            <p className="text-sm text-gray-400">
                                Everyone on this release signs a split sheet with their own indii account. Their signatures lock the splits and tell payouts who to pay.
                            </p>
                            <button
                                type="button"
                                disabled={busy}
                                onClick={() => void create()}
                                className="w-full rounded-xl bg-white text-black font-bold text-sm py-2.5 disabled:opacity-40"
                            >
                                {busy ? 'Working…' : 'Create split sheet and links'}
                            </button>
                        </>
                    ) : (
                        <>
                            <p className="text-sm text-gray-300" role="status">
                                {current.status === 'executed'
                                    ? `Signed by everyone${current.executedAt ? ` on ${formatDate(current.executedAt)}` : ''}.`
                                    : `${signedCount} of ${current.signers.length} signed.`}
                            </p>
                            <ul className="space-y-1.5">
                                {current.signers.map(signer => (
                                    <li key={signer.signerId} className="flex items-center justify-between text-sm">
                                        <span className="text-gray-200">{signer.holderName}</span>
                                        <span className="flex items-center gap-2">
                                            <span className={signer.status === 'signed' ? 'text-green-400 text-xs' : 'text-gray-500 text-xs'}>
                                                {signer.status === 'signed' ? `Signed${signer.signedAt ? ` ${formatDate(signer.signedAt)}` : ''}` : 'Waiting'}
                                            </span>
                                            {(current.status === 'signature_requested' || current.status === 'partially_signed') && signer.status !== 'signed' && (
                                                <button
                                                    type="button"
                                                    disabled={busy}
                                                    onClick={() => void resendTo(current, signer)}
                                                    aria-label={`New link for ${signer.holderName}`}
                                                    className="text-xs underline text-gray-400 hover:text-white disabled:opacity-40"
                                                >
                                                    New link
                                                </button>
                                            )}
                                        </span>
                                    </li>
                                ))}
                            </ul>
                            {current.status === 'executed' ? (
                                <button type="button" disabled={busy} onClick={() => void startOver()} className="text-xs underline text-gray-400 disabled:opacity-40">
                                    Splits changed? Start a new sheet
                                </button>
                            ) : (
                                <div className="flex gap-2">
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void reissue(current)}
                                        className="flex-1 rounded-xl bg-white text-black font-bold text-sm py-2 disabled:opacity-40"
                                    >
                                        {current.status === 'draft' ? 'Create signing links' : 'Issue new links'}
                                    </button>
                                    <button
                                        type="button"
                                        disabled={busy}
                                        onClick={() => void cancel(current)}
                                        className="rounded-xl border border-gray-700 text-gray-300 text-sm px-3 py-2 hover:text-red-400 disabled:opacity-40"
                                    >
                                        Cancel sheet
                                    </button>
                                </div>
                            )}
                        </>
                    )}

                    {links && links.length > 0 && (
                        <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-3 space-y-3">
                            <p className="text-xs text-amber-200">
                                Send each person their own link. Copy them now: they are shown only once and expire on {formatDate(links[0]!.expiresAt)}.
                            </p>
                            <ul className="space-y-3">
                                {links.map(link => <LinkRow key={link.signerId} link={link} />)}
                            </ul>
                        </div>
                    )}
                    {notice && <p className="text-sm text-gray-300" role="status">{notice}</p>}
                    {actionError && <p className="text-sm text-red-400" role="alert">{actionError}</p>}
                </div>
            )}
        </section>
    );
}
