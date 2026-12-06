import { useEffect, useRef } from 'react';
import { useStore } from '@/core/store';

interface DeferredAttachmentProps {
    messageId: string;
    filename?: string;
    className?: string;
}

/** How long to wait before asking again, per attempt, when nothing was handed over. */
const RETRY_DELAYS_MS = [500, 1000, 2000, 4000, 8000];

/**
 * Stands in for a stored attachment whose bytes have not been downloaded.
 * The download starts when this placeholder scrolls near the viewport, so a
 * long conversation only fetches the files someone actually looks at.
 */
export function DeferredAttachment({ messageId, filename, className }: DeferredAttachmentProps) {
    const ref = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const element = ref.current;
        if (!element) return;
        let mounted = true;
        let visible = false;
        let loading = false;
        let attempts = 0;
        let retry: ReturnType<typeof setTimeout> | undefined;

        const load = async () => {
            clearTimeout(retry);
            if (!mounted || !visible || loading) return;
            const state = useStore.getState();
            if (!state.activeSessionId) return;
            loading = true;
            await state.loadMessageAttachments(state.activeSessionId, messageId);
            loading = false;
            // A loaded or failed attachment replaces this placeholder. Still being
            // here means the conversation's stream was not ready to hand the file
            // over (it was just reopened), so ask again shortly while on screen.
            if (mounted && visible) {
                const delay = RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length - 1)]!;
                attempts += 1;
                retry = setTimeout(() => void load(), delay);
            }
        };
        const setVisible = (next: boolean) => {
            visible = next;
            if (visible) void load();
            else clearTimeout(retry);
        };

        let observer: IntersectionObserver | undefined;
        if (typeof IntersectionObserver === 'undefined') {
            setVisible(true);
        } else {
            observer = new IntersectionObserver(entries => {
                setVisible(entries[entries.length - 1]?.isIntersecting ?? false);
            }, { rootMargin: '300px' });
            observer.observe(element);
        }
        return () => {
            mounted = false;
            clearTimeout(retry);
            observer?.disconnect();
        };
    }, [messageId]);

    return (
        <div
            ref={ref}
            role="status"
            aria-live="polite"
            className={className ?? 'w-24 h-24 rounded-xl border border-white/10 bg-gray-900/50 flex items-center justify-center p-2 text-center text-[10px] text-gray-300 motion-safe:animate-pulse'}
        >
            {filename ? `Loading ${filename}…` : 'Loading attachment…'}
        </div>
    );
}
