/**
 * Release pre-flight at the wizard's ready gate (ISSUE-1815).
 *
 * The DSP pre-flight in `MetadataValidationService` (UPC check digit, ISRC
 * format and duplicates, featured-artist formatting, generic titles) ran only
 * on Distribution → QC, so a release made in the wizard reached submission
 * without it. The review step now runs it on the release being built.
 *
 * Non-strict: a missing UPC or ISRC is a warning, because the release harness
 * assigns both before delivery. A malformed one is an error and blocks submit.
 */
import {
    MetadataValidationService,
    type PreFlightCheckItem,
    type PreFlightValidationResult,
} from '@/services/distribution/MetadataValidationService';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';
import type { ReleaseAssets } from '@/services/distribution/types/distributor';
import type { IngestionMetadata } from '@/types/distribution';

/**
 * Pre-flight errors the wizard already reports in its own words (required
 * title, artist, track and cover art). They still count toward the result;
 * they are just not listed twice on the review step.
 */
const REPORTED_BY_WIZARD = new Set([
    'rel-title-missing',
    'rel-artist-missing',
    'rel-cover-missing',
    'rel-tracks-empty',
    'track-0-title-missing',
    'track-0-artist-missing',
]);

const trimmed = (value: string | undefined): string | undefined => {
    const text = value?.trim();
    return text ? text : undefined;
};

/** The wizard's single-track release in the shape the pre-flight checks. */
export function toPreflightRelease(
    metadata: Partial<ExtendedGoldenMetadata>,
    assets: Partial<ReleaseAssets>,
): IngestionMetadata {
    const trackTitle = trimmed(metadata.trackTitle) ?? '';
    const artist = trimmed(metadata.artistName);
    const upc = trimmed(metadata.upc);
    const isrc = trimmed(metadata.isrc);
    const label = trimmed(metadata.labelName);
    const genre = trimmed(metadata.genre);

    return {
        releaseId: 'release-wizard-draft',
        title: trimmed(metadata.releaseTitle) ?? trackTitle,
        ...(artist ? { artist } : {}),
        ...(upc ? { upc } : {}),
        ...(label ? { label } : {}),
        ...(genre ? { genre } : {}),
        ...(metadata.releaseDate ? { release_date: metadata.releaseDate } : {}),
        ...(assets.coverArt?.url ? { artwork_url: assets.coverArt.url } : {}),
        tracks: [{
            title: trackTitle,
            track_number: 1,
            ...(artist ? { artist } : {}),
            ...(isrc ? { isrc } : {}),
            ...(typeof metadata.explicit === 'boolean' ? { explicit: metadata.explicit } : {}),
        }],
    };
}

export function runReleasePreflight(
    metadata: Partial<ExtendedGoldenMetadata>,
    assets: Partial<ReleaseAssets>,
): PreFlightValidationResult {
    return MetadataValidationService.validateRelease(toPreflightRelease(metadata, assets));
}

/** Blocking pre-flight findings the wizard does not already state itself. */
export function preflightBlockingErrors(result: PreFlightValidationResult): PreFlightCheckItem[] {
    return result.errors.filter(item => !REPORTED_BY_WIZARD.has(item.id));
}
