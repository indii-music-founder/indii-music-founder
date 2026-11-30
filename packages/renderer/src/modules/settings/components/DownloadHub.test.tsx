import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import DownloadHub from '@/modules/settings/components/DownloadHub';

describe('DownloadHub', () => {
    it('links only the build the release pipeline publishes', () => {
        render(<DownloadHub />);

        const links = screen.getAllByRole('link');
        expect(links).toHaveLength(1);
        expect(links[0]).toHaveTextContent('macOS');
        expect(screen.queryByText(/Intel/)).not.toBeInTheDocument();
        expect(screen.getAllByText('Not available yet')).toHaveLength(2);
    });
});
