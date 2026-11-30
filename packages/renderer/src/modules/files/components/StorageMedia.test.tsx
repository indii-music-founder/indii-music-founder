import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// Structural only: URL resolution is replaced here, so this is not evidence of real Storage access.
const { resolveStorageUrl } = vi.hoisted(() => ({ resolveStorageUrl: vi.fn() }));
vi.mock('@/services/storage/resolveStorageUrl', () => ({ resolveStorageUrl }));

import { StorageImage } from '@/modules/files/components/StorageMedia';

const gs = 'gs://bucket/users/u1/assets/a1';

describe('StorageImage', () => {
    beforeEach(() => resolveStorageUrl.mockReset());

    it('never hands a gs:// locator to the browser', async () => {
        resolveStorageUrl.mockResolvedValueOnce('https://firebasestorage.googleapis.com/a1');
        render(<StorageImage url={gs} alt="Cover" className="" fallback={<span>icon</span>} />);

        expect(screen.getByText('icon')).toBeInTheDocument();
        await waitFor(() => expect(screen.getByAltText('Cover')).toHaveAttribute('src', 'https://firebasestorage.googleapis.com/a1'));
    });

    it('keeps the file icon when the locator cannot be resolved', async () => {
        resolveStorageUrl.mockResolvedValueOnce(gs);
        render(<StorageImage url={gs} alt="Cover" className="" fallback={<span>icon</span>} />);

        await waitFor(() => expect(resolveStorageUrl).toHaveBeenCalledWith(gs));
        expect(screen.getByText('icon')).toBeInTheDocument();
        expect(screen.queryByAltText('Cover')).not.toBeInTheDocument();
    });

    it('renders a web URL directly', () => {
        render(<StorageImage url="https://storage.googleapis.com/x.png" alt="Cover" className="" fallback={null} />);
        expect(screen.getByAltText('Cover')).toHaveAttribute('src', 'https://storage.googleapis.com/x.png');
        expect(resolveStorageUrl).not.toHaveBeenCalled();
    });
});
