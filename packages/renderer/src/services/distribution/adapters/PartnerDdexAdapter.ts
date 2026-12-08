/**
 * PartnerDdexAdapter (ISSUE-1772)
 *
 * For distributors that publish no self-serve delivery API: all seven
 * (DistroKid, TuneCore, CD Baby, Symphonic, Believe, ONErpm, UnitedMasters). Their real delivery routes are a DDEX package over SFTP,
 * for an account the distributor has set up for it (label and partner
 * accounts), or an upload by the artist in the distributor's own app.
 *
 * So this adapter:
 * - checks the release against the distributor's requirements;
 * - builds the DDEX release message (ERN);
 * - delivers it by SFTP only when the account has SFTP access the
 *   distributor issued and the desktop app's SFTP bridge is available, with
 *   the audio and cover art the message names in the package (copied from
 *   this computer, or downloaded and checked from indii's storage);
 * - otherwise says plainly that nothing was sent and where to upload it.
 *
 * It calls no invented HTTP endpoints, never reports a status it did not
 * read, and never returns zero earnings in place of a missing statement.
 */

import { BaseDistributorAdapter } from '@/services/distribution/adapters/BaseDistributorAdapter';
import { earningsService } from '@/services/distribution/EarningsService';
import type {
    DateRange,
    DistributorCredentials,
    DistributorEarnings,
    ExtendedGoldenMetadata,
    ReleaseAssets,
    ReleaseResult,
    ReleaseStatus,
    ValidationResult,
} from '@/services/distribution/types/distributor';
import { logger } from '@/utils/logger';

/** How the distributor can receive a release from indii. */
export type PartnerDeliveryRoute =
    /** DDEX over SFTP when the distributor issued SFTP access; otherwise manual upload. */
    | 'sftp_or_manual'
    /** Only the artist's own upload in the distributor's app. */
    | 'manual_only';

type StagedFile = { type: 'content' | 'path'; data: string; name: string };

/** A local file the desktop app can copy into the package, or undefined for a cloud link. */
function localSource(asset?: { url: string; path?: string }): string | undefined {
    if (!asset) return undefined;
    if (asset.path) return asset.path;
    return asset.url?.startsWith('file://') ? asset.url : undefined;
}

/** A plain file name the desktop packager accepts (no folders, no traversal). */
function safeFileName(raw: string, fallback: string): string {
    const cleaned = raw.replace(/[\\/\0\r\n]/g, '-').replace(/\.{2,}/g, '.').trim().slice(0, 200);
    return cleaned && cleaned !== 'batch.xml' ? cleaned : fallback;
}

/**
 * Gives the audio and cover the file names the release message and the
 * package will both use, so the message always names files the package has.
 */
export function withPackageFileNames(metadata: ExtendedGoldenMetadata, assets: ReleaseAssets): ReleaseAssets {
    const audio = assets.audioFile;
    const cover = assets.coverArt;
    return {
        ...assets,
        ...(audio ? { audioFile: { ...audio, name: safeFileName(audio.name || `${metadata.trackTitle}.${audio.format}`, `track.${audio.format}`) } } : {}),
        ...(cover ? { coverArt: { ...cover, name: safeFileName(cover.name || (cover.mimeType === 'image/png' ? 'cover.png' : 'cover.jpg'), 'cover.jpg') } } : {}),
    };
}

/** How the master and cover get into an SFTP package, or why they cannot. */
export type PackagePlan =
    | { kind: 'local'; files: StagedFile[] }
    | {
        kind: 'cloud';
        audio: { fileName: string; masterAsset: Record<string, unknown> };
        cover: { fileName: string; coverAsset: Record<string, unknown> };
    }
    | { kind: 'blocked'; reason: string };

/**
 * Local files are copied as they are; masters and covers the wizard stored in
 * Firebase Storage are downloaded and checked by the desktop app
 * (`distribution:stage-partner-package`). Expects `withPackageFileNames` assets.
 */
