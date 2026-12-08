import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { FastPathSongIngestionCard } from '@/modules/distribution/components/FastPathSongIngestionCard';

describe('FastPathSongIngestionCard', () => {
    // ISSUE-1808: the browser's own "Choose File / No file chosen" showed inside the drop zone.
    it('keeps the native file control visually hidden but labelled and usable', () => {
        render(<FastPathSongIngestionCard />);

        const input = screen.getByLabelText(/Choose an audio file or drag it here/);
        expect(input).toHaveAttribute('type', 'file');
        expect(input).toHaveClass('sr-only');

        const file = new File(['RIFF'], 'Midnight Horizon.wav', { type: 'audio/wav' });
        fireEvent.change(input, { target: { files: [file] } });

        expect(screen.getByText(/Midnight Horizon\.wav/)).toBeInTheDocument();
    });
});
