import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getDocs, where } from 'firebase/firestore';
import { auth } from '@/services/firebase';
import { loadLicensingCatalog } from '@/services/licensing/LicensingCatalogService';
vi.mock('@/services/firebase', () => ({ auth: { currentUser: { uid: 'artist-a' } }, db: {} }));
vi.mock('firebase/firestore', () => ({ collection: vi.fn(), query: vi.fn(), limit: vi.fn(), where: vi.fn(), getDocs: vi.fn() }));

describe('licensing catalog source', () => {
    beforeEach(() => { vi.resetAllMocks(); Object.assign(auth, { currentUser: { uid: 'artist-a' } }); });
    it('reads actual owner metadata without turning a release into clearance evidence', async () => {
        vi.mocked(getDocs).mockResolvedValue({ docs: [{ id: 'release-a', data: () => ({ metadata: { trackTitle: 'Signal', artistName: 'Artist', genre: 'Soul', mood: ['calm'] }, isCleared: true }) }] } as never);
        expect(await loadLicensingCatalog('artist-a')).toEqual([expect.objectContaining({ title: 'Signal', artist: 'Artist', mood: 'calm', bpm: null, isCleared: false })]);
        expect(where).toHaveBeenCalledWith('userId', '==', 'artist-a');
    });
    it('uses supported display fields when legacy metadata contains non-text values', async () => {
        vi.mocked(getDocs).mockResolvedValue({
            docs: [{
                id: 'legacy-release',
                data: () => ({ metadata: { trackTitle: 123, artistName: ['Artist'] }, title: ' Older Track ', artist: 'Older Artist' }),
            }],
        } as never);
        expect(await loadLicensingCatalog('artist-a')).toEqual([
            expect.objectContaining({ title: 'Older Track', artist: 'Older Artist' }),
        ]);
    });

    it('refuses another account before reading and propagates unavailable data', async () => {
        await expect(loadLicensingCatalog('artist-b')).rejects.toThrow('Sign in');
        expect(getDocs).not.toHaveBeenCalled();
        vi.mocked(getDocs).mockRejectedValue(new Error('Catalog read denied'));
        await expect(loadLicensingCatalog('artist-a')).rejects.toThrow('Catalog read denied');
    });
    it('drops a result when the account changes during the read', async () => {
        vi.mocked(getDocs).mockImplementation(async () => { Object.assign(auth, { currentUser: { uid: 'artist-b' } }); return { docs: [] } as never; });
        await expect(loadLicensingCatalog('artist-a')).rejects.toThrow('account changed');
    });
});
