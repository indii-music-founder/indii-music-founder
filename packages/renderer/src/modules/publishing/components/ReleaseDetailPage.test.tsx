import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ReleaseDetailPage } from '@/modules/publishing/components/ReleaseDetailPage';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';

const metadata = {
    trackTitle: 'A finished song',
    artistName: 'Artist',
    genre: 'Electronic',
    splits: [{ legalName: 'B Performer', role: 'performer', percentage: 100, email: '' }],
} satisfies Pick<ExtendedGoldenMetadata, 'trackTitle' | 'artistName' | 'genre' | 'splits'>;

describe('Release detail split completion', () => {
    it('opens the existing release’s missing composition fields and preserves the recording section', () => {
        render(<ReleaseDetailPage releaseId="release-1" metadata={metadata as ExtendedGoldenMetadata}
            assets={{ audioFiles: [], coverArt: { url: '', width: 0, height: 0, mimeType: 'image/jpeg', sizeBytes: 0 } }} deployments={[]} canEditSplits releaseStatus="metadata_complete" />);
        fireEvent.click(screen.getByRole('button', { name: 'Add missing splits' }));
        expect(screen.getByRole('form', { name: 'Add missing splits' })).toHaveTextContent('A finished song');
        expect(screen.getByRole('group', { name: 'Composition shares' })).toBeInTheDocument();
        expect(screen.getByText('Recording shares already on file.')).toBeInTheDocument();
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
        expect(screen.queryByRole('form', { name: 'Add missing splits' })).not.toBeInTheDocument();
    });

    it('hides split completion on releases that are already delivering', () => {
        render(<ReleaseDetailPage releaseId="release-1" metadata={metadata as ExtendedGoldenMetadata}
            assets={{ audioFiles: [], coverArt: { url: '', width: 0, height: 0, mimeType: 'image/jpeg', sizeBytes: 0 } }} deployments={[]} canEditSplits releaseStatus="delivering" />);
        expect(screen.queryByRole('button', { name: 'Add missing splits' })).not.toBeInTheDocument();
    });
});
