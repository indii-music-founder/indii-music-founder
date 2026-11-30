import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ThreePanelDashboard } from '@/components/layout/ThreePanelDashboard';

function renderShell() {
    render(
        <ThreePanelDashboard moduleName="Finance" headerIcon={null} title="Finance" subtitle="" bgBlobClass="" iconBgClass="" iconShadowClass="" leftPanel={<div />}>
            <div>Body</div>
        </ThreePanelDashboard>,
    );
}

describe('ThreePanelDashboard', () => {
    // Regression: ISSUE-1735 — without min-h-0 at every level a flex column grows
    // past the window, the outer overflow-hidden clips it and nothing scrolls.
    it.each(['three-panel-center', 'three-panel-content'])('lets the page scroll: %s may shrink', testId => {
        renderShell();

        expect(screen.getByTestId(testId)).toHaveClass('flex-1', 'min-h-0');
    });

    it('keeps the header clear of the floating rail buttons', () => {
        renderShell();

        expect(screen.getByRole('heading', { name: 'Finance' }).closest('.z-10'))
            .toHaveClass('pl-[var(--rail-trigger-left,0px)]', 'pr-[var(--rail-trigger-right,0px)]');
    });

    it('keeps the title clear of its actions (ISSUE-1747)', () => {
        render(
            <ThreePanelDashboard
                moduleName="Publishing" title="Publishing" subtitle="Rights" headerIcon={<span />}
                bgBlobClass="" iconBgClass="" iconShadowClass="" leftPanel={null}
                actions={<button>New Release</button>}
            >
                <span />
            </ThreePanelDashboard>
        );
        const title = screen.getByRole('heading', { name: 'Publishing' });
        expect(title).toHaveClass('shrink-0');
        expect(title.parentElement).toHaveClass('min-w-fit');
        expect(title.parentElement!.parentElement).toHaveClass('flex-wrap');
        expect(screen.getByTestId('publishing-header')).not.toHaveClass('h-12');
        expect(screen.getByRole('button', { name: 'New Release' }).parentElement).not.toHaveClass('shrink-0');
    });
});
