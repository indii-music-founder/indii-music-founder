/**
 * ONErpm (ISSUE-1772)
 *
 * ONErpm publishes no self-serve delivery API. Label and partner accounts can
 * receive DDEX packages by SFTP when ONErpm sets that up; artists otherwise
 * upload in their ONErpm dashboard. On the free plan the artist keeps 85% of
 * store revenue (70% for YouTube Content ID).
 */

import { PartnerDdexAdapter, type PartnerDeliveryRoute } from '@/services/distribution/adapters/PartnerDdexAdapter';
import type { DistributorId, DistributorRequirements } from '@/services/distribution/types/distributor';

export class OnerpmAdapter extends PartnerDdexAdapter {
    readonly id: DistributorId = 'onerpm';
    readonly name = 'ONErpm';
    protected readonly deliveryRoute: PartnerDeliveryRoute = 'sftp_or_manual';
    protected readonly manualUploadPlace = 'your ONErpm dashboard';

    readonly requirements: DistributorRequirements = {
        distributorId: 'onerpm',
        coverArt: {
            minWidth: 3000,
            minHeight: 3000,
            maxWidth: 6000,
            maxHeight: 6000,
            aspectRatio: '1:1',
            allowedFormats: ['jpg', 'png'],
            maxSizeBytes: 20 * 1024 * 1024,
            colorMode: 'RGB',
        },
        audio: {
            allowedFormats: ['wav', 'flac'],
            minSampleRate: 44100,
            recommendedSampleRate: 44100,
            minBitDepth: 16,
            channels: 'stereo',
        },
        metadata: {
            requiredFields: ['trackTitle', 'artistName', 'genre', 'releaseDate'],
            maxTitleLength: 250,
            maxArtistNameLength: 250,
            isrcRequired: false,
            upcRequired: false,
            genreRequired: true,
            languageRequired: true,
        },
        timing: {
            minLeadTimeDays: 7,
            reviewTimeDays: 3,
        },
        pricing: {
            model: 'revenue_share',
            payoutPercentage: 85,
        },
    };
}