export function packagePlan(metadata: ExtendedGoldenMetadata, assets: ReleaseAssets): PackagePlan {
    if ((metadata.tracks?.length ?? 0) > 1) {
        return { kind: 'blocked', reason: 'indii can send only single-track releases by SFTP today' };
    }
    const audio = assets.audioFile;
    const cover = assets.coverArt;
    if (!audio || !cover) {
        return { kind: 'blocked', reason: 'the release needs its master audio and cover art' };
    }
    const audioName = audio.name || `track.${audio.format}`;
    const coverName = cover.name || 'cover.jpg';

    const audioSource = localSource(audio);
    const coverSource = localSource(cover);
    if (audioSource && coverSource) {
        return {
            kind: 'local',
            files: [
                { type: 'path', data: audioSource, name: audioName },
                { type: 'path', data: coverSource, name: coverName },
            ],
        };
    }

    if (audio.storagePath && audio.contentHash && audio.masterFingerprint && cover.storagePath && cover.contentHash) {
        return {
            kind: 'cloud',
            audio: {
                fileName: audioName,
                masterAsset: {
                    content_hash: audio.contentHash,
                    download_url: audio.url,
                    master_fingerprint: audio.masterFingerprint,
                    mime_type: audio.mimeType,
                    original_file_name: audioName,
                    size_bytes: audio.sizeBytes,
                    storage_path: audio.storagePath,
                },
            },
            cover: {
                fileName: coverName,
                coverAsset: {
                    content_hash: cover.contentHash,
                    download_url: cover.url,
                    mime_type: cover.mimeType,
                    original_file_name: coverName,
                    size_bytes: cover.sizeBytes,
                    storage_path: cover.storagePath,
                },
            },
        };
    }

    return { kind: 'blocked', reason: 'the audio and cover art are neither on this computer nor saved as verified masters in indii' };
}

/** A fresh package folder id; the desktop packager accepts only UUIDs. */
function newStageId(): string {
    return globalThis.crypto.randomUUID();
}

export abstract class PartnerDdexAdapter extends BaseDistributorAdapter {
    protected abstract readonly deliveryRoute: PartnerDeliveryRoute;
    /** Where the artist uploads by hand, e.g. "the UnitedMasters app". */
    protected abstract readonly manualUploadPlace: string;

    /** Whether there is anything to authorize: SFTP access the distributor can issue. */
    get offersDeliveryConnection(): boolean {
        return this.deliveryRoute === 'sftp_or_manual';
    }

    /** True when this account can deliver by SFTP from here. */
    protected canDeliverBySftp(): boolean {
        return this.deliveryRoute === 'sftp_or_manual'
            && Boolean(this.credentials?.sftpHost && this.credentials?.sftpUsername)
            && typeof window !== 'undefined'
            && Boolean(window.electronAPI?.sftp && window.electronAPI?.distribution?.stageRelease);
    }

    async connect(credentials: DistributorCredentials): Promise<void> {
        if (this.deliveryRoute === 'manual_only') {
            throw new Error(`${this.name} has no delivery connection for indii. Upload the release in ${this.manualUploadPlace}.`);
        }
        if (!credentials.sftpHost || !credentials.sftpUsername) {
            throw new Error(`${this.name} delivers by SFTP only for accounts it has set up. Enter the SFTP host and username ${this.name} gave you.`);
        }
        await super.connect(credentials);
    }

