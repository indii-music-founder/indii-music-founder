/**
 * CD Baby (ISSUE-1772 honesty pass)
 *
 * CD Baby publishes no delivery API or SFTP for artists. The earlier adapter
 * uploaded to an invented host (`sftp.cdbaby.com`) and read invented status
 * and report folders. Releases are now checked here and uploaded by the
 * artist in CD Baby.
 */

import { PartnerDdexAdapter, type PartnerDeliveryRoute } from '@/services/distribution/adapters/PartnerDdexAdapter';
import type { DistributorId, DistributorRequirements } from '@/services/distribution/types/distributor';

export class CDBabyAdapter extends PartnerDdexAdapter {
    readonly id: DistributorId = 'cdbaby';
    readonly name = 'CD Baby';
    protected readonly deliveryRoute: PartnerDeliveryRoute = 'manual_only';
    protected readonly manualUploadPlace = 'your CD Baby account';

    readonly requirements: DistributorRequirements = {
        distributorId: 'cdbaby',
        coverArt: {
            minWidth: 1400,
            minHeight: 1400,
            maxWidth: 4000,
            maxHeight: 4000,
            aspectRatio: '1:1',
            allowedFormats: ['jpg', 'png'],
            maxSizeBytes: 10 * 1024 * 1024,
            colorMode: 'RGB'
        },
        audio: {
            allowedFormats: ['wav', 'flac'],
            minSampleRate: 44100,
            recommendedSampleRate: 44100,
            minBitDepth: 16,
            channels: 'stereo',
        },
        metadata: {
            requiredFields: ['trackTitle', 'artistName', 'genre', 'composer'],
            maxTitleLength: 200,
            maxArtistNameLength: 200,
            isrcRequired: false,
            upcRequired: false,
            genreRequired: true,
            languageRequired: true,
        },
        timing: {
            minLeadTimeDays: 10,
            reviewTimeDays: 5,
        },
        pricing: {
            model: 'per_release',
            costPerRelease: 9.95,
            payoutPercentage: 91, // CDBaby takes 9%
        }
    };
}
