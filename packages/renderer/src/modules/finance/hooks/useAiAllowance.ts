import { useEffect, useState } from 'react';
import { useStore } from '@/core/store';
import { CostControlService } from '@/services/billing/CostControlService';
import type { AiAllowance } from '@/services/billing/aiAllowance';

export type AiAllowanceState =
    | { status: 'loading' }
    | { status: 'unavailable' }
    | { status: 'ready'; allowance: AiAllowance };

/** This month's intelligence allowance for the signed-in user; reloads when `refreshKey` changes. */
export function useAiAllowance(refreshKey: unknown = 0): AiAllowanceState {
    const userId = useStore((state) => state.user?.uid);
    const [result, setResult] = useState<{ key: unknown; userId: string; allowance: AiAllowance | null } | null>(null);

    useEffect(() => {
        if (!userId) return;
        let active = true;
        void CostControlService.getMonthlyAiAllowance(userId).then((allowance) => {
            if (active) setResult({ key: refreshKey, userId, allowance });
        });
        return () => {
            active = false;
        };
    }, [userId, refreshKey]);

    if (!userId) return { status: 'unavailable' };
    if (!result || result.userId !== userId || result.key !== refreshKey) return { status: 'loading' };
    return result.allowance ? { status: 'ready', allowance: result.allowance } : { status: 'unavailable' };
}
