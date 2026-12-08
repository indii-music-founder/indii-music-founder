import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { BelieveAdapter } from '@/services/distribution/adapters/BelieveAdapter';
import { OnerpmAdapter } from '@/services/distribution/adapters/OnerpmAdapter';
import { UnitedMastersAdapter } from '@/services/distribution/adapters/UnitedMastersAdapter';
import { DistroKidAdapter } from '@/services/distribution/adapters/DistroKidAdapter';
import { TuneCoreAdapter } from '@/services/distribution/adapters/TuneCoreAdapter';
import { CDBabyAdapter } from '@/services/distribution/adapters/CDBabyAdapter';
import { SymphonicAdapter } from '@/services/distribution/adapters/SymphonicAdapter';
import type { ExtendedGoldenMetadata, ReleaseAssets } from '@/services/distribution/types/distributor';

/**
 * ISSUE-1772: none of the seven distributors publishes a self-serve delivery
 * API. These adapters deliver a DDEX package by SFTP only for accounts the
 * distributor set up, with the audio and cover in the package, and otherwise
 * say plainly that nothing was sent.
 */

const { generateERN, getEarnings, getAllEarnings } = vi.hoisted(() => ({
    generateERN: vi.fn(),
    getEarnings: vi.fn(),
    getAllEarnings: vi.fn(),
}));

vi.mock('@/services/distribution/proprietary-ingestion/IngestionNotificationService', () => ({
    ingestionNotificationService: { generateERN },
}));

vi.mock('@/core/config/ingestion', () => ({
    INGESTION_CONFIG: { SYSTEM_IDENTIFIER: 'INDII-TEST' },
}));

vi.mock('@/services/distribution/EarningsService', () => ({
    earningsService: { getEarnings, getAllEarnings },
}));

const metadata = {
    id: 'rel-1',
    upc: '123456789012',
    trackTitle: 'Night Drive',
    artistName: 'Test Artist',
    genre: 'Electronic',
    labelName: 'Test Label',
    isrc: 'USABC2600001',
    releaseDate: '2027-01-15',
    language: 'eng',
} as unknown as ExtendedGoldenMetadata;

const assets = {
    coverArt: { url: 'https://cdn.example/cover.jpeg', mimeType: 'image/jpeg', width: 3000, height: 3000, sizeBytes: 4_000_000 },
    audioFiles: [{ url: 'https://cdn.example/track.wav', mimeType: 'audio/wav', sizeBytes: 50_000_000, format: 'wav', sampleRate: 44100, bitDepth: 24 }],
} as unknown as ReleaseAssets;

/** The audio and cover as files on this computer, which the package can carry. */
const localAssets = {
    ...assets,
    audioFile: { ...assets.audioFiles[0], name: 'night-drive.wav', path: '/Users/artist/Music/night-drive.wav' },
    coverArt: { ...assets.coverArt, name: 'cover.jpg', path: '/Users/artist/Pictures/cover.jpg' },
} as unknown as ReleaseAssets;

/** The master and cover as the release wizard saves them: verified copies in indii's storage. */
const cloudAssets = {
    ...assets,
    audioFile: {
        ...assets.audioFiles[0],
        name: 'Night Drive.wav',
        hash: 'a'.repeat(64),
        storagePath: `masters/u1/${'a'.repeat(64)}/original.wav`,
        contentHash: 'a'.repeat(64),
        masterFingerprint: `SHA256-${'a'.repeat(64)}`,
    },
    coverArt: {
        ...assets.coverArt,
        name: 'cover.jpg',
        storagePath: `covers/u1/${'b'.repeat(64)}/original.jpg`,
        contentHash: 'b'.repeat(64),
    },
} as unknown as ReleaseAssets;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const sftp = {
    connectDistributor: vi.fn(),
    uploadDirectory: vi.fn(),
    isConnected: vi.fn(),
    disconnect: vi.fn(),
};
const stageRelease = vi.fn();
const stagePartnerPackage = vi.fn();

