import { RefreshCw } from 'lucide-react';

interface RelayFeedAlertProps {
    message: string;
    onRetry: () => void;
}

/** Shown when the phone's Studio history listener has stopped; Retry resubscribes. */
export default function RelayFeedAlert({ message, onRetry }: RelayFeedAlertProps) {
    return (
        <div
            role="alert"
            className="mx-4 my-2 flex items-center justify-between gap-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200"
        >
            <p>{message}</p>
            <button
                type="button"
                onClick={onRetry}
                className="flex shrink-0 items-center gap-1 rounded-lg border border-amber-400/40 px-2.5 py-1.5 font-bold text-amber-100 hover:bg-amber-500/20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                Retry sync
            </button>
        </div>
    );
}
