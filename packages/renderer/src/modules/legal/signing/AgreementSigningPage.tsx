import React, { useCallback, useEffect, useId, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle, FileSignature, Loader2 } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useStore } from '@/core/store';
import {
    loadAgreementForSigning,
    signingErrorMessage,
    submitAgreementSignature,
    type AgreementForSigning,
    type AgreementSignStatus,
} from '@/services/legal/AgreementSigningService';
import { readSigningToken } from '@/modules/legal/signing/signingLink';

/**
 * Signing page for a single-use split sheet link (BOS plan §3.3), reached at
 * `/sign#t=<token>`. The person signs with their own indii account: the server
 * binds that account to their share lines so payouts can reach them later.
 * Every rule (link validity, text hash, typed name, consent) is enforced by
 * the server; this page only shows the exact text and collects the signature.
 */

type ViewState =
    | { kind: 'loading' }
    | { kind: 'error'; message: string }
    | { kind: 'ready'; agreement: AgreementForSigning };

function Shell({ children }: { children: React.ReactNode }) {
    return (
        <main className="min-h-screen w-full bg-black text-white flex justify-center px-4 py-10 overflow-y-auto">
            <div className="w-full max-w-2xl">
                <div className="flex items-center gap-2 mb-8 justify-center">
                    <span className="text-base font-bold">indii.music</span>
                </div>
                <div className="rounded-xl border border-white/10 bg-white/[0.02] p-6">{children}</div>
            </div>
        </main>
    );
}

function Notice({ tone, title, children }: { tone: 'error' | 'success'; title: string; children: React.ReactNode }) {
    const Icon = tone === 'error' ? AlertCircle : CheckCircle;
    return (
        <div className="text-center" role={tone === 'error' ? 'alert' : 'status'}>
            <Icon size={24} className={`${tone === 'error' ? 'text-red-400' : 'text-green-400'} mx-auto mb-3`} aria-hidden="true" />
            <h1 className="text-sm font-bold mb-1">{title}</h1>
            <p className="text-sm text-gray-400">{children}</p>
        </div>
    );
}