function installDesktopBridge({ canDownloadMasters = true } = {}) {
    (window as unknown as { electronAPI: unknown }).electronAPI = {
        sftp,
        distribution: canDownloadMasters ? { stageRelease, stagePartnerPackage } : { stageRelease },
    };
}

describe('Partner DDEX adapters (ISSUE-1772)', () => {
    beforeEach(() => {
        generateERN.mockResolvedValue({ success: true, xml: '<ern/>' });
        sftp.connectDistributor.mockResolvedValue({ success: true });
        sftp.uploadDirectory.mockResolvedValue({ success: true });
        sftp.isConnected.mockResolvedValue(true);
        stageRelease.mockResolvedValue({ success: true, packagePath: '/tmp/pkg/123456789012' });
        stagePartnerPackage.mockResolvedValue({ success: true, packagePath: '/tmp/pkg/cloud', files: ['batch.xml', 'Night Drive.wav', 'cover.jpg'] });
    });

    afterEach(() => {
        delete (window as unknown as { electronAPI?: unknown }).electronAPI;
    });

    describe('connect', () => {
        it('refuses UnitedMasters, which offers indii no delivery connection', async () => {
            const adapter = new UnitedMastersAdapter();
            await expect(adapter.connect({ sftpHost: 'h', sftpUsername: 'u' })).rejects.toThrow(/Upload the release in the UnitedMasters app/);
            await expect(adapter.isConnected()).resolves.toBe(false);
        });

        it('refuses ONErpm without the SFTP host and username ONErpm issued', async () => {
            const adapter = new OnerpmAdapter();
            await expect(adapter.connect({ apiKey: 'key' })).rejects.toThrow(/Enter the SFTP host and username ONErpm gave you/);
            await expect(adapter.isConnected()).resolves.toBe(false);
        });

        it('connects Believe through the desktop SFTP bridge', async () => {
            installDesktopBridge();
            const adapter = new BelieveAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });
            expect(sftp.connectDistributor).toHaveBeenCalledWith('believe');
            await expect(adapter.isConnected()).resolves.toBe(true);
        });

        it('stays disconnected when the SFTP login fails', async () => {
            installDesktopBridge();
            sftp.connectDistributor.mockResolvedValue({ success: false, error: 'auth' });
            const adapter = new BelieveAdapter();
            await expect(adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label' })).rejects.toThrow(/Failed to establish SFTP connection/);
            await expect(adapter.isConnected()).resolves.toBe(false);
        });
    });

    describe('createRelease', () => {
        it('uploads the DDEX package by SFTP when the account has SFTP access', async () => {
            installDesktopBridge();
            const adapter = new OnerpmAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });

            const result = await adapter.createRelease(metadata, localAssets);

            expect(generateERN).toHaveBeenCalledWith(metadata, 'INDII-TEST', 'onerpm', localAssets);
            expect(stageRelease).toHaveBeenCalledWith(expect.stringMatching(UUID), [
                { type: 'content', data: '<ern/>', name: 'batch.xml' },
                { type: 'path', data: '/Users/artist/Music/night-drive.wav', name: 'night-drive.wav' },
                { type: 'path', data: '/Users/artist/Pictures/cover.jpg', name: 'cover.jpg' },
            ]);
            expect(sftp.uploadDirectory).toHaveBeenCalledWith('/tmp/pkg/123456789012', '/123456789012');
            expect(result).toMatchObject({ success: true, status: 'processing', distributorReleaseId: '123456789012' });
        });

        it('reports a failed upload instead of claiming delivery', async () => {
            installDesktopBridge();
            sftp.uploadDirectory.mockResolvedValue({ success: false, error: 'disk full' });
            const adapter = new BelieveAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });

            const result = await adapter.createRelease(metadata, localAssets);

            expect(result.success).toBe(false);
            expect(result.status).toBe('failed');
            expect(result.errors?.[0]?.code).toBe('DELIVERY_FAILED');
        });

        it('downloads the verified master and cover from indii into the package and uploads it', async () => {
            installDesktopBridge();
            const adapter = new SymphonicAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });

            const result = await adapter.createRelease(metadata, cloudAssets);

            expect(stageRelease).not.toHaveBeenCalled();
            expect(stagePartnerPackage).toHaveBeenCalledWith({
                stageId: expect.stringMatching(UUID),
                ernXml: '<ern/>',
                audio: {
                    fileName: 'Night Drive.wav',
                    masterAsset: {
                        content_hash: 'a'.repeat(64),
                        download_url: 'https://cdn.example/track.wav',
                        master_fingerprint: `SHA256-${'a'.repeat(64)}`,
                        mime_type: 'audio/wav',
                        original_file_name: 'Night Drive.wav',
                        size_bytes: 50_000_000,
                        storage_path: `masters/u1/${'a'.repeat(64)}/original.wav`,
                    },
                },
                cover: {
                    fileName: 'cover.jpg',
                    coverAsset: {
                        content_hash: 'b'.repeat(64),
                        download_url: 'https://cdn.example/cover.jpeg',
                        mime_type: 'image/jpeg',
                        original_file_name: 'cover.jpg',
                        size_bytes: 4_000_000,
                        storage_path: `covers/u1/${'b'.repeat(64)}/original.jpg`,
                    },
                },
            });
            // The release message names the same files the package carries.
            const ernAssets = generateERN.mock.calls[0][3] as ReleaseAssets;
            expect(ernAssets.audioFile?.name).toBe('Night Drive.wav');
            expect(ernAssets.coverArt?.name).toBe('cover.jpg');
            expect(sftp.uploadDirectory).toHaveBeenCalledWith('/tmp/pkg/cloud', '/123456789012');
            expect(result).toMatchObject({ success: true, status: 'processing' });
        });

        it('names files the package can hold: no folders, and never the message file', async () => {
            installDesktopBridge();
            const adapter = new SymphonicAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });
            const risky = {
                ...cloudAssets,
                audioFile: { ...cloudAssets.audioFile!, name: '../../etc/night.wav' },
                coverArt: { ...cloudAssets.coverArt!, name: 'batch.xml' },
            } as unknown as ReleaseAssets;

            await adapter.createRelease(metadata, risky);

            const input = stagePartnerPackage.mock.calls[0][0] as { audio: { fileName: string }; cover: { fileName: string } };
            expect(input.audio.fileName).not.toMatch(/[\\/]|\.\./);
            expect(input.cover.fileName).toBe('cover.jpg');
        });

        it('reports a master that fails the download checks and sends nothing', async () => {
            installDesktopBridge();
            stagePartnerPackage.mockResolvedValue({ success: false, error: 'Canonical master SHA-256 mismatch.' });
            const adapter = new BelieveAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });

            const result = await adapter.createRelease(metadata, cloudAssets);

            expect(sftp.uploadDirectory).not.toHaveBeenCalled();
            expect(result).toMatchObject({ success: false, status: 'failed' });
            expect(result.errors?.[0]?.code).toBe('STAGING_FAILED');
            expect(result.errors?.[0]?.message).toMatch(/SHA-256 mismatch.*Nothing was sent to Believe/);
        });

        it('hands off when an older desktop app cannot download the master', async () => {
            installDesktopBridge({ canDownloadMasters: false });
            const adapter = new SymphonicAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });

            const result = await adapter.createRelease(metadata, cloudAssets);

            expect(sftp.uploadDirectory).not.toHaveBeenCalled();
            expect(result.status).toBe('ready_for_manual_submission');
            expect(result.errors?.[0]?.message).toMatch(/Not sent by SFTP: this version of the desktop app cannot download the master/);
        });

        it('does not send a package without the music: online files without verified copies stop SFTP delivery', async () => {
            installDesktopBridge();
            const adapter = new SymphonicAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });
            const unverified = { ...assets, audioFile: assets.audioFiles[0] } as unknown as ReleaseAssets;

            const result = await adapter.createRelease(metadata, unverified);

            expect(stagePartnerPackage).not.toHaveBeenCalled();
            expect(sftp.uploadDirectory).not.toHaveBeenCalled();
            expect(result.status).toBe('ready_for_manual_submission');
            expect(result.errors?.[0]?.message).toMatch(/Nothing was sent to Symphonic\. Not sent by SFTP: the audio and cover art are neither on this computer nor saved as verified masters/);
        });

        it('does not send a multi-track release whose message names only one track', async () => {
            installDesktopBridge();
            const adapter = new OnerpmAdapter();
            await adapter.connect({ sftpHost: 'sftp.partner.example', sftpUsername: 'label', sftpPassword: 'pw' });

            const album = { ...metadata, tracks: [metadata, metadata] } as unknown as ExtendedGoldenMetadata;
            const result = await adapter.createRelease(album, localAssets);

            expect(sftp.uploadDirectory).not.toHaveBeenCalled();
            expect(result.errors?.[0]?.message).toMatch(/only single-track releases by SFTP/);
        });

        it('says nothing was sent and where to upload when there is no SFTP access', async () => {
            installDesktopBridge();
            const adapter = new UnitedMastersAdapter();

            const result = await adapter.createRelease(metadata, assets);

            expect(sftp.uploadDirectory).not.toHaveBeenCalled();
            expect(result.success).toBe(false);
            expect(result.status).toBe('ready_for_manual_submission');
            expect(result.errors?.[0]?.code).toBe('MANUAL_DELIVERY_REQUIRED');
            expect(result.errors?.[0]?.message).toMatch(/Nothing was sent to UnitedMasters.*the UnitedMasters app/);
            expect(result.metadata?.packagePath).toBe('/tmp/pkg/123456789012');
        });

        it('hands off for manual upload in the web app, where nothing can be staged', async () => {
            const adapter = new BelieveAdapter();

            const result = await adapter.createRelease(metadata, assets);

            expect(result.status).toBe('ready_for_manual_submission');
            expect(result.metadata?.packagePath).toBeUndefined();
        });

        it('fails without sending when the release message cannot be built', async () => {
            installDesktopBridge();
            generateERN.mockResolvedValue({ success: false, error: 'Missing ISRC' });
            const adapter = new OnerpmAdapter();

            const result = await adapter.createRelease(metadata, assets);

            expect(stageRelease).not.toHaveBeenCalled();
            expect(result).toMatchObject({ success: false, status: 'failed' });
            expect(result.errors?.[0]).toMatchObject({ code: 'ERN_FAILED', message: 'Missing ISRC' });
        });
    });

    describe('DistroKid, TuneCore and CD Baby', () => {
        it.each([
            [new DistroKidAdapter(), /Upload the release in your DistroKid account/],
            [new TuneCoreAdapter(), /Upload the release in your TuneCore account/],
            [new CDBabyAdapter(), /Upload the release in your CD Baby account/],
        ])('refuse a delivery connection none of them offers (%#)', async (adapter, message) => {
            installDesktopBridge();
            await expect(adapter.connect({ sftpHost: 'sftp.invented.example', sftpUsername: 'u', apiKey: 'k' })).rejects.toThrow(message);
            expect(sftp.connectDistributor).not.toHaveBeenCalled();
        });

        it('offer nothing to authorize, unlike the distributors that issue SFTP access', () => {
            for (const adapter of [new DistroKidAdapter(), new TuneCoreAdapter(), new CDBabyAdapter(), new UnitedMastersAdapter()]) {
                expect(adapter.offersDeliveryConnection).toBe(false);
            }
            for (const adapter of [new SymphonicAdapter(), new OnerpmAdapter(), new BelieveAdapter()]) {
                expect(adapter.offersDeliveryConnection).toBe(true);
            }
        });

        it('call no web address: a TuneCore release is checked and handed off', async () => {
            const fetchSpy = vi.fn();
            vi.stubGlobal('fetch', fetchSpy);
            try {
                installDesktopBridge();
                const result = await new TuneCoreAdapter().createRelease(metadata, localAssets);
                expect(fetchSpy).not.toHaveBeenCalled();
                expect(sftp.uploadDirectory).not.toHaveBeenCalled();
                expect(result).toMatchObject({ success: false, status: 'ready_for_manual_submission' });
                expect(result.errors?.[0]?.message).toMatch(/Nothing was sent to TuneCore.*your TuneCore account/);
            } finally {
                vi.unstubAllGlobals();
            }
        });

        it('report no made-up status or zero earnings', async () => {
            getEarnings.mockResolvedValue(null);
            await expect(new DistroKidAdapter().getReleaseStatus('rel-1')).rejects.toThrow(/no status feed/);
            await expect(new CDBabyAdapter().getEarnings('rel-1', { startDate: '2027-01-01', endDate: '2027-01-31' }))
                .rejects.toThrow(/No CD Baby statement has been imported/);
        });
    });

    describe('status and earnings', () => {
        it('has no status feed to read, so it throws instead of inventing one', async () => {
            await expect(new BelieveAdapter().getReleaseStatus('rel-1')).rejects.toThrow(/no status feed/);
        });

        it('throws when no statement was imported instead of returning zero', async () => {
            getEarnings.mockResolvedValue(null);
            await expect(new OnerpmAdapter().getEarnings('rel-1', { startDate: '2027-01-01', endDate: '2027-01-31' }))
                .rejects.toThrow(/No ONErpm statement has been imported/);
        });

        it('returns earnings from an imported statement', async () => {
            const statement = { distributorId: 'onerpm', releaseId: 'rel-1', grossRevenue: 12.5 };
            getEarnings.mockResolvedValue(statement);
            await expect(new OnerpmAdapter().getEarnings('rel-1', { startDate: '2027-01-01', endDate: '2027-01-31' }))
                .resolves.toBe(statement);
            expect(getEarnings).toHaveBeenCalledWith('onerpm', 'rel-1', { startDate: '2027-01-01', endDate: '2027-01-31' });
        });

        it('sends updates and takedowns to the distributor\'s own app', async () => {
            const adapter = new UnitedMastersAdapter();
            await expect(adapter.updateRelease('rel-1')).resolves.toMatchObject({ status: 'ready_for_manual_submission' });
            await expect(adapter.takedownRelease('rel-1')).resolves.toMatchObject({ status: 'ready_for_manual_submission' });
        });
    });

    describe('validation', () => {
        it('accepts a release that meets Believe\'s requirements, with .jpeg cover art', async () => {
            const adapter = new BelieveAdapter();
            await expect(adapter.validateMetadata(metadata)).resolves.toMatchObject({ isValid: true });
            await expect(adapter.validateAssets(assets)).resolves.toMatchObject({ isValid: true });
        });

        it('requires the UPC Believe asks for', async () => {
            const result = await new BelieveAdapter().validateMetadata({ ...metadata, upc: undefined } as ExtendedGoldenMetadata);
            expect(result.isValid).toBe(false);
            expect(result.errors.map(e => e.code)).toContain('MISSING_UPC');
        });

        it('rejects FLAC and oversized cover art for UnitedMasters', async () => {
            const result = await new UnitedMastersAdapter().validateAssets({
                ...assets,
                coverArt: { ...assets.coverArt, width: 4000, height: 4000 },
                audioFiles: [{ ...assets.audioFiles[0], format: 'flac' }],
            } as ReleaseAssets);
            const codes = result.errors.map(e => e.code);
            expect(codes).toContain('COVER_TOO_LARGE');
            expect(codes).toContain('AUDIO_FORMAT_INVALID');
        });

        it('leaves Believe\'s payout to the contract instead of guessing a percentage', () => {
            expect(new BelieveAdapter().requirements.pricing).toMatchObject({ model: 'negotiated', payoutPercentage: null });
        });
    });
});
