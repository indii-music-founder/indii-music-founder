import { describe, it, expect } from 'vitest';
import {
    preflightBlockingErrors,
    runReleasePreflight,
    toPreflightRelease,
} from '@/modules/publishing/hooks/releasePreflight';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';
import type { ReleaseAssets } from '@/services/distribution/types/distributor';

const COVER = { url: 'https://storage.example/cover.png' } as ReleaseAssets['coverArt'];

const READY: Partial<ExtendedGoldenMetadata> = {
    trackTitle: 'Night Drive',
    artistName: 'Wiil',
    isrc: 'USRC17607839',
    upc: '036000291452',
    explicit: false,
    genre: 'Hip-Hop',
    labelName: 'New Detroit Music',
    releaseDate: '2027-01-15',
};

const ids = (items: { id: string }[]) => items.map(item => item.id);

/** ISSUE-1815: the wizard's ready gate runs the DSP pre-flight on the release being built. */
describe('release pre-flight at the wizard ready gate (ISSUE-1815)', () => {
    it('passes a complete single with valid identifiers', () => {
        const result = runReleasePreflight(READY, { coverArt: COVER });
        expect(result.errors).toEqual([]);
        expect(result.warnings).toEqual([]);
        expect(result.valid).toBe(true);
        expect(result.checksPassed).toBe(result.totalChecks);
    });

    it('blocks a malformed ISRC', () => {
        const result = runReleasePreflight({ ...READY, isrc: 'US-123' }, { coverArt: COVER });
        expect(ids(preflightBlockingErrors(result))).toEqual(['track-0-isrc-invalid']);
    });

    it('accepts the hyphenated ISRC form the wizard suggests', () => {
        const result = runReleasePreflight({ ...READY, isrc: 'US-NDM-26-00001' }, { coverArt: COVER });
        expect(result.errors).toEqual([]);
    });

    it('blocks a UPC with a wrong check digit', () => {
        const result = runReleasePreflight({ ...READY, upc: '036000291453' }, { coverArt: COVER });
        expect(ids(preflightBlockingErrors(result))).toEqual(['rel-upc-invalid']);
    });

    it('only warns about identifiers not yet assigned (the harness assigns them)', () => {
        const result = runReleasePreflight({ ...READY, isrc: '', upc: '' }, { coverArt: COVER });
        expect(preflightBlockingErrors(result)).toEqual([]);
        expect(ids(result.warnings).sort()).toEqual(['rel-upc-missing', 'track-0-isrc-missing']);
    });

    it('warns about "feat." in a title with no featured artist listed', () => {
        const result = runReleasePreflight({ ...READY, trackTitle: 'Night Drive (feat. Someone)' }, { coverArt: COVER });
        expect(ids(result.warnings)).toContain('track-0-feat-formatting');
        expect(preflightBlockingErrors(result)).toEqual([]);
    });

    it('does not repeat errors the wizard already states (title, artist, cover)', () => {
        const result = runReleasePreflight({ ...READY, trackTitle: '', artistName: '' }, {});
        expect(ids(result.errors)).toEqual(expect.arrayContaining(['rel-title-missing', 'rel-artist-missing']));
        expect(preflightBlockingErrors(result)).toEqual([]);
    });

    it('uses the release title when it differs from the track title', () => {
        const release = toPreflightRelease({ ...READY, releaseTitle: 'Night Drive EP' }, { coverArt: COVER });
        expect(release.title).toBe('Night Drive EP');
        expect(release.tracks[0]).toMatchObject({ title: 'Night Drive', isrc: 'USRC17607839', track_number: 1 });
        expect(release.artwork_url).toBe(COVER!.url);
    });
});
