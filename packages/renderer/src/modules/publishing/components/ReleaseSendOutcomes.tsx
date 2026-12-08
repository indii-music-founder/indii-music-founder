import React from 'react';
import type { DistributorSendOutcome, DistributorSendStatus } from '@/modules/publishing/services/sendReleaseToDistributors';

const LABEL: Record<DistributorSendStatus, string> = {
    sent: 'Sent',
    manual: 'Upload it yourself',
    unsupported: 'Upload it yourself',
    failed: 'Not sent',
};

const TONE: Record<DistributorSendStatus, string> = {
    sent: 'text-emerald-400',
    manual: 'text-amber-300',
    unsupported: 'text-amber-300',
    failed: 'text-red-400',
};

/** What happened at each chosen distributor (ISSUE-1772). */
export function ReleaseSendOutcomes({ outcomes }: { outcomes: DistributorSendOutcome[] }) {
    if (outcomes.length === 0) return null;
    return (
        <ul data-testid="release-send-outcomes" className="w-full max-w-md space-y-2 mb-4 text-left">
            {outcomes.map(outcome => (
                <li
                    key={outcome.distributorId}
                    data-testid={`release-send-outcome-${outcome.distributorId}`}
                    data-status={outcome.status}
                    className="rounded-lg border border-white/10 bg-white/[0.03] px-3 py-2"
                >
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-white">{outcome.name}</span>
                        <span className={`text-[11px] font-bold ${TONE[outcome.status]}`}>{LABEL[outcome.status]}</span>
                    </div>
                    <p className="mt-1 text-[11px] text-gray-400">{outcome.message}</p>
                </li>
            ))}
        </ul>
    );
}
