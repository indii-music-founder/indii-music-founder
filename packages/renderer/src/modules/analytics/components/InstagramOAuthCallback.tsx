import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';

import {
    instagramAnalyticsService,
    type InstagramPageChoice,
} from '@/services/analytics/InstagramAnalyticsService';
import {
    META_AD_SCOPES,
    metaOAuthReturnPath,
    readMetaOAuthReturn,
} from '@/services/analytics/metaOAuthReturn';

type CallbackState =
    | { phase: 'connecting' }
    | { phase: 'select_page'; intentId: string; pages: InstagramPageChoice[] }
    | { phase: 'error'; message: string; offerBusinessRetry?: boolean };

const CONNECTION_TIMEOUT_MS = 45_000;

export function InstagramOAuthCallback() {
    const [params] = useSearchParams();
    const navigate = useNavigate();
    const started = useRef(false);
    const [state, setState] = useState<CallbackState>({ phase: 'connecting' });
    const [selectedPageId, setSelectedPageId] = useState('');
    const [retrying, setRetrying] = useState(false);
    const [finalizing, setFinalizing] = useState(false);
    // A connection started from Marketing → Ad Buying returns there (ISSUE-1776).
    const [returnTo] = useState(readMetaOAuthReturn);
    const returnPath = metaOAuthReturnPath(returnTo);
    const returnLabel = returnTo === 'ad-buying' ? 'Marketing' : 'Analytics';

    const code = params.get('code');
    const oauthState = params.get('state');
    const providerError = params.get('error_description') ?? params.get('error');

    useEffect(() => {
        if (started.current) return;
        started.current = true;
        if (providerError) {
            setState({ phase: 'error', message: `Instagram authorization was declined: ${providerError}` });
            return;
        }
        if (!code || !oauthState) {
            setState({ phase: 'error', message: 'Instagram did not return a complete authorization response. Reconnect and try again.' });
            return;
        }
        let active = true;
        let timedOut = false;
        const timeout = window.setTimeout(() => {
            timedOut = true;
            setState({ phase: 'error', message: `Instagram is taking too long to respond. Check ${returnLabel} to see whether the account connected; if it did not, start a new connection there.` });
        }, CONNECTION_TIMEOUT_MS);
        void instagramAnalyticsService.beginCallback(code, oauthState)
            .then(result => {
                if (!active || timedOut) return;
                if (result.kind === 'connected') {
                    navigate(returnPath, { replace: true });
                    return;
                }
                setSelectedPageId(result.pages[0]?.facebookPageId ?? '');
                setState({ phase: 'select_page', intentId: result.intentId, pages: result.pages });
            })
            .catch((error: unknown) => {
                if (!active || timedOut) return;
                setState({
                    phase: 'error',
                    message: error instanceof Error ? error.message : 'Instagram connection failed. Reconnect and try again.',
                    offerBusinessRetry: typeof error === 'object' && error !== null && 'details' in error
                        && typeof error.details === 'object' && error.details !== null && 'code' in error.details
                        && error.details.code === 'META_BUSINESS_PAGE_PERMISSION_REQUIRED',
                });
            })
            .finally(() => window.clearTimeout(timeout));
        return () => {
            active = false;
            window.clearTimeout(timeout);
        };
    }, [code, navigate, oauthState, providerError, returnLabel, returnPath]);

    async function retryWithBusinessAccess() {
        if (retrying) return;
        setRetrying(true);
        try {
            // Keep the ad permissions and the way back when the first try came from Ad Buying.
            await instagramAnalyticsService.initiateOAuth(returnTo === 'ad-buying'
                ? { businessPage: true, extraScopes: META_AD_SCOPES, returnTo }
                : { businessPage: true });
        } catch (error) {
            setState({
                phase: 'error',
                message: error instanceof Error ? error.message : 'Could not start Instagram authorization.',
                offerBusinessRetry: true,
            });
            setRetrying(false);
        }
    }

    async function finalizeSelection() {
        if (state.phase !== 'select_page' || !selectedPageId || finalizing) return;
        setFinalizing(true);
        try {
            await instagramAnalyticsService.finalizePageSelection(state.intentId, selectedPageId);
            navigate(returnPath, { replace: true });
        } catch (error) {
            setState({ phase: 'error', message: error instanceof Error ? error.message : 'Instagram Page selection failed. Reconnect and try again.' });
        } finally {
            setFinalizing(false);
        }
    }

    return (
        <main className="min-h-screen bg-black px-6 py-10 text-white">
            <section className="mx-auto max-w-lg rounded-2xl border border-white/10 bg-white/[0.03] p-6 shadow-2xl">
                <h1 className="text-xl font-semibold">Connect Instagram</h1>
                {state.phase === 'connecting' && <p className="mt-3 text-sm text-slate-300">Securely finishing your Instagram connection…</p>}
                {state.phase === 'error' && (
                    <>
                        <p role="alert" className="mt-3 text-sm text-red-300">{state.message}</p>
                        {state.offerBusinessRetry && (
                            <div className="mt-4 space-y-3">
                                <p className="text-sm text-slate-300">Meta will ask for permission to manage the business portfolio you select. Choose the portfolio that owns your Facebook Page.</p>
                                <button type="button" disabled={retrying} onClick={() => void retryWithBusinessAccess()} className="rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black disabled:opacity-50">
                                    {retrying ? 'Opening Facebook…' : 'Connect with Meta business access'}
                                </button>
                            </div>
                        )}
                        <button type="button" onClick={() => navigate(returnPath, { replace: true })} className="mt-5 rounded-lg border border-white/15 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-white/10">Return to {returnLabel}</button>
                    </>
                )}
                {state.phase === 'select_page' && (
                    <>
                        <p className="mt-3 text-sm text-slate-300">Choose the Facebook Page linked to the Instagram professional account you want indii to connect. Tokens stay on the server.</p>
                        <fieldset className="mt-5 space-y-3">
                            <legend className="text-sm font-medium">Available Pages</legend>
                            {state.pages.map(page => (
                                <label key={page.facebookPageId} className="flex cursor-pointer items-start gap-3 rounded-lg border border-white/10 p-3 hover:bg-white/5">
                                    <input type="radio" name="instagram-page" value={page.facebookPageId} checked={selectedPageId === page.facebookPageId} onChange={() => setSelectedPageId(page.facebookPageId)} />
                                    <span><span className="block text-sm font-medium">{page.facebookPageName}</span><span className="block text-xs text-slate-400">Instagram: @{page.instagramUsername ?? page.instagramBusinessAccountId}</span></span>
                                </label>
                            ))}
                        </fieldset>
                        <button type="button" disabled={!selectedPageId || finalizing} onClick={() => void finalizeSelection()} className="mt-5 rounded-lg bg-white px-4 py-2 text-sm font-semibold text-black disabled:cursor-not-allowed disabled:opacity-50">
                            {finalizing ? 'Connecting…' : 'Connect selected account'}
                        </button>
                    </>
                )}
            </section>
        </main>
    );
}