    async createRelease(metadata: ExtendedGoldenMetadata, assets: ReleaseAssets): Promise<ReleaseResult> {
        const releaseId = metadata.id || `${this.id.toUpperCase()}-${Date.now()}`;
        const folderId = metadata.upc || releaseId;
        assets = withPackageFileNames(metadata, assets);

        try {
            const { ingestionNotificationService } = await import('@/services/distribution/proprietary-ingestion/IngestionNotificationService');
            const { INGESTION_CONFIG } = await import('@/core/config/ingestion');
            const ern = await ingestionNotificationService.generateERN(metadata, INGESTION_CONFIG.SYSTEM_IDENTIFIER, this.id, assets);
            if (!ern.success || !ern.xml) {
                return {
                    success: false,
                    status: 'failed',
                    releaseId,
                    errors: [{ code: 'ERN_FAILED', message: ern.error || `The release message could not be built. Nothing was sent to ${this.name}.` }],
                };
            }

            const stage = typeof window !== 'undefined' ? window.electronAPI?.distribution?.stageRelease : undefined;
            const message: StagedFile = { type: 'content', data: ern.xml, name: 'batch.xml' };
            let sftpBlockedReason: string | undefined;

            if (stage && this.canDeliverBySftp() && await this.isConnected()) {
                const plan = packagePlan(metadata, assets);
                const stagePartnerPackage = window.electronAPI?.distribution?.stagePartnerPackage;
                if (plan.kind === 'blocked') {
                    sftpBlockedReason = plan.reason;
                } else if (plan.kind === 'cloud' && !stagePartnerPackage) {
                    sftpBlockedReason = 'this version of the desktop app cannot download the master into the package';
                } else {
                    const stageId = newStageId();
                    const staged = plan.kind === 'local'
                        ? await stage(stageId, [message, ...plan.files])
                        : await stagePartnerPackage!({ stageId, ernXml: ern.xml, audio: plan.audio, cover: plan.cover });
                    if (!staged.success || !staged.packagePath) {
                        return {
                            success: false,
                            status: 'failed',
                            releaseId,
                            errors: [{ code: 'STAGING_FAILED', message: `The release package could not be prepared${staged.error ? ` (${staged.error})` : ''}. Nothing was sent to ${this.name}.` }],
                        };
                    }
                    const packagePath = staged.packagePath;
                    // Throws on failure; the catch below reports it.
                    await this.uploadBundle(packagePath, `/${folderId}`);
                    return {
                        success: true,
                        status: 'processing',
                        releaseId,
                        distributorReleaseId: folderId,
                        metadata: { packagePath, reviewRequired: true, note: `Uploaded to ${this.name} by SFTP. ${this.name} reviews it before stores receive it.` },
                    };
                }
            }

            // Hand-off: keep the release message on this computer when possible.
            const staged = stage ? await stage(newStageId(), [message]) : undefined;
            const packagePath = staged?.success ? staged.packagePath : undefined;
            const why = sftpBlockedReason ? ` Not sent by SFTP: ${sftpBlockedReason}.` : '';

            return {
                success: false,
                status: 'ready_for_manual_submission',
                releaseId,
                errors: [{
                    code: 'MANUAL_DELIVERY_REQUIRED',
                    message: `Nothing was sent to ${this.name}.${why} The release meets ${this.name}'s requirements; upload it in ${this.manualUploadPlace}.`,
                }],
                metadata: {
                    reviewRequired: true,
                    ...(packagePath ? { packagePath } : {}),
                    note: `No delivery to ${this.name} occurred.`,
                },
            };
        } catch (error: unknown) {
            logger.error(`[${this.name}] Delivery failed:`, error);
            return {
                success: false,
                status: 'failed',
                releaseId,
                errors: [{ code: 'DELIVERY_FAILED', message: error instanceof Error ? error.message : `Delivery to ${this.name} failed.` }],
            };
        }
    }

    async updateRelease(releaseId: string): Promise<ReleaseResult> {
        return {
            success: false,
            status: 'ready_for_manual_submission',
            distributorReleaseId: releaseId,
            errors: [{ code: 'UPDATE_MANUAL_REQUIRED', message: `Change this release in ${this.manualUploadPlace}. indii cannot update it at ${this.name}.` }],
        };
    }

    async takedownRelease(releaseId: string): Promise<ReleaseResult> {
        return {
            success: false,
            status: 'ready_for_manual_submission',
            distributorReleaseId: releaseId,
            errors: [{ code: 'TAKEDOWN_MANUAL_REQUIRED', message: `Request the takedown in ${this.manualUploadPlace}. Nothing was sent to ${this.name}.` }],
        };
    }

    /** No status feed exists from these distributors; the recorded status stays as it is. */
    async getReleaseStatus(_releaseId: string): Promise<ReleaseStatus> {
        throw new Error(`${this.name} provides no status feed to indii. Check the release in ${this.manualUploadPlace}.`);
    }

    /** Earnings come only from statements the artist imported; none is not the same as zero. */
    async getEarnings(releaseId: string, period: DateRange): Promise<DistributorEarnings> {
        const earnings = await earningsService.getEarnings(this.id, releaseId, period);
        if (!earnings) {
            throw new Error(`No ${this.name} statement has been imported for this release and period.`);
        }
        return earnings;
    }

    async getAllEarnings(period: DateRange): Promise<DistributorEarnings[]> {
        return earningsService.getAllEarnings(this.id, period);
    }

