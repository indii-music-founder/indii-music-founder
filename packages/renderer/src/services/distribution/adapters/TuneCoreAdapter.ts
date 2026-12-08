/**
 * TuneCore (ISSUE-1772 honesty pass)
 *
 * TuneCore publishes no current delivery API; its old partner API was
 * retired. The earlier adapter posted releases, status checks and earnings
 * requests to `api.tunecore.com/v1`, which is not a documented API. Releases
 * are now checked here and uploaded by the artist in TuneCore.
 */

import { PartnerDdexAdapter, type PartnerDeliveryRoute } from '@/services/distribution/adapters/PartnerDdexAdapter';
import type { DistributorId, DistributorRequirements } from '@/services/distribution/types/distributor';

export class TuneCoreAdapter extends PartnerDdexAdapter {
    readonly id: DistributorId = 'tunecore';
    readonly name = 'TuneCore';
    protected readonly deliveryRoute: PartnerDeliveryRoute = 'manual_only';
    protected readonly manualUploadPlace = 'your TuneCore account';

    readonly requirements: DistributorRequirements = {
        distributorId: 'tunecore',
        coverArt: {
            minWidth: 1600,
            minHeight: 1600,
            maxWidth: 3000,
            maxHeight: 3000,
            aspectRatio: '1:1',
            allowedFormats: ['jpg'],
            maxSizeBytes: 20 * 1024 * 1024,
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
            requiredFields: ['title', 'artist', 'genre', 'label'],
            maxTitleLength: 255,
            maxArtistNameLength: 255,
            isrcRequired: false, // TuneCore assigns an ISRC when the artist has none
            upcRequired: false,
            genreRequired: true,
            languageRequired: true,
        },
        timing: {
            minLeadTimeDays: 14,
            reviewTimeDays: 3,
        },
        pricing: {
            model: 'per_release',
            costPerRelease: 9.99, // Example single
            payoutPercentage: 100,
        }
    };
}
