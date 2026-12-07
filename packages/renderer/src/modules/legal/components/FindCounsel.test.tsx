import { describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { CounselCard, FindCounselPanel } from '@/modules/legal/components/FindCounsel';

describe('Find Counsel (ISSUE-1778)', () => {
    it('says no attorneys are listed and offers nothing to book', () => {
        render(<FindCounselPanel />);

        expect(screen.getByRole('heading', { name: 'No attorneys are listed yet' })).toBeInTheDocument();
        expect(screen.queryByText(/book/i, { selector: 'a, button' })).not.toBeInTheDocument();
        expect(screen.queryByText(/partner/i, { selector: 'span, h3' })).not.toBeInTheDocument();
        expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    });

    it('has one link, and it is the listing address, never a booking page', () => {
        render(<FindCounselPanel />);

        const links = screen.getAllByRole('link');
        expect(links).toHaveLength(1);
        expect(links[0]).toHaveAttribute('href', expect.stringMatching(/^mailto:legal@indii\.music\?/));
    });

    it('the sidebar card states the same thing and opens the Counsel tab', () => {
        const onFindCounsel = vi.fn();
        render(<CounselCard onFindCounsel={onFindCounsel} />);

        expect(screen.getByText('No attorneys are listed in indii yet.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: /how to find an attorney/i }));
        expect(onFindCounsel).toHaveBeenCalledTimes(1);
    });
});
