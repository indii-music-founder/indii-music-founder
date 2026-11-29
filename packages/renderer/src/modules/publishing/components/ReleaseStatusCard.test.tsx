import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ReleaseStatusCard } from '@/modules/publishing/components/ReleaseStatusCard';

const release = {
    id: 'r1', status: 'metadata_complete', assets: {},
    metadata: { trackTitle: 'Assembly Line Halo', artistName: 'Signal Bloom', releaseType: 'Single', genre: 'Electronic' },
} as never;

describe('ReleaseStatusCard', () => {
    // ISSUE-1741: `@lg` measured the page, not the card, so badges spilled out of
    // narrow cards. The card is its own container and the status badge follows it.
    it('sizes its badges by the card itself', () => {
        render(<ReleaseStatusCard release={release} isSelected={false} onToggleSelection={vi.fn()} onDelete={vi.fn()} />);

        const badge = screen.getByTestId('release-status-badge');
        expect(badge).toHaveClass('hidden', '@md:block');
        expect(badge.closest('.\\@container')).toContainElement(screen.getByText('Assembly Line Halo'));
        expect(screen.getByTestId('release-status-inline')).toHaveClass('@md:hidden');
    });

    it('names its icon-only buttons', () => {
        render(<ReleaseStatusCard release={release} isSelected={false} onToggleSelection={vi.fn()} onDelete={vi.fn()} />);

        expect(screen.getByRole('button', { name: 'Delete Assembly Line Halo' })).toBeInTheDocument();
        expect(screen.getByRole('button', { name: 'Select Assembly Line Halo' })).toHaveAttribute('aria-pressed', 'false');
    });
});
