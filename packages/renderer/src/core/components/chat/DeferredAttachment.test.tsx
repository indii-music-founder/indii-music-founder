import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { DeferredAttachment } from '@/core/components/chat/DeferredAttachment';

const store = vi.hoisted(() => ({
    activeSessionId: 'thread' as string | null,
    loadMessageAttachments: vi.fn(async () => undefined),
}));

vi.mock('@/core/store', () => ({
    useStore: { getState: () => store },
}));

describe('DeferredAttachment', () => {
    let observers: Array<{ callback: IntersectionObserverCallback; options?: IntersectionObserverInit; disconnect: ReturnType<typeof vi.fn> }>;

    const scrollIntoView = (isIntersecting: boolean) => {
        const observer = observers[observers.length - 1]!;
        observer.callback([{ isIntersecting } as IntersectionObserverEntry], observer as unknown as IntersectionObserver);
    };

    beforeEach(() => {
        store.activeSessionId = 'thread';
        store.loadMessageAttachments.mockReset();
        store.loadMessageAttachments.mockResolvedValue(undefined);
        observers = [];
        vi.stubGlobal('IntersectionObserver', class {
            disconnect = vi.fn();
            observe = vi.fn();
            constructor(public callback: IntersectionObserverCallback, public options?: IntersectionObserverInit) {
                observers.push(this);
            }
        });
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllGlobals();
    });

    it('names the file it is standing in for', () => {
        render(<DeferredAttachment messageId="m1" filename="cover.png" />);
        expect(screen.getByRole('status')).toHaveTextContent('Loading cover.png…');
    });

    it('downloads nothing while it is off screen', () => {
        render(<DeferredAttachment messageId="m1" />);
        scrollIntoView(false);
        expect(store.loadMessageAttachments).not.toHaveBeenCalled();
        expect(screen.getByRole('status')).toHaveTextContent('Loading attachment…');
    });

    it('asks for its message when it comes into view', () => {
        render(<DeferredAttachment messageId="m1" />);
        scrollIntoView(true);

        expect(store.loadMessageAttachments).toHaveBeenCalledExactlyOnceWith('thread', 'm1');
    });

    it('does not start a second download while one is in flight', () => {
        store.loadMessageAttachments.mockReturnValue(new Promise(() => { }));
        render(<DeferredAttachment messageId="m1" />);
        scrollIntoView(true);
        scrollIntoView(false);
        scrollIntoView(true);

        expect(store.loadMessageAttachments).toHaveBeenCalledTimes(1);
    });

    it('asks again while it is still on screen and nothing was handed over', async () => {
        vi.useFakeTimers();
        render(<DeferredAttachment messageId="m1" />);
        scrollIntoView(true);
        await vi.advanceTimersByTimeAsync(499);
        expect(store.loadMessageAttachments).toHaveBeenCalledTimes(1);

        await vi.advanceTimersByTimeAsync(1);
        expect(store.loadMessageAttachments).toHaveBeenCalledTimes(2);
        await vi.advanceTimersByTimeAsync(1000);
        expect(store.loadMessageAttachments).toHaveBeenCalledTimes(3);
    });

    it('stops asking once it is scrolled away or removed', async () => {
        vi.useFakeTimers();
        const { unmount } = render(<DeferredAttachment messageId="m1" />);
        scrollIntoView(true);
        await vi.advanceTimersByTimeAsync(0);
        scrollIntoView(false);
        await vi.advanceTimersByTimeAsync(60_000);
        expect(store.loadMessageAttachments).toHaveBeenCalledTimes(1);

        scrollIntoView(true);
        await vi.advanceTimersByTimeAsync(0);
        expect(store.loadMessageAttachments).toHaveBeenCalledTimes(2);
        unmount();
        await vi.advanceTimersByTimeAsync(60_000);
        expect(store.loadMessageAttachments).toHaveBeenCalledTimes(2);
    });

    it('stops watching when it leaves the page', () => {
        const { unmount } = render(<DeferredAttachment messageId="m1" />);
        unmount();
        expect(observers[0]!.disconnect).toHaveBeenCalled();
        expect(store.loadMessageAttachments).not.toHaveBeenCalled();
    });

    it('asks straight away where visibility cannot be observed', () => {
        vi.stubGlobal('IntersectionObserver', undefined);
        render(<DeferredAttachment messageId="m1" />);
        expect(store.loadMessageAttachments).toHaveBeenCalledExactlyOnceWith('thread', 'm1');
    });

    it('asks for nothing when no conversation is open', () => {
        store.activeSessionId = null;
        render(<DeferredAttachment messageId="m1" />);
        scrollIntoView(true);
        expect(store.loadMessageAttachments).not.toHaveBeenCalled();
    });
});
