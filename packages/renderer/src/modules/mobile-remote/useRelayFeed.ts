import { useCallback, useEffect, useState } from 'react';
import {
    remoteRelayService,
    type RemoteCommand,
    type RemoteResponse,
} from '@/services/agent/RemoteRelayService';

export const RELAY_FEED_ERROR_MESSAGE =
    'Studio history stopped syncing. Messages and outputs shown here may be out of date.';

/**
 * Phone-side subscription to the full relay feed (commands + responses).
 *
 * Firestore ends a snapshot listener permanently after its error callback, so a
 * listener failure (permission change, expired session, network policy) would
 * otherwise freeze or empty the feed with no explanation. This hook reports the
 * failure, keeps the last data it received, and resubscribes on `retryFeed`.
 */
export function useRelayFeed(enabled: boolean) {
    const [commands, setCommands] = useState<RemoteCommand[]>([]);
    const [responses, setResponses] = useState<RemoteResponse[]>([]);
    const [feedError, setFeedError] = useState<string | null>(null);
    const [subscription, setSubscription] = useState(0);

    useEffect(() => {
        if (!enabled) return;
        // Events from listeners this effect has already torn down must not land.
        let active = true;
        const reportError = () => {
            if (active) setFeedError(RELAY_FEED_ERROR_MESSAGE);
        };
        const unsubCommands = remoteRelayService.onAllCommands((next) => {
            if (active) setCommands(next);
        }, reportError);
        const unsubResponses = remoteRelayService.onAllResponses((next) => {
            if (active) setResponses(next);
        }, reportError);
        return () => {
            active = false;
            unsubCommands();
            unsubResponses();
        };
    }, [enabled, subscription]);

    const retryFeed = useCallback(() => {
        setFeedError(null);
        setSubscription((current) => current + 1);
    }, []);

    return { commands, responses, feedError, retryFeed };
}
