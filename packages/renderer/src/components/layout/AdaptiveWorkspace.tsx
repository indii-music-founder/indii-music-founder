import React, { useCallback, useEffect, useReducer, useRef } from 'react';
import { PanelLeft, PanelRight, X } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useWorkspaceLayout } from '@/hooks/useWorkspaceLayout';
import { AdaptiveWorkspaceContext } from '@/components/layout/AdaptiveWorkspaceContext';
import { getColorForModule } from '@/core/theme/moduleColors';
import { type ModuleId } from '@/core/constants';

// Room a header leaves for a floating rail button: the button is at least the 44px touch
// target (in px, while phones shrink rem to 13px), at a 0.75rem inset; with the header's own
// 1rem padding this keeps a 0.5rem gap (ISSUE-1801).
const RAIL_TRIGGER_ROOM = 'calc(max(2.25rem, 44px) + 0.25rem)';

interface AdaptiveWorkspaceProps {
    children: React.ReactNode;
    leftRail?: React.ReactNode;
    rightRail?: React.ReactNode;
    leftRailLabel?: string;
    rightRailLabel?: string;
    className?: string;
    contentClassName?: string;
    /** Overrides the root `data-testid` for callers with an existing test contract (default: 'adaptive-workspace'). */
    testId?: string;
    /** Tints rail borders with this room's department color instead of the generic neutral edge. */
    deptModule?: ModuleId;
}

type DrawerSide = 'left' | 'right' | null;

type DrawerAction =
    | { type: 'open'; side: Exclude<DrawerSide, null> }
    | { type: 'close' };

function drawerReducer(_current: DrawerSide, action: DrawerAction): DrawerSide {
    return action.type === 'open' ? action.side : null;
}

/**
 * A department/manager-office frame that reacts to its own width rather than
 * the browser width. Secondary rails yield space before the main workspace is
 * allowed to become a narrow desktop sliver.
 */
