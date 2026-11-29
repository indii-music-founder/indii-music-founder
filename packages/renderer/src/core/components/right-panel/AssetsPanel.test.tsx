import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import AssetsPanel from '@/core/components/right-panel/AssetsPanel';
import { useStore } from '@/core/store';
import { useAssetPickRequest } from '@/services/creative/assetPickRequest';

// Mock store
vi.mock('@/core/store', () => {
    const mockUseStore = vi.fn();
    (mockUseStore as any).setState = vi.fn();
    (mockUseStore as any).getState = vi.fn(() => ({}));
    return { useStore: mockUseStore };
});

// Thumbnails would otherwise be fetched from the real network, and a late reply
// logs after the worker closes (ISSUE-1737).
vi.mock('@/hooks/useSafeImageUrl', () => ({
    useSafeImageUrl: (url: string | null | undefined) => url ?? null,
    useSafeMediaUrl: (url: string | null | undefined) => ({ status: url ? 'ready' : 'idle', url: url ?? null, error: null }),
}));

// Structural-only rendering checks. Use the actual animation components;
// the remaining store doubles do not verify persisted customer behavior.
describe('AssetsPanel', () => {
    const mockToggleRightPanel = vi.fn();
    const mockSetSelectedItem = vi.fn();
    const mockSetViewMode = vi.fn();
    const mockSetModule = vi.fn();
    const mockRemoveItemFromProject = vi.fn();
    const mockRemoveUploadedImageFromProject = vi.fn();
    const mockRemoveUploadedAudioFromProject = vi.fn();
    const mockDeleteNode = vi.fn();

    const mockGeneratedHistory = [
        {
            id: 'gen-img-1',
            type: 'image' as const,
            url: 'https://example.com/gen-img-1.jpg',
            thumbnailUrl: 'https://example.com/gen-img-1-thumb.jpg',
            prompt: 'beautiful neon city sunset',
            timestamp: 1625097600000,
            projectId: 'test-project',
            origin: 'generated' as const,
        },
        {
            id: 'gen-vid-1',
            type: 'video' as const,
            url: 'https://example.com/gen-vid-1.mp4',
            thumbnailUrl: 'https://example.com/gen-vid-1-thumb.jpg',
            prompt: 'guitar performance vertical close-up',
            timestamp: 1625097800000,
            projectId: 'test-project',
            origin: 'generated' as const,
        }
    ];

    const mockUploadedImages = [
        {
            id: 'up-img-1',
            type: 'image' as const,
            url: 'https://example.com/up-img-1.jpg',
            thumbnailUrl: 'https://example.com/up-img-1.jpg',
            prompt: 'uploaded album art cover mockup',
            timestamp: 1625097400000,
            projectId: 'test-project',
            origin: 'uploaded' as const,
        }
    ];

    const mockUploadedAudio = [
        {
            id: 'up-aud-1',
            type: 'music' as const,
            url: 'https://example.com/up-aud-1.mp3',
            thumbnailUrl: '',
            prompt: 'synthesized bass stem hook',
            timestamp: 1625097500000,
            projectId: 'test-project',
            origin: 'uploaded' as const,
        }
    ];

    const mockFileNodes = [
        {
            id: 'file-node-1',
            type: 'file' as const,
            name: 'lyric_draft_v2.txt',
            updatedAt: 1625097700000,
            projectId: 'test-project',
            data: {
                url: 'https://example.com/lyric_draft_v2.txt',
                mimeType: 'text/plain',
            }
        }
    ];

    const defaultState = {
        generatedHistory: mockGeneratedHistory,
        uploadedImages: mockUploadedImages,
        uploadedAudio: mockUploadedAudio,
        fileNodes: mockFileNodes,
        setSelectedItem: mockSetSelectedItem,
        setViewMode: mockSetViewMode,
        setModule: mockSetModule,
        removeItemFromProject: mockRemoveItemFromProject,
        removeUploadedImageFromProject: mockRemoveUploadedImageFromProject,
        removeUploadedAudioFromProject: mockRemoveUploadedAudioFromProject,
        deleteNode: mockDeleteNode
    };

    beforeEach(() => {
        vi.clearAllMocks();
        (useStore as unknown as import('vitest').Mock).mockImplementation((selector: any) => {
            if (selector) return selector(defaultState);
            return defaultState;
        });
        (useStore as any).getState = () => defaultState;
    });

    it('renders placeholder empty state when there are no assets', () => {
        const emptyState = {
            ...defaultState,
            generatedHistory: [],
            uploadedImages: [],
            uploadedAudio: [],
            fileNodes: []
        };
        (useStore as unknown as import('vitest').Mock).mockImplementation((selector: any) => {
            if (selector) return selector(emptyState);
            return emptyState;
        });

        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);
        expect(screen.getByText('No assets yet')).toBeInTheDocument();
        expect(screen.getByText('Generate images, upload files, or record audio to see them here.')).toBeInTheDocument();
    });

    it('renders assets correctly in Grid view with filter counts', () => {
        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

        // Verify Title and total count badge
        expect(screen.getByText('Project Assets')).toBeInTheDocument();
        
        // Verify filter tab badges and counts
        expect(screen.getByText('All')).toBeInTheDocument();
        expect(screen.getByText('Images')).toBeInTheDocument();
        expect(screen.getByText('Videos')).toBeInTheDocument();
        expect(screen.getByText('Audio')).toBeInTheDocument();
        expect(screen.getByText('Files')).toBeInTheDocument();

        // 2 generated items + 1 uploaded img + 1 uploaded audio + 1 file node = 5 total assets
        // Let's verify grid items render (hover prompt texts are rendered)
        expect(screen.getByText('beautiful neon city sunset')).toBeInTheDocument();
        expect(screen.getByText('guitar performance vertical close-up')).toBeInTheDocument();
        expect(screen.getByText('uploaded album art cover mockup')).toBeInTheDocument();
        expect(screen.getByText('synthesized bass stem hook')).toBeInTheDocument();
        expect(screen.getByText('lyric_draft_v2.txt')).toBeInTheDocument();
    });

    it('toggles between Grid view and List view styles', () => {
        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

        // Grid mode is default, let's toggle to List mode
        const viewToggleBtn = screen.getByTitle('List view');
        fireEvent.click(viewToggleBtn);

        // Under List view, dates and types are printed as text
        expect(screen.getAllByText('image')[0]).toBeInTheDocument();
        expect(screen.getByText('video')).toBeInTheDocument();
        expect(screen.getByText('music')).toBeInTheDocument();
        expect(screen.getByText('text')).toBeInTheDocument();

        // Let's toggle back to Grid mode
        const gridToggleBtn = screen.getByTitle('Grid view');
        fireEvent.click(gridToggleBtn);
        expect(screen.queryByText('video')).not.toBeInTheDocument();
    });

    it('closes the right panel when close chevron is clicked', () => {
        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);
        
        const closeBtn = screen.getByLabelText('Close Panel');
        fireEvent.click(closeBtn);
        expect(mockToggleRightPanel).toHaveBeenCalled();
    });

    it('searches and filters assets by query input', async () => {
        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

        const searchInput = screen.getByPlaceholderText('Search assets...');
        fireEvent.change(searchInput, { target: { value: 'sunset' } });

        // 'sunset' should match 'beautiful neon city sunset'
        expect(screen.getByText('beautiful neon city sunset')).toBeInTheDocument();
        // others should be hidden
        await waitFor(() => expect(screen.queryByText('guitar performance vertical close-up')).not.toBeInTheDocument());
    });

    it('filters assets by category button clicks', async () => {
        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

        // Click Images filter
        const imagesFilterBtn = screen.getByText('Images');
        fireEvent.click(imagesFilterBtn);

        // Images prompt should be visible
        expect(screen.getByText('beautiful neon city sunset')).toBeInTheDocument();
        expect(screen.getByText('uploaded album art cover mockup')).toBeInTheDocument();
        // Videos and Audio should be hidden
        await waitFor(() => expect(screen.queryByText('guitar performance vertical close-up')).not.toBeInTheDocument());
        await waitFor(() => expect(screen.queryByText('synthesized bass stem hook')).not.toBeInTheDocument());

        // Click Videos filter
        const videosFilterBtn = screen.getByText('Videos');
        fireEvent.click(videosFilterBtn);
        expect(screen.getByText('guitar performance vertical close-up')).toBeInTheDocument();
        await waitFor(() => expect(screen.queryByText('beautiful neon city sunset')).not.toBeInTheDocument());
    });

    it('triggers selection callbacks on asset click', () => {
        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

        // Click the first asset (generated image)
        const imageAsset = screen.getByRole('button', { name: 'Edit in Studio: beautiful neon city sunset' });
        expect(imageAsset).toBeInTheDocument();
        fireEvent.click(imageAsset!);

        expect(mockSetSelectedItem).toHaveBeenCalledWith(mockGeneratedHistory[0]);
        expect(mockSetModule).toHaveBeenCalledWith('creative');
        expect(mockSetViewMode).toHaveBeenCalledWith('editor');
    });

    it('deletes different types of assets through correct store handlers', () => {
        render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

        // 1. Delete generated video
        const deleteGenVidBtn = screen.getAllByTitle('Remove from project')[0];
        fireEvent.click(deleteGenVidBtn);
        expect(mockRemoveItemFromProject).toHaveBeenCalledWith('gen-vid-1');

        // 2. Delete file node
        const deleteFileNodeBtn = screen.getAllByTitle('Remove from project')[1];
        fireEvent.click(deleteFileNodeBtn);
        expect(mockDeleteNode).toHaveBeenCalledWith('file-node-1');

        // 3. Delete generated image
        const deleteGenImgBtn = screen.getAllByTitle('Remove from project')[2];
        fireEvent.click(deleteGenImgBtn);
        expect(mockRemoveItemFromProject).toHaveBeenCalledWith('gen-img-1');

        // 4. Delete uploaded audio
        const deleteUpAudioBtn = screen.getAllByTitle('Remove from project')[3];
        fireEvent.click(deleteUpAudioBtn);
        expect(mockRemoveUploadedAudioFromProject).toHaveBeenCalledWith('up-aud-1');

        // 5. Delete uploaded image
        const deleteUpImageBtn = screen.getAllByTitle('Remove from project')[4];
        fireEvent.click(deleteUpImageBtn);
        expect(mockRemoveUploadedImageFromProject).toHaveBeenCalledWith('up-img-1');
    });

    describe('asset pick request (ISSUE-1707)', () => {
        beforeEach(() => useAssetPickRequest.setState({ request: null, requestVersion: 0, guard: null }));

        it('hands a clicked image to the open dialog instead of opening the Studio editor', async () => {
            const onPick = vi.fn().mockResolvedValue(undefined);
            useAssetPickRequest.getState().setRequest({ purpose: 'cover art', accept: 'image', onPick });
            render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

            expect(screen.getByTestId('asset-pick-banner')).toHaveTextContent('Choose an image for your cover art');
            fireEvent.click(screen.getByRole('button', { name: 'Use as cover art: beautiful neon city sunset' }));

            await waitFor(() => expect(onPick).toHaveBeenCalledWith(expect.objectContaining({ id: 'gen-img-1', type: 'image', url: 'https://example.com/gen-img-1.jpg' })));
            expect(mockSetModule).not.toHaveBeenCalled();
            expect(useAssetPickRequest.getState().request).toBeNull();
        });

        it('re-arms the request when the dialog could not use the image, so the artist can pick again', async () => {
            const onPick = vi.fn().mockRejectedValue(new Error('storage unavailable'));
            useAssetPickRequest.getState().setGuard('Create Release');
            useAssetPickRequest.getState().setRequest({ purpose: 'cover art', accept: 'image', onPick });
            render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

            fireEvent.click(screen.getByRole('button', { name: 'Use as cover art: beautiful neon city sunset' }));

            await waitFor(() => expect(useAssetPickRequest.getState().request).not.toBeNull());
            expect(mockSetModule).not.toHaveBeenCalled();
        });

        it('does not re-arm when the dialog moved on while the failed upload ran', async () => {
            let rejectPick!: (error: Error) => void;
            const onPick = vi.fn(() => new Promise<void>((_, reject) => { rejectPick = reject; }));
            useAssetPickRequest.getState().setGuard('Create Release');
            useAssetPickRequest.getState().setRequest({ purpose: 'cover art', accept: 'image', onPick });
            render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

            fireEvent.click(screen.getByRole('button', { name: 'Use as cover art: beautiful neon city sunset' }));
            await waitFor(() => expect(onPick).toHaveBeenCalled());
            // The wizard leaves the Assets step: it clears the request (a new version).
            useAssetPickRequest.getState().setRequest(null);
            rejectPick(new Error('storage unavailable'));

            await new Promise(resolve => setTimeout(resolve, 0));
            expect(useAssetPickRequest.getState().request).toBeNull();
        });

        it('does not hand over a video when an image was requested', () => {
            const onPick = vi.fn();
            useAssetPickRequest.getState().setRequest({ purpose: 'cover art', accept: 'image', onPick });
            render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

            fireEvent.click(screen.getByRole('button', { name: 'Use as cover art: guitar performance vertical close-up' }));
            expect(onPick).not.toHaveBeenCalled();
            expect(mockSetModule).not.toHaveBeenCalled();
        });

        it('refuses to leave an open dialog for the Studio editor', () => {
            useAssetPickRequest.getState().setGuard('Create Release');
            render(<AssetsPanel toggleRightPanel={mockToggleRightPanel} />);

            fireEvent.click(screen.getByRole('button', { name: 'Edit in Studio: beautiful neon city sunset' }));
            expect(mockSetModule).not.toHaveBeenCalled();
            expect(mockSetViewMode).not.toHaveBeenCalled();
        });
    });
});
