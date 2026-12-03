import { useEffect, useState } from 'react';
import { useStore } from '@/core/store';
import { loadLicensingCatalog, type LicensingCatalogTrack } from '@/services/licensing/LicensingCatalogService';

const EMPTY: LicensingCatalogTrack[] = [];

export function useLicensingCatalog(enabled: boolean) {
    const userId = useStore(state => state.user?.uid);
    const [retry, setRetry] = useState(0);
    const [result, setResult] = useState<{ userId: string; tracks: LicensingCatalogTrack[]; error?: string }>();
    useEffect(() => {
        if (!enabled || !userId) return;
        let cancelled = false;
        void loadLicensingCatalog(userId).then(tracks => {
            if (!cancelled) setResult({ userId, tracks });
        }).catch(error => {
            if (!cancelled) setResult({ userId, tracks: [], error: error instanceof Error ? error.message : 'Could not load your catalog.' });
        });
        return () => { cancelled = true; };
    }, [userId, enabled, retry]);
    const current = result?.userId === userId ? result : undefined;
    return { tracks: current?.tracks ?? EMPTY, error: current?.error, loading: enabled && Boolean(userId) && !current, retry: () => { setResult(undefined); setRetry(value => value + 1); } };
}
