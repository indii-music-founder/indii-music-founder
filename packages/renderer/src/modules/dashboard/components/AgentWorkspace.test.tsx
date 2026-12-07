import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import AgentWorkspace from '@/modules/dashboard/components/AgentWorkspace';
import { scrollModuleScrollerToTopAfterPaint } from '@/utils/scrollModuleScroller';

vi.mock('@/modules/dashboard/components/AgentHeader', () => ({ AgentHeader: () => <header>Agent</header> }));
vi.mock('@/modules/dashboard/components/EmptyState', () => ({ EmptyState: () => <div style={{ height: 3000 }}>Studio</div> }));
vi.mock('@/modules/dashboard/components/WorkspaceCanvas', () => ({ WorkspaceCanvas: () => null }));
vi.mock('@/modules/dashboard/components/OperationalApprovalGateBanner', () => ({ OperationalApprovalGateBanner: () => null }));
vi.mock('@/modules/dashboard/hooks/useAgentWorkspace', () => ({
    useAgentWorkspace: () => ({ isAgentProcessing: false, uptime: '0m', setCommandInput: vi.fn(), submitCommand: vi.fn() }),
}));
vi.mock('@/core/store', () => ({
    useStore: (selector: (state: { canvasItems: unknown[]; removeCanvasItem: () => void }) => unknown) =>
        selector({ canvasItems: [], removeCanvasItem: vi.fn() }),
}));

describe('AgentWorkspace', () => {
    afterEach(() => vi.restoreAllMocks());

    // Setting scrollTop while the Dashboard mounts forced a layout of the whole page
    // before it could be drawn, ~140 ms of a reopen (ISSUE-1793).
    it('does not touch scroll position while it mounts', () => {
        const descriptor = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
        const writes = vi.fn();
        vi.spyOn(Element.prototype, 'scrollTop', 'set').mockImplementation(function (this: Element, value: number) {
            writes(value);
            descriptor.set!.call(this, value);
        });

        render(<AgentWorkspace />);

        expect(screen.getByText('Studio')).toBeInTheDocument();
        expect(writes).not.toHaveBeenCalled();
    });

    it('still lands at the top: its scroller is the one Dashboard resets after the first paint', () => {
        vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => {
            callback(0);
            return 0;
        });
        render(<AgentWorkspace />);
        const scroller = screen.getByTestId('agent-workspace').querySelector<HTMLElement>('[data-workspace-scroller]')!;
        scroller.scrollTop = 400;

        scrollModuleScrollerToTopAfterPaint();

        expect(scroller.scrollTop).toBe(0);
    });
});