export function AdaptiveWorkspace({
    children,
    leftRail,
    rightRail,
    leftRailLabel = 'Workspace navigation',
    rightRailLabel = 'Workspace details',
    className,
    contentClassName,
    testId = 'adaptive-workspace',
    deptModule,
}: AdaptiveWorkspaceProps) {
    const { ref, width, mode } = useWorkspaceLayout();
    const deptColors = deptModule ? getColorForModule(deptModule) : null;
    const railBorderClass = deptColors ? `${deptColors.border}/20` : 'border-white/5';
    const [openDrawer, dispatchDrawer] = useReducer(drawerReducer, null);
    const triggerRef = useRef<HTMLButtonElement | null>(null);
    const drawerRef = useRef<HTMLElement | null>(null);
    const leftRailRef = useRef<HTMLElement | null>(null);
    const rightRailRef = useRef<HTMLElement | null>(null);

    const hasPersistentLeftRail = Boolean(leftRail) && mode !== 'focused';
    const hasPersistentRightRail = Boolean(rightRail) && mode === 'wide';

    const activeDrawer =
        (openDrawer === 'left' && hasPersistentLeftRail) || (openDrawer === 'right' && hasPersistentRightRail)
            ? null
            : openDrawer;

    const closeDrawer = useCallback(() => {
        dispatchDrawer({ type: 'close' });
        triggerRef.current?.focus();
    }, []);

    useEffect(() => {
        if (!openDrawer) return;
        const persistentRail = openDrawer === 'left'
            ? (hasPersistentLeftRail ? leftRailRef.current : null)
            : (hasPersistentRightRail ? rightRailRef.current : null);
        if (!persistentRail) return;

        // A drawer is no longer an overlay once its rail is persistent. Clear
        // the stale intent so a later resize cannot reopen it over the canvas.
        dispatchDrawer({ type: 'close' });
        persistentRail.focus();
    }, [hasPersistentLeftRail, hasPersistentRightRail, openDrawer]);

    useEffect(() => {
        if (!activeDrawer) return;
        const focusableSelector = [
            'button:not([disabled])',
            '[href]',
            'input:not([disabled])',
            'select:not([disabled])',
            'textarea:not([disabled])',
            '[tabindex]:not([tabindex="-1"])',
        ].join(',');
        const focusableElements = () => Array.from(
            drawerRef.current?.querySelectorAll<HTMLElement>(focusableSelector) ?? [],
        );
        (focusableElements()[0] ?? drawerRef.current)?.focus();

        const onKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                closeDrawer();
                return;
            }
            if (event.key !== 'Tab') return;
            const focusable = focusableElements();
            if (focusable.length === 0) {
                event.preventDefault();
                drawerRef.current?.focus();
                return;
            }
            const first = focusable[0]!;
            const last = focusable[focusable.length - 1]!;
            if (event.shiftKey && document.activeElement === first) {
                event.preventDefault();
                last.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
                event.preventDefault();
                first.focus();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [activeDrawer, closeDrawer]);

    const openRail = (side: Exclude<DrawerSide, null>, event: React.MouseEvent<HTMLButtonElement>) => {
        triggerRef.current = event.currentTarget;
        dispatchDrawer({ type: 'open', side });
    };

    const renderDrawer = (side: Exclude<DrawerSide, null>, content: React.ReactNode, label: string) => {
        if (activeDrawer !== side) return null;
        return (
            <>
                <button
                    aria-label={`Close ${label}`}
                    className="absolute inset-0 z-30 bg-black/50 backdrop-blur-hairline"
                    onClick={closeDrawer}
                />
                <aside
                    ref={drawerRef}
                    role="dialog"
                    aria-modal="true"
                    aria-label={label}
                    tabIndex={-1}
                    className={cn(
                        'absolute inset-y-0 z-40 flex w-[min(20rem,calc(100%-2rem))] flex-col overflow-y-auto custom-scrollbar border-white/10 bg-[#0b0d11]/98 p-3 shadow-2xl',
                        side === 'left' ? 'left-0 border-r' : 'right-0 border-l',
                    )}
                >
                    <div className="mb-3 flex items-center justify-between border-b border-white/5 pb-2">
                        <span className="text-xs font-bold uppercase tracking-wider text-gray-300">{label}</span>
                        <button
                            aria-label={`Close ${label}`}
                            onClick={closeDrawer}
                            className="rounded-md p-1.5 text-gray-400 transition-colors hover:bg-white/10 hover:text-white"
                        >
                            <X size={16} />
                        </button>
                    </div>
                    {content}
                </aside>
            </>
        );
    };

    return (
        <AdaptiveWorkspaceContext.Provider value={{ mode, width }}>
            <div
                ref={ref}
                data-testid={testId}
                data-workspace-mode={mode}
                className={cn('absolute inset-0 flex min-w-0 overflow-hidden @container', className)}
                // The rail buttons float over the top corners; headers pad by these (ISSUE-1735).
                style={{
                    '--rail-trigger-left': leftRail && !hasPersistentLeftRail ? RAIL_TRIGGER_ROOM : '0px',
                    '--rail-trigger-right': rightRail && !hasPersistentRightRail ? RAIL_TRIGGER_ROOM : '0px',
                } as React.CSSProperties}
            >
                {hasPersistentLeftRail && (
                    <aside ref={leftRailRef} data-testid="adaptive-left-rail" aria-label={leftRailLabel} tabIndex={-1} className={cn('flex w-64 shrink-0 flex-col overflow-y-auto custom-scrollbar border-r p-3 @4xl:w-72 @6xl:w-80', railBorderClass)}>
                        {leftRail}
                    </aside>
                )}

                <main className={cn('flex min-w-0 flex-1 flex-col overflow-hidden', contentClassName)}>
                    {children}
                </main>

                {hasPersistentRightRail && (
                    <aside ref={rightRailRef} data-testid="adaptive-right-rail" aria-label={rightRailLabel} tabIndex={-1} className={cn('flex w-72 shrink-0 flex-col overflow-y-auto custom-scrollbar border-l p-3 @6xl:w-80', railBorderClass)}>
                        {rightRail}
                    </aside>
                )}

                {leftRail && !hasPersistentLeftRail && (
                    <button
                        data-testid="adaptive-left-rail-trigger"
                        aria-label={`Open ${leftRailLabel}`}
                        onClick={(event) => openRail('left', event)}
                        className="absolute left-3 top-3 z-20 rounded-lg border border-white/10 bg-black/70 p-2 text-gray-300 shadow-lg backdrop-blur transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <PanelLeft size={16} />
                    </button>
                )}
                {rightRail && !hasPersistentRightRail && (
                    <button
                        data-testid="adaptive-right-rail-trigger"
                        aria-label={`Open ${rightRailLabel}`}
                        onClick={(event) => openRail('right', event)}
                        className="absolute right-3 top-3 z-20 rounded-lg border border-white/10 bg-black/70 p-2 text-gray-300 shadow-lg backdrop-blur transition-colors hover:bg-white/10 hover:text-white"
                    >
                        <PanelRight size={16} />
                    </button>
                )}

                {leftRail && !hasPersistentLeftRail && renderDrawer('left', leftRail, leftRailLabel)}
                {rightRail && !hasPersistentRightRail && renderDrawer('right', rightRail, rightRailLabel)}
            </div>
        </AdaptiveWorkspaceContext.Provider>
    );
}
