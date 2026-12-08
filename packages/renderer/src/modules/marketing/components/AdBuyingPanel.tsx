import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2, Megaphone, Palette, RefreshCw } from 'lucide-react';
import { useStore } from '@/core/store';
import {
    connectMetaAdAccount,
    getMetaAdAccountStatus,
    type MetaAdAccountStatus,
} from '@/services/marketing/MetaAdConnectionService';

type PanelStatus = { kind: 'loading' } | MetaAdAccountStatus;

/**
 * Marketing → Ad Buying (ISSUE-1776): connects the artist's Meta ad account
 * and shows what the server has on record. Campaigns are launched from
 * Creative Studio's PLP review, which uses this ad account.
 */
export default function AdBuyingPanel() {
    const setModule = useStore(s => s.setModule);
    const [status, setStatus] = useState<PanelStatus>({ kind: 'loading' });
    const [connecting, setConnecting] = useState(false);
    const [connectError, setConnectError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        setStatus({ kind: 'loading' });
        setStatus(await getMetaAdAccountStatus());
    }, []);

    useEffect(() => {
        let active = true;
        void getMetaAdAccountStatus().then(next => {
            if (active) setStatus(next);
        });
        return () => {
            active = false;
        };
    }, []);

    const connect = async () => {
        if (connecting) return;
        setConnecting(true);
        setConnectError(null);
        try {
            // Leaves the app for Meta; the callback brings the artist back here.
            await connectMetaAdAccount();
        } catch (error: unknown) {
            setConnectError(error instanceof Error ? error.message : 'Could not open Meta. Try again.');
            setConnecting(false);
        }
    };

    const connectButton = (label: string) => (
        <button
            type="button"
            onClick={() => void connect()}
            disabled={connecting}
            className="flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg bg-dept-marketing text-white font-semibold text-sm hover:opacity-90 disabled:opacity-50 disabled:cursor-not-allowed transition-all"
        >
            {connecting ? <Loader2 size={14} className="animate-spin" /> : <Megaphone size={14} />}
            {connecting ? 'Opening Meta…' : label}
        </button>
    );

    return (
        <div className="flex flex-col gap-5 p-6 max-w-2xl">
            <div>
                <h2 className="text-lg font-bold text-white flex items-center gap-2">
                    <Megaphone size={18} className="text-dept-marketing" />
                    Ad Buying
                </h2>
                <p className="text-xs text-gray-500 mt-1">Connect your Meta ad account to run Instagram and Facebook campaigns.</p>
            </div>

            <section
                aria-label="Meta ad account"
                aria-busy={status.kind === 'loading'}
                className="p-4 rounded-xl bg-white/[0.03] border border-white/10 flex flex-col gap-3"
            >
                {status.kind === 'loading' && (
                    <p className="text-sm text-gray-400 flex items-center gap-2">
                        <Loader2 size={14} className="animate-spin" /> Checking your Meta connection…
                    </p>
                )}

                {status.kind === 'signed_out' && (
                    <p className="text-sm text-gray-400">Sign in to connect a Meta ad account.</p>
                )}

                {status.kind === 'connected' && (
                    <>
                        <p className="text-sm font-semibold text-white flex items-center gap-2">
                            <CheckCircle2 size={15} className="text-green-400" /> Meta ad account connected
                        </p>
                        <p className="text-xs text-gray-400">
                            Ad account <span className="font-mono text-gray-200">{status.adAccountId}</span>
                            {status.instagramUsername ? <> · Instagram @{status.instagramUsername}</> : null}
                        </p>
                        <p className="text-xs text-gray-500 leading-relaxed">
                            Campaigns you launch from Creative Studio run on this ad account. Meta bills that account, not indii.
                        </p>
                    </>
                )}

                {(status.kind === 'not_connected' || status.kind === 'expired' || status.kind === 'no_ad_account') && (
                    <>
                        <p className="text-sm font-semibold text-white flex items-center gap-2">
                            <AlertCircle size={15} className="text-dept-marketing" />
                            {status.kind === 'expired'
                                ? 'Your Meta connection expired'
                                : status.kind === 'no_ad_account'
                                    ? 'No ad account on your Meta connection'
                                    : 'No Meta ad account connected'}
                        </p>
                        <p className="text-xs text-gray-400 leading-relaxed">
                            {status.kind === 'no_ad_account'
                                ? 'Your Instagram is connected, but Meta has not shared an ad account. Reconnect and allow ad access when Meta asks. If you have no ad account yet, create one in Meta Ads Manager first.'
                                : 'Meta will ask you to choose your Facebook Page and allow ad access. indii uses the first ad account Meta shares. Nothing is spent until you launch a campaign.'}
                        </p>
                        {connectButton(status.kind === 'not_connected' ? 'Connect Meta ad account' : 'Reconnect Meta')}
                    </>
                )}

                {status.kind === 'unavailable' && (
                    <>
                        <p className="text-sm text-gray-300 flex items-center gap-2">
                            <AlertCircle size={15} className="text-red-400" /> Your Meta connection could not be checked just now.
                        </p>
                        <button
                            type="button"
                            onClick={() => void refresh()}
                            className="self-start flex items-center gap-2 py-2 px-3 rounded-lg border border-white/15 text-sm text-gray-200 hover:bg-white/10"
                        >
                            <RefreshCw size={13} /> Check again
                        </button>
                    </>
                )}

                {connectError && <p role="alert" className="text-xs text-red-400">{connectError}</p>}
            </section>

            <section aria-label="Launch a campaign" className="p-4 rounded-xl bg-white/[0.02] border border-white/5 flex flex-col gap-2">
                <p className="text-sm font-semibold text-white">Launch a campaign</p>
                <p className="text-xs text-gray-400 leading-relaxed">
                    Make your ad variants in Creative Studio, then choose budget and audience in the campaign review there.
                </p>
                <button
                    type="button"
                    onClick={() => void setModule('creative')}
                    className="self-start flex items-center gap-2 py-2 px-3 rounded-lg border border-white/15 text-sm text-gray-200 hover:bg-white/10"
                >
                    <Palette size={13} /> Open Creative Studio
                </button>
            </section>

            <p className="text-xs text-gray-500">TikTok ad accounts cannot be connected yet.</p>
        </div>
    );
}
