import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtendedGoldenMetadata } from '@/services/metadata/types';
import type { ReleaseAssets } from '@/services/distribution/types/distributor';

const { getAdapter, createRelease } = vi.hoisted(() => ({
    getAdapter: vi.fn(),
    createRelease: vi.fn(),
}));

vi.mock('@/services/distribution/DistributorService', () => ({
    DistributorService: { getAdapter, createRelease },
}));

import { sendReleaseToDistributors } from '@/modules/publishing/services/sendReleaseToDistributors';

const metadata = { trackTitle: 'Night Drive', artistName: 'Test Artist' } as unknown as ExtendedGoldenMetadata;
const assets = { audioFiles: [] } as unknown as ReleaseAssets;
const names: Record<string, string> = { ditto: 'Ditto Music' };

describe('sendReleaseToDistributors (ISSUE-1772)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        getAdapter.mockImplementation((id: string) => ({
            symphonic: { name: 'Symphonic' },
            distrokid: { name: 'DistroKid' },
            believe: { name: 'Believe' },
        } as Record<string, { name: string }>)[id]);
    });

    it('sends through each adapter with the saved release id and reports each result plainly', async () => {
        createRelease.mockImplementation(async (id: string) => {
            if (id === 'symphonic') {
                return { success: true, status: 'processing', metadata: { note: 'Uploaded to Symphonic by SFTP. Symphonic reviews it before stores receive it.' } };
            }
            if (id === 'distrokid') {
                return { success: false, status: 'ready_for_manual_submission', errors: [{ code: 'MANUAL_DELIVERY_REQUIRED', message: 'Nothing was sent to DistroKid. Upload it in your DistroKid account.' }] };
            }
            return { success: false, status: 'failed', errors: [{ code: 'STAGING_FAILED', message: 'The release package could not be prepared. Nothing was sent to Believe.' }] };
        });

        const outcomes = await sendReleaseToDistributors('rel-9', ['symphonic', 'distrokid', 'believe'], metadata, assets, id => names[id] ?? id);

        expect(createRelease).toHaveBeenCalledWith('symphonic', { ...metadata, id: 'rel-9' }, assets);
        expect(outcomes).toEqual([
            { distributorId: 'symphonic', name: 'Symphonic', status: 'sent', message: 'Uploaded to Symphonic by SFTP. Symphonic reviews it before stores receive it.' },
            { distributorId: 'distrokid', name: 'DistroKid', status: 'manual', message: 'Nothing was sent to DistroKid. Upload it in your DistroKid account.' },
            { distributorId: 'believe', name: 'Believe', status: 'failed', message: 'The release package could not be prepared. Nothing was sent to Believe.' },
        ]);
    });

    it('says plainly when indii has no way to send to a distributor, and calls nothing', async () => {
        const [outcome] = await sendReleaseToDistributors('rel-9', ['ditto'], metadata, assets, id => names[id] ?? id);

        expect(createRelease).not.toHaveBeenCalled();
        expect(outcome).toMatchObject({ distributorId: 'ditto', name: 'Ditto Music', status: 'unsupported' });
        expect(outcome!.message).toMatch(/indii cannot send to Ditto Music\. Nothing was sent/);
    });

    it('turns a thrown error into a failed outcome without stopping the others', async () => {
        createRelease.mockImplementation(async (id: string) => {
            if (id === 'symphonic') throw new Error('Release creation timed out for symphonic');
            return { success: false, status: 'ready_for_manual_submission', errors: [{ code: 'MANUAL_DELIVERY_REQUIRED', message: 'Upload it yourself.' }] };
        });

        const outcomes = await sendReleaseToDistributors('rel-9', ['symphonic', 'distrokid'], metadata, assets, id => id);

        expect(outcomes[0]).toMatchObject({ status: 'failed' });
        expect(outcomes[0]!.message).toMatch(/timed out.*Nothing was confirmed as sent/);
        expect(outcomes[1]).toMatchObject({ status: 'manual' });
    });

    it('never calls a successful-looking result "sent" unless the distributor took it', async () => {
        createRelease.mockResolvedValue({ success: true, status: 'validating' });

        const [outcome] = await sendReleaseToDistributors('rel-9', ['symphonic'], metadata, assets, id => id);

        expect(outcome!.status).toBe('failed');
    });
});
