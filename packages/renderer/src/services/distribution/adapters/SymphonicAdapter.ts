/**
 * Symphonic (ISSUE-1772 honesty pass)
 *
 * Symphonic works with labels through an account manager and publishes no
 * self-serve delivery API. A DDEX package goes by SFTP only when Symphonic
 * has issued SFTP access for the account; otherwise the release is checked
 * here and uploaded by the artist in Symphonic. The earlier adapter claimed
 * updates were sent when nothing was, and reported "in review" with nothing
 * to read.
 */

import { PartnerDdexAdapter, type PartnerDeliveryRoute } from '@/services/distribution/adapters/PartnerDdexAdapter';
import type { DistributorId, DistributorRequirements } from '@/services/distribution/types/distributor';

export class SymphonicAdapter extends PartnerDdexAdapter {
    readonly id: DistributorId = 'symphonic';
    readonly name = 'Symphonic';
    protected readonly deliveryRoute: PartnerDeliveryRoute = 'sftp_or_manual';
    protected readonly manualUploadPlace = 'your Symphonic account';

    readonly requirements: DistributorRequirements = {
        distributorId: 'symphonic',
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
            requiredFields: ['trackTitle', 'artistName', 'genre', 'labelName'],
            maxTitleLength: 500,
            maxArtistNameLength: 500,
            isrcRequired: true,
            upcRequired: true,
            genreRequired: true,
            languageRequired: true,
        },
        timing: {
            minLeadTimeDays: 14,
            reviewTimeDays: 5,
        },
        pricing: {
            model: 'revenue_share',
            payoutPercentage: 85,
        },
    };
}
