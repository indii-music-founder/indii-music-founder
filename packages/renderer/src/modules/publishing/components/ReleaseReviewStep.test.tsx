import { describe, it, expect } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ReleaseReviewStep } from '@/modules/publishing/components/ReleaseReviewStep';
import { runReleasePreflight } from '@/modules/publishing/hooks/releasePreflight';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';
import type { ReleaseAssets } from '@/services/distribution/types/distributor';

const COVER = { url: 'https://storage.example/cover.png', mimeType: 'image/png', sizeBytes: 1, width: 3000, height: 3000 } as ReleaseAssets['coverArt'];
const METADATA: Partial<ExtendedGoldenMetadata> = {
    trackTitle: 'Night Drive (feat. Nova)',
    artistName: 'Wiil',
    isrc: '',
    explicit: false,
    genre: 'Hip-Hop',
    labelName: 'New Detroit Music',
    releaseDate: '2027-01-15',
    territories: ['Worldwide'],
};

/** ISSUE-1815: the review step shows the pre-flight's result before the artist submits. */
describe('ReleaseReviewStep pre-flight (ISSUE-1815)', () => {
    it('shows how many store checks passed and each warning', () => {
        const preflight = runReleasePreflight(METADATA, { coverArt: COVER });
        render(
            <ReleaseReviewStep metadata={METADATA} assets={{ coverArt: COVER }} validationErrors={[]} preflight={preflight} distributorNames="DistroKid" />,
        );

        const section = screen.getByRole('region', { name: 'Release pre-flight' });
        expect(within(section).getByTestId('release-preflight-summary')).toHaveTextContent(
            `${preflight.checksPassed} of ${preflight.totalChecks} store checks passed · nothing blocks submission`,
        );
        const warnings = within(section).getByTestId('release-preflight-warnings');
        expect(warnings).toHaveTextContent('contains "feat." in the title');
        expect(warnings).toHaveTextContent('missing an ISRC code');
        expect(warnings).toHaveTextContent('UPC / EAN barcode not yet assigned');
    });

    it('says how many findings must be fixed when the pre-flight has errors', () => {
        const preflight = runReleasePreflight({ ...METADATA, isrc: 'US-123' }, { coverArt: COVER });
        render(
            <ReleaseReviewStep
                metadata={METADATA}
                assets={{ coverArt: COVER }}
                validationErrors={['Pre-flight: Invalid ISRC "US-123" on track #1. Must match standard 12-character format (e.g. US-NDM-26-00001).']}
                preflight={preflight}
                distributorNames="DistroKid"
            />,
        );
        expect(screen.getByTestId('release-preflight-summary')).toHaveTextContent('1 must be fixed');
        expect(screen.getByText(/Pre-flight: Invalid ISRC "US-123"/)).toBeInTheDocument();
    });

    it('renders without a pre-flight result', () => {
        render(<ReleaseReviewStep metadata={METADATA} assets={{}} validationErrors={[]} distributorNames="DistroKid" />);
        expect(screen.queryByRole('region', { name: 'Release pre-flight' })).toBeNull();
    });
});
