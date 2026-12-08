/**
 * UnitedMasters (ISSUE-1772)
 *
 * UnitedMasters is artist-facing only: no public API and no partner SFTP for
 * indii, so releases are checked here and uploaded by the artist in the
 * UnitedMasters app. SELECT costs $59.99 a year and pays 100% of royalties.
 */

import { PartnerDdexAdapter, type PartnerDeliveryRoute } from '@/services/distribution/adapters/PartnerDdexAdapter';
import type { DistributorId, DistributorRequirements } from '@/services/distribution/types/distributor';

export class UnitedMastersAdapter extends PartnerDdexAdapter {
    readonly id: DistributorId = 'unitedmasters';
    readonly name = 'UnitedMasters';
    protected readonly deliveryRoute: PartnerDeliveryRoute = 'manual_only';
    protected readonly manualUploadPlace = 'the UnitedMasters app';

    readonly requirements: DistributorRequirements = {
        distributorId: 'unitedmasters',
        coverArt: {
            minWidth: 3000,
            minHeight: 3000,
            maxWidth: 3000,
            maxHeight: 3000,
            aspectRatio: '1:1',
            allowedFormats: ['jpg', 'png'],
            maxSizeBytes: 20 * 1024 * 1024,
            colorMode: 'RGB',
        },
        audio: {
            allowedFormats: ['wav'],
            minSampleRate: 44100,
            recommendedSampleRate: 44100,
            minBitDepth: 16,
            channels: 'stereo',
        },
        metadata: {
            requiredFields: ['trackTitle', 'artistName', 'genre'],
            maxTitleLength: 250,
            maxArtistNameLength: 250,
            isrcRequired: false,
            upcRequired: false,
            genreRequired: true,
            languageRequired: false,
        },
        timing: {
            minLeadTimeDays: 3,
            reviewTimeDays: 2,
        },
        pricing: {
            model: 'subscription',
            annualFee: 59.99,
            payoutPercentage: 100,
        },
    };
}
