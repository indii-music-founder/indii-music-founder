import { describe, it, expect } from 'vitest';
import { MetadataValidationService } from '@/services/distribution/MetadataValidationService';
import { IngestionMetadata } from '@/types/distribution';

describe('MetadataValidationService', () => {
    const validRelease: IngestionMetadata = {
        releaseId: 'rel-123',
        title: 'Neon Odyssey',
        artist: 'Aura',
        upc: '012345678905', // Valid GTIN-12
        artwork_url: 'https://cdn.indii.music/artworks/rel-123.png',
        tracks: [
            {
                title: 'Starlight',
                artist: 'Aura',
                isrc: 'USNDM2600001',
                track_number: 1,
                explicit: false,
            },
            {
                title: 'Solar Flare',
                artist: 'Aura',
                isrc: 'USNDM2600002',
                track_number: 2,
                explicit: false,
            }
        ]
    };

    it('passes completely for a valid release', () => {
        const result = MetadataValidationService.validateRelease(validRelease);
        expect(result.valid).toBe(true);
        expect(result.errors.length).toBe(0);
        expect(result.checksPassed).toBeGreaterThan(0);
    });

    it('flags missing or invalid UPC', () => {
        const releaseWithBadUPC: IngestionMetadata = {
            ...validRelease,
            upc: '12345', // Too short
        };
        const result = MetadataValidationService.validateRelease(releaseWithBadUPC);
        expect(result.valid).toBe(false);
        expect(result.errors.some(e => e.id === 'rel-upc-invalid')).toBe(true);
    });

    it('flags duplicate ISRCs across tracks in the same release', () => {
        const releaseWithDupeISRC: IngestionMetadata = {
            ...validRelease,
            tracks: [
                {
                    title: 'Track 1',
                    isrc: 'USNDM2600001',
                },
                {
                    title: 'Track 2',
                    isrc: 'USNDM2600001', // Duplicate!
                }
            ]
        };
        const result = MetadataValidationService.validateRelease(releaseWithDupeISRC);
        expect(result.valid).toBe(false);
        expect(result.errors.some(e => e.id.includes('isrc-duplicate'))).toBe(true);
    });

    it('flags invalid ISRC formatting', () => {
        const releaseWithBadISRC: IngestionMetadata = {
            ...validRelease,
            tracks: [
                {
                    title: 'Track 1',
                    isrc: 'NOT_AN_ISRC',
                }
            ]
        };
        const result = MetadataValidationService.validateRelease(releaseWithBadISRC);
        expect(result.valid).toBe(false);
        expect(result.errors.some(e => e.id.includes('isrc-invalid'))).toBe(true);
    });

    it('warns about featured-artist markers in a title, including "feat." and "ft." before a space (ISSUE-1815)', () => {
        const flagged = (title: string) => MetadataValidationService.validateRelease({
            ...validRelease,
            tracks: [{ ...validRelease.tracks[0]!, title }],
        }).warnings.some(item => item.id === 'track-0-feat-formatting');

        expect(flagged('Starlight (feat. Nova)')).toBe(true);
        expect(flagged('Starlight ft. Nova')).toBe(true);
        expect(flagged('Starlight featuring Nova')).toBe(true);
        // Not a marker: the letters sit inside a word
        expect(flagged('Defeat. Again')).toBe(false);
        expect(flagged('Aft. Noon')).toBe(false);
    });

    it('accepts an ISRC written with separators and checks it in compact form (ISSUE-1815)', () => {
        const hyphenated = MetadataValidationService.validateRelease({
            ...validRelease,
            tracks: [{ ...validRelease.tracks[0]!, isrc: 'US-NDM-26-00001' }, { ...validRelease.tracks[1]!, isrc: 'us ndm 26 00001' }],
        });
        // Both are valid ISRCs; written the same way they are one code, so the second is a duplicate.
        expect(hyphenated.errors.map(item => item.id)).toEqual(['track-1-isrc-duplicate']);
        expect(hyphenated.errors[0]!.message).toContain('"USNDM2600001"');
    });

    it('flags missing artwork', () => {
        const releaseNoArt: IngestionMetadata = {
            ...validRelease,
            artwork_url: '',
            cover_asset: undefined,
            cover_filename: undefined,
        };
        const draftResult = MetadataValidationService.validateRelease(releaseNoArt);
        expect(draftResult.valid).toBe(true);
        expect(draftResult.warnings.some(w => w.id === 'rel-cover-missing')).toBe(true);

        const strictResult = MetadataValidationService.validateRelease(releaseNoArt, { strict: true });
        expect(strictResult.valid).toBe(false);
        expect(strictResult.errors.some(e => e.id === 'rel-cover-missing')).toBe(true);
    });
});