export default function AgreementSigningPage() {
    const { user, authLoading, setModule } = useStore(useShallow(state => ({ user: state.user, authLoading: state.authLoading, setModule: state.setModule })));
    const token = useMemo(() => (typeof window === 'undefined' ? null : readSigningToken(window.location.hash)), []);

    const [view, setView] = useState<ViewState>({ kind: 'loading' });
    const [typedName, setTypedName] = useState('');
    const [consent, setConsent] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState<string | null>(null);
    const [signed, setSigned] = useState<{ status: AgreementSignStatus; collaborator: boolean } | null>(null);
    const nameId = useId();
    const consentId = useId();

    const accountProblem = useMemo(() => {
        if (authLoading) return null;
        if (!user) return 'Sign in to your indii account to sign this split sheet.';
        if (user.isAnonymous) return 'Guest sessions cannot sign. Sign in with your own indii account to sign this split sheet.';
        if (user.email && !user.emailVerified) return 'Verify your email address first (check your inbox for the link), then reload this page.';
        return null;
    }, [authLoading, user]);
    const canLoad = Boolean(token) && !authLoading && accountProblem === null;

    const load = useCallback(async () => {
        if (!token) return;
        setView({ kind: 'loading' });
        setSubmitError(null);
        try {
            setView({ kind: 'ready', agreement: await loadAgreementForSigning(token) });
        } catch (error) {
            setView({ kind: 'error', message: signingErrorMessage(error) });
        }
    }, [token]);

    useEffect(() => {
        if (canLoad) void load();
    }, [canLoad, load]);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!token || view.kind !== 'ready' || !consent || !typedName.trim() || submitting) return;
        setSubmitting(true);
        setSubmitError(null);
        try {
            const result = await submitAgreementSignature({
                token,
                textHash: view.agreement.textHash,
                typedName: typedName.trim(),
                consent: true,
            });
            setSigned({ status: result.status, collaborator: Boolean(result.collaborationId) });
        } catch (error) {
            setSubmitError(signingErrorMessage(error));
        } finally {
            setSubmitting(false);
        }
    };

    if (!token) {
        return (
            <Shell>
                <Notice tone="error" title="Invalid signing link">
                    This link is missing its code or was cut off. Ask the person who sent it for a new link.
                </Notice>
            </Shell>
        );
    }
    if (authLoading) {
        return (
            <Shell>
                <div className="flex justify-center" role="status" aria-label="Loading">
                    <Loader2 size={20} className="animate-spin text-gray-400" aria-hidden="true" />
                </div>
            </Shell>
        );
    }
    if (accountProblem) {
        return (
            <Shell>
                <Notice tone="error" title="Account needed">{accountProblem}</Notice>
            </Shell>
        );
    }
    if (signed) {
        return (
            <Shell>
                <Notice tone="success" title="Signature recorded">
                    {signed.status === 'executed'
                        ? 'Everyone listed has now signed, so this split sheet is in effect.'
                        : 'Your signature is saved. The split sheet takes effect once everyone listed has signed.'}
                    {signed.collaborator ? '' : ' You can close this page.'}
                </Notice>
                {signed.collaborator && (
                    <div className="mt-5 text-center">
                        <p className="text-sm text-gray-400 mb-3">See your share on every sheet you sign, and set up payouts so the artist can pay you.</p>
                        <button
                            type="button"
                            onClick={() => void setModule('collaborations')}
                            className="rounded-lg bg-amber-500 text-black font-semibold px-4 py-2 text-sm"
                        >
                            See your split sheets and payouts
                        </button>
                    </div>
                )}
            </Shell>
        );
    }
    if (view.kind === 'loading') {
        return (
            <Shell>
                <div className="flex justify-center" role="status" aria-label="Loading the split sheet">
                    <Loader2 size={20} className="animate-spin text-gray-400" aria-hidden="true" />
                </div>
            </Shell>
        );
    }
    if (view.kind === 'error') {
        return (
            <Shell>
                <Notice tone="error" title="This link cannot be used">{view.message}</Notice>
            </Shell>
        );
    }

    const { agreement } = view;
    const canSubmit = consent && typedName.trim().length > 0 && !submitting;
    return (
        <Shell>
            <div className="flex items-center gap-2 mb-1">
                <FileSignature size={16} className="text-amber-400" aria-hidden="true" />
                <h1 className="text-sm font-bold">Review and sign</h1>
            </div>
            <p className="text-sm text-gray-400 mb-4">
                You are signing as <span className="text-white font-semibold">{agreement.holderName}</span>. Read the whole sheet first.
            </p>
            <pre
                className="whitespace-pre-wrap break-words font-sans text-sm leading-relaxed text-gray-200 bg-black/40 border border-white/10 rounded-lg p-4 max-h-[50vh] overflow-y-auto"
                tabIndex={0}
                aria-label="Split sheet text"
            >
                {agreement.text}
            </pre>
            <form className="mt-5 space-y-4" onSubmit={event => void handleSubmit(event)}>
                <div>
                    <label htmlFor={nameId} className="block text-sm font-medium mb-1">
                        Type your name exactly as it appears on the sheet
                    </label>
                    <input
                        id={nameId}
                        type="text"
                        autoComplete="name"
                        maxLength={200}
                        value={typedName}
                        onChange={event => setTypedName(event.target.value)}
                        placeholder={agreement.holderName}
                        className="w-full rounded-lg bg-white/5 border border-white/15 px-3 py-2 text-sm text-white placeholder:text-gray-600 focus:outline-none focus:ring-2 focus:ring-amber-500/50"
                    />
                </div>
                <div className="flex items-start gap-2">
                    <input
                        id={consentId}
                        type="checkbox"
                        checked={consent}
                        onChange={event => setConsent(event.target.checked)}
                        className="mt-1"
                    />
                    <label htmlFor={consentId} className="text-sm text-gray-300">
                        I have read this split sheet and agree to sign it electronically. My typed name is my signature.
                    </label>
                </div>
                {submitError && (
                    <div role="alert" className="text-sm text-red-400 space-y-2">
                        <p>{submitError}</p>
                        {/changed since you opened it/i.test(submitError) && (
                            <button type="button" onClick={() => void load()} className="underline text-amber-300">
                                Reload the sheet
                            </button>
                        )}
                    </div>
                )}
                <button
                    type="submit"
                    disabled={!canSubmit}
                    className="w-full rounded-lg bg-amber-500 text-black font-semibold py-2 text-sm disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2"
                >
                    {submitting && <Loader2 size={14} className="animate-spin" aria-hidden="true" />}
                    {submitting ? 'Signing…' : 'Sign'}
                </button>
                <p className="text-xs text-gray-500">
                    This link expires on {new Date(agreement.expiresAt).toLocaleDateString()} and works once.
                </p>
            </form>
        </Shell>
    );
}
