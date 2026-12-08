/**
 * Believe (ISSUE-1772)
 *
 * Believe works with labels and selected artists under contract and publishes
 * no self-serve delivery API. Partner accounts receive DDEX packages by SFTP;
 * everyone else uploads through their Believe account. The split is set per
 * contract (Believe describes commissions from under 10% to about 50%), so no
 * single payout rate is stated.
 */

import { PartnerDdexAdapter, type PartnerDeliveryRoute } from '@/services/distribution/adapters/PartnerDdexAdapter';
import type { DistributorId, DistributorRequirements } from '@/services/distribution/types/distributor';

export class BelieveAdapter extends PartnerDdexAdapter {
    readonly id: DistributorId = 'believe';
    readonly name = 'Believe';
    protected readonly deliveryRoute: PartnerDeliveryRoute = 'sftp_or_manual';
    protected readonly manualUploadPlace = 'your Believe account';

    readonly requirements: DistributorRequirements = {
        distributorId: 'believe',
        coverArt: {
            minWidth: 3000,
            minHeight: 3000,
            maxWidth: 6000,
            maxHeight: 6000,
            aspectRatio: '1:1',
            allowedFormats: ['jpg'],
            maxSizeBytes: 25 * 1024 * 1024,
            colorMode: 'RGB',
        },
        audio: {
            allowedFormats: ['wav', 'flac'],
            minSampleRate: 44100,
            recommendedSampleRate: 48000,
            minBitDepth: 16,
            channels: 'stereo',
        },
        metadata: {
            requiredFields: ['trackTitle', 'artistName', 'genre', 'labelName', 'releaseDate'],
            maxTitleLength: 300,
            maxArtistNameLength: 300,
            isrcRequired: true,
            upcRequired: true,
            genreRequired: true,
            languageRequired: true,
        },
        timing: {
            minLeadTimeDays: 21,
            reviewTimeDays: 7,
        },
        pricing: {
            model: 'negotiated',
            payoutPercentage: null,
        },
    };
}
