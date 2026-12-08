/**
 * DistroKid (ISSUE-1772 honesty pass)
 *
 * DistroKid publishes no delivery API or SFTP for artists; its one API is a
 * private partner integration. The earlier adapter uploaded to an invented
 * host (`sftp.distrokid.com`) and read invented report and status folders.
 * Releases are now checked here and uploaded by the artist in DistroKid.
 */

import { PartnerDdexAdapter, type PartnerDeliveryRoute } from '@/services/distribution/adapters/PartnerDdexAdapter';
import type { DistributorId, DistributorRequirements } from '@/services/distribution/types/distributor';

export class DistroKidAdapter extends PartnerDdexAdapter {
    readonly id: DistributorId = 'distrokid';
    readonly name = 'DistroKid';
    protected readonly deliveryRoute: PartnerDeliveryRoute = 'manual_only';
    protected readonly manualUploadPlace = 'your DistroKid account';

    readonly requirements: DistributorRequirements = {
        distributorId: 'distrokid',
        coverArt: {
            minWidth: 3000,
            minHeight: 3000,
            maxWidth: 6000,
            maxHeight: 6000,
            aspectRatio: '1:1',
            allowedFormats: ['jpg', 'png'],
            maxSizeBytes: 25 * 1024 * 1024,
            colorMode: 'RGB'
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
            maxTitleLength: 200,
            maxArtistNameLength: 100,
            isrcRequired: false, // DistroKid assigns ISRCs
            upcRequired: false,
            genreRequired: true,
            languageRequired: true,
        },
        timing: {
            minLeadTimeDays: 7,
            reviewTimeDays: 2,
        },
        pricing: {
            model: 'subscription',
            annualFee: 19.99,
            payoutPercentage: 100,
        }
    };
}