    async validateMetadata(metadata: ExtendedGoldenMetadata): Promise<ValidationResult> {
        const errors: ValidationResult['errors'] = [];
        const req = this.requirements.metadata;
        const value = (field: string): string => {
            if (field === 'trackTitle' || field === 'title') return metadata.trackTitle || '';
            if (field === 'artistName' || field === 'artist') return metadata.artistName || '';
            if (field === 'genre') return metadata.genre || '';
            if (field === 'labelName' || field === 'label') return metadata.labelName || '';
            if (field === 'releaseDate') return metadata.releaseDate || '';
            return '';
        };

        for (const field of req.requiredFields ?? []) {
            if (!value(field)) {
                errors.push({ code: `MISSING_${field.toUpperCase()}`, message: `${this.name} requires ${field}`, field, severity: 'error' });
            }
        }
        if (req.maxTitleLength && metadata.trackTitle && metadata.trackTitle.length > req.maxTitleLength) {
            errors.push({ code: 'TITLE_TOO_LONG', message: `Title must be ${req.maxTitleLength} characters or less`, field: 'trackTitle', severity: 'error' });
        }
        if (req.maxArtistNameLength && metadata.artistName && metadata.artistName.length > req.maxArtistNameLength) {
            errors.push({ code: 'ARTIST_TOO_LONG', message: `Artist name must be ${req.maxArtistNameLength} characters or less`, field: 'artistName', severity: 'error' });
        }
        if (req.isrcRequired && !metadata.isrc) errors.push({ code: 'MISSING_ISRC', message: `ISRC is required for ${this.name}`, field: 'isrc', severity: 'error' });
        if (req.upcRequired && !metadata.upc) errors.push({ code: 'MISSING_UPC', message: `UPC is required for ${this.name}`, field: 'upc', severity: 'error' });
        if (req.genreRequired && !metadata.genre) errors.push({ code: 'MISSING_GENRE', message: `Genre is required for ${this.name}`, field: 'genre', severity: 'error' });
        if (req.languageRequired && !metadata.language) errors.push({ code: 'MISSING_LANGUAGE', message: `Language is required for ${this.name}`, field: 'language', severity: 'error' });

        return { isValid: errors.length === 0, errors, warnings: [] };
    }

    async validateAssets(assets: ReleaseAssets): Promise<ValidationResult> {
        const errors: ValidationResult['errors'] = [];
        const cover = this.requirements.coverArt;
        const audio = this.requirements.audio;

        if (assets.coverArt) {
            const { width, height, sizeBytes, url } = assets.coverArt;
            if (width < cover.minWidth || height < cover.minHeight) {
                errors.push({ code: 'COVER_TOO_SMALL', message: `${this.name} needs cover art of at least ${cover.minWidth}x${cover.minHeight}px`, field: 'coverArt', severity: 'error' });
            }
            if (cover.maxWidth && cover.maxHeight && (width > cover.maxWidth || height > cover.maxHeight)) {
                errors.push({ code: 'COVER_TOO_LARGE', message: `Cover art must be at most ${cover.maxWidth}x${cover.maxHeight}px`, field: 'coverArt', severity: 'error' });
            }
            if (cover.maxSizeBytes && sizeBytes > cover.maxSizeBytes) {
                errors.push({ code: 'COVER_SIZE_LIMIT', message: `Cover art is too large (max ${cover.maxSizeBytes / (1024 * 1024)}MB)`, field: 'coverArt', severity: 'error' });
            }
            const rawExt = url.split('?')[0]?.split('.').pop()?.toLowerCase();
            const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
            if (cover.allowedFormats && (!ext || !(cover.allowedFormats as string[]).includes(ext))) {
                errors.push({ code: 'COVER_FORMAT_INVALID', message: `Cover art format must be one of: ${(cover.allowedFormats as string[]).join(', ')}`, field: 'coverArt', severity: 'error' });
            }
        } else {
            errors.push({ code: 'MISSING_COVER_ART', message: 'Cover art is required', field: 'coverArt', severity: 'error' });
        }

        const audioFiles = assets.audioFiles?.length ? assets.audioFiles : (assets.audioFile ? [assets.audioFile] : []);
        if (audioFiles.length === 0) {
            errors.push({ code: 'MISSING_AUDIO', message: 'Audio is required', field: 'audioFile', severity: 'error' });
        }
        audioFiles.forEach((file, index) => {
            const ext = file.format || file.url.split('?')[0]?.split('.').pop()?.toLowerCase();
            if (audio.allowedFormats && ext && !audio.allowedFormats.includes(ext)) {
                errors.push({ code: 'AUDIO_FORMAT_INVALID', message: `Track ${index + 1} format must be one of: ${audio.allowedFormats.join(', ')}`, field: `audioFiles[${index}]`, severity: 'error' });
            }
            if (audio.minSampleRate && file.sampleRate && file.sampleRate < audio.minSampleRate) {
                errors.push({ code: 'AUDIO_SAMPLE_RATE_LOW', message: `Track ${index + 1} sample rate must be at least ${audio.minSampleRate}Hz`, field: `audioFiles[${index}]`, severity: 'error' });
            }
            if (audio.minBitDepth && file.bitDepth && file.bitDepth < audio.minBitDepth) {
                errors.push({ code: 'AUDIO_BIT_DEPTH_LOW', message: `Track ${index + 1} bit depth must be at least ${audio.minBitDepth} bit`, field: `audioFiles[${index}]`, severity: 'error' });
            }
        });

        return { isValid: errors.length === 0, errors, warnings: [] };
    }
}
