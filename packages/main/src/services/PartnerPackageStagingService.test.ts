import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { stageCanonicalMasters, stageCanonicalCoverArt, mastersCleanup, coverCleanup } = vi.hoisted(() => ({
    stageCanonicalMasters: vi.fn(),
    stageCanonicalCoverArt: vi.fn(),
    mastersCleanup: vi.fn(),
    coverCleanup: vi.fn(),
}));

vi.mock('./MasterAudioStagingService', () => ({ stageCanonicalMasters }));
vi.mock('./CanonicalCoverArtStagingService', () => ({ stageCanonicalCoverArt }));

import { partnerPackagePath, stagePartnerPackage } from './PartnerPackageStagingService';

const STAGE_ID = '6f1c2b0e-8a4d-4c1f-9e3b-2d7a5c9e1f40';
const masterAsset = { storage_path: 'masters/u1/aaa/original.wav' };
const coverAsset = { storage_path: 'covers/u1/bbb/original.jpg' };

function input(overrides: Record<string, unknown> = {}) {
    return {
        stageId: STAGE_ID,
        ernXml: '<ern/>',
        audio: { fileName: 'Night Drive.wav', masterAsset },
        cover: { fileName: 'cover.jpg', coverAsset },
        ...overrides,
    };
}

describe('stagePartnerPackage (ISSUE-1772)', () => {
    let downloads: string;

    beforeEach(async () => {
        downloads = await fs.mkdtemp(path.join(os.tmpdir(), 'partner-package-test-'));
        await fs.writeFile(path.join(downloads, 'master.wav'), 'MASTER-BYTES');
        await fs.writeFile(path.join(downloads, 'cover.jpg'), 'COVER-BYTES');
        stageCanonicalMasters.mockResolvedValue({
            releaseData: { tracks: [{ master_asset: { ...masterAsset, local_path: path.join(downloads, 'master.wav') } }] },
            cleanup: mastersCleanup,
        });
        stageCanonicalCoverArt.mockResolvedValue({
            coverAsset: { ...coverAsset, local_path: path.join(downloads, 'cover.jpg') },
            cleanup: coverCleanup,
        });
    });

    afterEach(async () => {
        vi.clearAllMocks();
        await fs.rm(downloads, { recursive: true, force: true });
        await fs.rm(partnerPackagePath(STAGE_ID), { recursive: true, force: true });
    });

    it('writes the message and the verified master and cover under the names the message uses', async () => {
        const result = await stagePartnerPackage(input());

        expect(stageCanonicalMasters).toHaveBeenCalledWith({ tracks: [{ master_asset: masterAsset }] });
        expect(stageCanonicalCoverArt).toHaveBeenCalledWith(coverAsset);
        expect(result).toEqual({ packagePath: partnerPackagePath(STAGE_ID), files: ['batch.xml', 'Night Drive.wav', 'cover.jpg'] });
        await expect(fs.readFile(path.join(result.packagePath, 'batch.xml'), 'utf-8')).resolves.toBe('<ern/>');
        await expect(fs.readFile(path.join(result.packagePath, 'Night Drive.wav'), 'utf-8')).resolves.toBe('MASTER-BYTES');
        await expect(fs.readFile(path.join(result.packagePath, 'cover.jpg'), 'utf-8')).resolves.toBe('COVER-BYTES');
        expect(mastersCleanup).toHaveBeenCalledOnce();
        expect(coverCleanup).toHaveBeenCalledOnce();
    });

    it.each([
        ['a stage id that is not a UUID', { stageId: '../../etc' }],
        ['an audio name with a folder', { audio: { fileName: '../night.wav', masterAsset } }],
        ['a cover named like the message', { cover: { fileName: 'batch.xml', coverAsset } }],
        ['the same name for audio and cover', { cover: { fileName: 'Night Drive.wav', coverAsset } }],
        ['an empty message', { ernXml: '' }],
    ])('refuses %s before downloading anything', async (_label, overrides) => {
        await expect(stagePartnerPackage(input(overrides))).rejects.toThrow();
        expect(stageCanonicalMasters).not.toHaveBeenCalled();
    });

    it('builds no package when the master fails its checks', async () => {
        stageCanonicalMasters.mockRejectedValue(new Error('Canonical master SHA-256 mismatch.'));

        await expect(stagePartnerPackage(input())).rejects.toThrow('SHA-256 mismatch');
        expect(stageCanonicalCoverArt).not.toHaveBeenCalled();
        await expect(fs.access(partnerPackagePath(STAGE_ID))).rejects.toThrow();
    });

    it('removes the master download and builds no package when the cover fails its checks', async () => {
        stageCanonicalCoverArt.mockRejectedValue(new Error('Canonical cover must be at least 3000x3000.'));

        await expect(stagePartnerPackage(input())).rejects.toThrow('3000x3000');
        expect(mastersCleanup).toHaveBeenCalledOnce();
        await expect(fs.access(partnerPackagePath(STAGE_ID))).rejects.toThrow();
    });

    it('removes a half-written package when a copy fails, and both downloads', async () => {
        stageCanonicalCoverArt.mockResolvedValue({
            coverAsset: { ...coverAsset, local_path: path.join(downloads, 'missing.jpg') },
            cleanup: coverCleanup,
        });

        await expect(stagePartnerPackage(input())).rejects.toThrow();
        await expect(fs.access(partnerPackagePath(STAGE_ID))).rejects.toThrow();
        expect(mastersCleanup).toHaveBeenCalledOnce();
        expect(coverCleanup).toHaveBeenCalledOnce();
    });
});
