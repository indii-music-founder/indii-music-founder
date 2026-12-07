import React from 'react';
import { Sparkles } from 'lucide-react';
import type { MobileRemoteIntentJudgment } from '@/config/typesafeJudgments';
import { cn } from '@/lib/utils';
import { remoteUi } from '@/modules/mobile-remote/remoteUi';

interface JevRemoteHintBarProps {
    judgment: MobileRemoteIntentJudgment | null;
    onAction?: (judgment: MobileRemoteIntentJudgment) => void;
    className?: string;
}

/**
 * Jev's routing suggestion, shared across the remote's screens. The hint gets
 * two lines so it reads in full instead of being cut off under the button.
 * Never opens a stacked popup or modal overlay.
 */
export function JevRemoteHintBar({ judgment, onAction, className }: JevRemoteHintBarProps) {
    if (!judgment) return null;
    const department = judgment.recommendedDepartment
        ? judgment.recommendedDepartment.charAt(0).toUpperCase() + judgment.recommendedDepartment.slice(1)
        : null;

    return (
        <div
            data-testid="jev-remote-hint-bar"
            className={cn(remoteUi.card, 'flex items-center gap-3 px-3 py-2.5', className)}
        >
            <Sparkles className="size-4 shrink-0 text-[#FFB800]" aria-hidden="true" />
            <div className="min-w-0 flex-1">
                <p className="text-[11px] font-medium text-stone-400">Jev suggests{department ? ` ${department}` : ''}</p>
                <p className="text-[13px] leading-snug text-stone-200 line-clamp-2">{judgment.hint}</p>
            </div>
            {onAction && (
                <button
                    type="button"
                    onClick={() => onAction(judgment)}
                    data-testid="jev-remote-hint-action"
                    className={cn(remoteUi.secondaryButton, 'min-h-9 px-3 text-xs shrink-0 whitespace-nowrap')}
                >
                    {judgment.actionLabel}
                </button>
            )}
        </div>
    );
}

export default JevRemoteHintBar;
