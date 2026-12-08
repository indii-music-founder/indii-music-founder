/**
 * PartnerPackageStagingService (ISSUE-1772)
 *
 * Builds the folder a partner SFTP delivery uploads: the DDEX release message
 * plus the master and cover art it names. The release wizard keeps both in
 * Firebase Storage, so they are downloaded here through the same checks the
 * direct-distribution path uses (Firebase Storage host only, content-addressed
 * path, exact size, SHA-256, measured audio format, square cover of at least
 * 3000px) and saved under the file names the message gives them.
 */

import * as fs from 'fs/promises';
import * as os from 'os';
import * as path from 'path';
import { z } from 'zod';
import { stageCanonicalMasters } from './MasterAudioStagingService';
import { stageCanonicalCoverArt } from './CanonicalCoverArtStagingService';

const SAFE_FILE_NAME = z.string().min(1).max(255).refine(
    name => path.basename(name) === name && !name.includes('..') && !/[\0\r\n\\/]/.test(name) && name !== 'batch.xml',
    { message: 'File name must be a plain file name' },
);

export const PartnerPackageInputSchema = z.object({
    stageId: z.string().uuid(),
    ernXml: z.string().min(1),
    audio: z.object({ fileName: SAFE_FILE_NAME, masterAsset: z.record(z.unknown()) }),
    cover: z.object({ fileName: SAFE_FILE_NAME, coverAsset: z.record(z.unknown()) }),
}).refine(input => input.audio.fileName !== input.cover.fileName, { message: 'Audio and cover need different file names' });

export type PartnerPackageInput = z.infer<typeof PartnerPackageInputSchema>;

/** The package folder for a stage id; the same layout `distribution:stage-release` uses. */
export function partnerPackagePath(stageId: string): string {
    return path.join(os.tmpdir(), 'indii-releases', stageId);
}

export async function stagePartnerPackage(rawInput: unknown): Promise<{ packagePath: string; files: string[] }> {
    const input = PartnerPackageInputSchema.parse(rawInput);

    // Both downloads are verified before the package folder is touched.
    const masters = await stageCanonicalMasters({ tracks: [{ master_asset: input.audio.masterAsset }] });
    try {
        const cover = await stageCanonicalCoverArt(input.cover.coverAsset);
        try {
            const stagedTrack = (masters.releaseData.tracks as Array<{ master_asset: { local_path: string } }>)[0];
            if (!stagedTrack) throw new Error('The master was not staged.');

            const packagePath = partnerPackagePath(input.stageId);
            await fs.rm(packagePath, { recursive: true, force: true });
            await fs.mkdir(packagePath, { recursive: true });
            try {
                await fs.writeFile(path.join(packagePath, 'batch.xml'), input.ernXml, 'utf-8');
                await fs.copyFile(stagedTrack.master_asset.local_path, path.join(packagePath, input.audio.fileName));
                await fs.copyFile(cover.coverAsset.local_path, path.join(packagePath, input.cover.fileName));
            } catch (error) {
                await fs.rm(packagePath, { recursive: true, force: true });
                throw error;
            }
            return { packagePath, files: ['batch.xml', input.audio.fileName, input.cover.fileName] };
        } finally {
            await cover.cleanup();
        }
    } finally {
        await masters.cleanup();
    }
}
