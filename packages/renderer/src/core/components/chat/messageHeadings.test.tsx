import { render, screen } from '@testing-library/react';
import ReactMarkdown from 'react-markdown';
import { describe, expect, it } from 'vitest';
import { messageHeadingComponents } from '@/core/components/chat/messageHeadings';

describe('messageHeadingComponents', () => {
    // ISSUE-1810: a reply's "# Plan" rendered as a page-level <h1>.
    it('renders message headings below the page and conversation headings', () => {
        render(
            <ReactMarkdown components={messageHeadingComponents}>
                {'# Plan\n\n## Budget\n\n### Venues\n\n#### Notes\n\n###### Fine print'}
            </ReactMarkdown>
        );

        expect(screen.queryAllByRole('heading', { level: 1 })).toHaveLength(0);
        expect(screen.queryAllByRole('heading', { level: 2 })).toHaveLength(0);
        expect(screen.getByRole('heading', { level: 3, name: 'Plan' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 4, name: 'Budget' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 5, name: 'Venues' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 6, name: 'Notes' })).toBeInTheDocument();
        expect(screen.getByRole('heading', { level: 6, name: 'Fine print' })).toBeInTheDocument();
    });
});
