import { useEffect, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import type { BenchmarkConsentState } from '@indii/shared';
import { useStore } from '@/core/store';
import { useToast } from '@/core/context/ToastContext';
import { SettingRow, Toggle } from '@/modules/settings/settings-panel/SettingsShared';
import { BenchmarkConsentService } from '@/services/privacy/BenchmarkConsentService';
import { logger } from '@/utils/logger';

const DESCRIPTION =
    'Off unless you turn it on. When on, your release lead times, how long split sheets take to sign, committed ad spend, and how a promoted recording’s earnings compare with its ad spend (as a band, never an amount) count, without your name, toward benchmarks across artists. A figure is used only when at least 20 artists contribute and no one artist makes up more than 30% of it. Turning it off leaves you out of the next report.';
const RENEW =
    ' The benchmark terms changed since you opted in, so your data is not counted until you turn this on again.';

/** Opt-in to benchmarks across artists (BOS plan §6.2), saved to the account by the server. */
export function BenchmarkConsentToggle() {
    const uid = useStore((state) => state.user?.uid ?? null);
    const toast = useToast();
    const [consent, setConsent] = useState<BenchmarkConsentState | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!uid) return;
        let cancelled = false;
        BenchmarkConsentService.load()
            .then((value) => { if (!cancelled) setConsent(value); })
            .catch((error: unknown) => {
                logger.error('[Benchmarks] Failed to load benchmark consent', error);
                if (!cancelled) toast.error('Could not load your benchmark choice. Refresh to try again.');
            });
        return () => { cancelled = true; };
    }, [uid, toast]);

    const handleToggle = async (next: boolean) => {
        setSaving(true);
        try {
            setConsent(await BenchmarkConsentService.save(next));
            toast.success(next ? 'Your data now counts toward benchmarks.' : 'Your data is left out of benchmarks.');
        } catch (error: unknown) {
            logger.error('[Benchmarks] Failed to save benchmark consent', error);
            toast.error('Could not save your benchmark choice. Please try again.');
        } finally {
            setSaving(false);
        }
    };

    const needsRenewal = consent?.optedIn === true && !consent.counting;
    return (
        <SettingRow
            icon={BarChart3}
            label="Contribute to artist benchmarks"
            description={needsRenewal ? DESCRIPTION + RENEW : DESCRIPTION}
        >
            <Toggle
                label="Contribute to artist benchmarks"
                enabled={consent?.counting === true}
                disabled={!uid || consent === null || saving}
                onChange={(value) => void handleToggle(value)}
            />
        </SettingRow>
    );
}

export default BenchmarkConsentToggle;
