import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { SubmitReleaseModal } from '@/modules/distribution/components/SubmitReleaseModal';

const { mockListCanonicalTracks, mockSubmitRelease, mockCanRunDeliveryPipeline, mockPersistCoverArt, mockSetDoc, mockAuditArtwork, mockUserProfile, mockGeneratedHistory } = vi.hoisted(() => ({
    mockListCanonicalTracks: vi.fn(),
    mockSubmitRelease: vi.fn(),
    mockCanRunDeliveryPipeline: vi.fn(),
    mockPersistCoverArt: vi.fn(),
    mockSetDoc: vi.fn(),
    mockAuditArtwork: vi.fn(),
    mockGeneratedHistory: [] as Array<Record<string, unknown>>,
    mockUserProfile: {
        id: 'user-1',
        displayName: 'Test Artist',
        brandKit: {
            releaseDetails: {},
            brandAssets: [{
                url: 'https://cdn.example.com/cover.png',
                description: 'Main Cover',
                generationProvenance: { provider: 'google', model: 'gemini-image-3' },
            }],
            referenceImages: [],
        },
    },
}));

vi.mock('@/core/context/ToastContext', () => ({
    useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

vi.mock('@/core/store', () => ({
    useStore: (selector: any) => selector({ userProfile: mockUserProfile, user: { uid: mockUserProfile.id }, generatedHistory: mockGeneratedHistory, currentOrganizationId: 'org-default' }),
}));

vi.mock('@/services/metadata/TrackLibraryService', () => ({
    trackLibrary: { list: mockListCanonicalTracks },
}));

vi.mock('@/services/distribution/DistributionService', () => ({
    distributionService: { submitRelease: mockSubmitRelease, canRunDeliveryPipeline: mockCanRunDeliveryPipeline },
}));

vi.mock('@/services/distribution/CanonicalCoverArtService', () => ({
    canonicalCoverArtService: { persistFromUrl: mockPersistCoverArt },
}));

vi.mock('@/services/firebase', () => ({ db: {}, functions: {} }));
vi.mock('firebase/firestore', () => ({
    doc: vi.fn((_db, collection, id) => ({ path: `${collection}/${id}` })),
    serverTimestamp: vi.fn(() => 'server-timestamp'),
    setDoc: mockSetDoc,
}));
vi.mock('firebase/functions', () => ({ httpsCallable: vi.fn(() => mockAuditArtwork) }));

const { mockCelebrate, mockShareSheet } = vi.hoisted(() => ({ mockCelebrate: vi.fn(), mockShareSheet: vi.fn() }));
vi.mock('@/components/share/CelebrationMoment', () => ({ CelebrationMoment: { call: mockCelebrate } }));
vi.mock('@/components/share/ShareSheet', () => ({ ShareSheet: { call: mockShareSheet } }));

const CANONICAL_TRACK = {
    id: 'SONIC-master-1',
    userId: 'user-1',
    trackTitle: 'Canonical Master',
    artistName: 'Test Artist',
    durationSeconds: 210,
    audioTechnical: { sampleRate: 48000, channels: 2 },
    masterFingerprint: 'SONIC-master-1',
    masterAsset: {
        audioProperties: {
            bitDepth: 24,
            channels: 2,
            codec: 'PCM',
            container: 'wav',
            sampleRate: 48000,
        },
        contentHash: 'a'.repeat(64),
        downloadUrl: 'https://firebasestorage.googleapis.com/v0/b/indii-test/o/masters%2Fuser-1%2Fmaster.wav?alt=media&token=test',
        masterFingerprint: 'SONIC-master-1',
        mimeType: 'audio/wav',
        originalFileName: 'master.wav',
        sizeBytes: 4096,
        storagePath: 'masters/user-1/master.wav',
        uploadedAt: '2026-01-01T00:00:00Z',
    },
};

/**
 * ISSUE-969: submission previously required only free-text metadata (no
 * audio-file/asset selector at all, artwork was an unverified URL string).
 * These prove the modal now requires selecting a real, already-hashed
 * analyzed track and a real staged brand asset before it can submit.
 */
describe('SubmitReleaseModal (ISSUE-969)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockListCanonicalTracks.mockResolvedValue([CANONICAL_TRACK]);
        mockSubmitRelease.mockResolvedValue({ status: 'success' });
        mockCanRunDeliveryPipeline.mockReturnValue(true);
        mockSetDoc.mockResolvedValue(undefined);
        mockAuditArtwork.mockResolvedValue({ data: { status: 'compliant' } });
        mockGeneratedHistory.length = 0;
        mockPersistCoverArt.mockResolvedValue({
            content_hash: 'b'.repeat(64),
            download_url: 'https://firebasestorage.googleapis.com/v0/b/indii-test/o/covers%2Fuser-1%2Fcover?alt=media',
            mime_type: 'image/png',
            original_file_name: 'cover.png',
            size_bytes: 4096,
            storage_path: `covers/user-1/${'b'.repeat(64)}/original.png`,
            generation_provenance: {
                source: 'generated',
                provider: 'google',
                model: 'gemini-image-3',
            },
        });
    });

    const fillBasicMetadata = () => {
        fireEvent.change(screen.getByTestId('release-title-input'), { target: { value: 'Album' } });
        fireEvent.change(screen.getByTestId('release-artist-input'), { target: { value: 'Artist' } });
        fireEvent.change(screen.getByTestId('release-track-title-input'), { target: { value: 'Track' } });
    };

    it('keeps Submit disabled when no master track or cover asset is selected (metadata-only cannot pass)', async () => {
        render(<SubmitReleaseModal open onClose={vi.fn()} />);
        await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());

        fillBasicMetadata();

        expect(screen.getByTestId('release-submit-button')).toBeDisabled();
    });

    it('enables Submit only once a canonical master and staged cover asset are both selected', async () => {
        render(<SubmitReleaseModal open onClose={vi.fn()} />);
        await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());

        fillBasicMetadata();
        fireEvent.change(screen.getByTestId('release-track-select'), { target: { value: 'SONIC-master-1' } });
        fireEvent.change(screen.getByTestId('release-artwork-select'), { target: { value: 'https://cdn.example.com/cover.png' } });

        expect(screen.getByTestId('release-submit-button')).toBeEnabled();
    });

    it('submits duration and filename from the selected canonical master', async () => {
        render(<SubmitReleaseModal open onClose={vi.fn()} />);
        await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());

        fillBasicMetadata();
        fireEvent.change(screen.getByTestId('release-track-select'), { target: { value: 'SONIC-master-1' } });
        fireEvent.change(screen.getByTestId('release-artwork-select'), { target: { value: 'https://cdn.example.com/cover.png' } });
        fireEvent.click(screen.getByTestId('release-submit-button'));

        await waitFor(() => expect(mockSubmitRelease).toHaveBeenCalled());
        const [releaseData] = mockSubmitRelease.mock.calls[0]!;
        expect(mockPersistCoverArt).toHaveBeenCalledWith('https://cdn.example.com/cover.png', {
            userId: 'user-1',
            originalFileName: 'Main Cover',
            generationProvenance: { provider: 'google', model: 'gemini-image-3' },
        });
        expect(releaseData.artwork_url).toContain('firebasestorage.googleapis.com');
        expect(releaseData.cover_asset).toMatchObject({
            storage_path: `covers/user-1/${'b'.repeat(64)}/original.png`,
            content_hash: 'b'.repeat(64),
        });
        expect(releaseData.tracks[0].filename).toBe('master.wav');
        expect(releaseData.tracks[0].duration).toBe(210);
        expect(releaseData.tracks[0].sample_rate).toBe(48000);
        expect(releaseData.tracks[0].channels).toBe(2);
        expect(releaseData.tracks[0].codec).toBe('PCM');
        expect(releaseData.tracks[0].bit_depth).toBe(24);
        expect(mockSetDoc).toHaveBeenCalledWith(
            expect.anything(),
            expect.objectContaining({
                userId: 'user-1',
                coverArtStoragePath: `covers/user-1/${'b'.repeat(64)}/original.png`,
                coverArtGenerationProvenance: {
                    source: 'generated',
                    provider: 'google',
                    model: 'gemini-image-3',
                },
            }),
        );
        expect(mockAuditArtwork).toHaveBeenCalledWith({ releaseId: releaseData.releaseId });
    });

    it('writes the release in the catalogue shape Distribution lists and the Publicist can pitch (ISSUE-1692)', async () => {
        render(<SubmitReleaseModal open onClose={vi.fn()} />);
        await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());

        fillBasicMetadata();
        fireEvent.change(screen.getByTestId('release-track-select'), { target: { value: 'SONIC-master-1' } });
        fireEvent.change(screen.getByTestId('release-artwork-select'), { target: { value: 'https://cdn.example.com/cover.png' } });
        fireEvent.click(screen.getByTestId('release-submit-button'));

        await waitFor(() => expect(mockSubmitRelease).toHaveBeenCalled());
        const [ref, record] = mockSetDoc.mock.calls[0]!;
        const [releaseData] = mockSubmitRelease.mock.calls[0]!;
        expect(ref).toEqual({ path: `proprietaryIngestionReleases/${releaseData.releaseId}` });
        expect(record).toMatchObject({
            userId: 'user-1',
            orgId: 'org-default',
            title: 'Album',
            status: 'cover_art_audit_pending',
            metadata: {
                releaseTitle: 'Album',
                trackTitle: 'Track',
                artistName: 'Artist',
                labelName: 'Indii Records',
                genre: 'Electronic',
                masterFingerprint: 'SONIC-master-1',
                durationSeconds: 210,
            },
            assets: {
                audioStoragePath: 'masters/user-1/master.wav',
                audioContentHash: 'a'.repeat(64),
                audioFormat: 'wav',
                audioSampleRate: 48000,
                audioBitDepth: 24,
                coverArtStoragePath: `covers/user-1/${'b'.repeat(64)}/original.png`,
            },
            distributors: [],
        });
        // Download URLs carry tokens and can change; only canonical references are stored.
        expect(JSON.stringify(record)).not.toContain('firebasestorage.googleapis.com');
        expect(JSON.stringify(record)).not.toContain('token=');
    });

    describe('on the web, where the delivery pipeline does not exist (ISSUE-1692)', () => {
        beforeEach(() => {
            mockCanRunDeliveryPipeline.mockReturnValue(false);
        });

        const saveOnWeb = async () => {
            render(<SubmitReleaseModal open onClose={vi.fn()} />);
            await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());
            fillBasicMetadata();
            fireEvent.change(screen.getByTestId('release-track-select'), { target: { value: 'SONIC-master-1' } });
            fireEvent.change(screen.getByTestId('release-artwork-select'), { target: { value: 'https://cdn.example.com/cover.png' } });
            fireEvent.click(screen.getByTestId('release-submit-button'));
        };

        it('says it saves rather than delivers before the user submits', async () => {
            render(<SubmitReleaseModal open onClose={vi.fn()} />);
            await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());

            expect(screen.getByTestId('release-submit-button')).toHaveTextContent('Save Release');
            expect(screen.getByText('On the web, this saves the release. Delivery runs in the desktop app.')).toBeInTheDocument();
        });

        it('saves the release after the artwork audit passes, marks it for desktop delivery, and never starts the pipeline', async () => {
            await saveOnWeb();

            await waitFor(() => expect(screen.getByTestId('release-saved-for-desktop')).toBeInTheDocument());
            expect(mockSubmitRelease).not.toHaveBeenCalled();
            expect(mockAuditArtwork).toHaveBeenCalledTimes(1);
            expect(mockSetDoc).toHaveBeenCalledTimes(2);
            const [createRef, created] = mockSetDoc.mock.calls[0]!;
            const [statusRef, statusUpdate, options] = mockSetDoc.mock.calls[1]!;
            expect(created).toMatchObject({ status: 'cover_art_audit_pending', metadata: { releaseTitle: 'Album' } });
            expect(statusRef).toEqual(createRef);
            expect(statusUpdate).toEqual({ status: 'ready_for_desktop_delivery', updatedAt: 'server-timestamp' });
            expect(options).toEqual({ merge: true });
            expect(screen.getByText(/No ISRC or UPC was assigned and nothing was sent/)).toBeInTheDocument();
            expect(screen.queryByText('Release delivered to distributor')).toBeNull();
            expect(mockCelebrate).not.toHaveBeenCalled();
        });

        it('does not mark a release ready when its artwork fails the audit', async () => {
            mockAuditArtwork.mockResolvedValueOnce({ data: { status: 'non_compliant' } });
            await saveOnWeb();

            await waitFor(() => expect(screen.getByTestId('cover-art-repair')).toBeInTheDocument());
            expect(mockSetDoc.mock.calls.map(call => call[1].status)).toEqual(['cover_art_audit_pending', 'cover_art_audit_failed']);
            expect(screen.queryByTestId('release-saved-for-desktop')).toBeNull();
        });
    });

    it('submits the immutable canonical master reference instead of analysis-cache metadata alone', async () => {
        render(<SubmitReleaseModal open onClose={vi.fn()} />);
        await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());

        fillBasicMetadata();
        fireEvent.change(screen.getByTestId('release-track-select'), { target: { value: 'SONIC-master-1' } });
        fireEvent.change(screen.getByTestId('release-artwork-select'), { target: { value: 'https://cdn.example.com/cover.png' } });
        fireEvent.click(screen.getByTestId('release-submit-button'));

        await waitFor(() => expect(mockSubmitRelease).toHaveBeenCalled());
        const [releaseData] = mockSubmitRelease.mock.calls[0]!;
        expect(releaseData.tracks[0].master_asset).toEqual({
            content_hash: CANONICAL_TRACK.masterAsset.contentHash,
            download_url: CANONICAL_TRACK.masterAsset.downloadUrl,
            master_fingerprint: CANONICAL_TRACK.masterAsset.masterFingerprint,
            mime_type: CANONICAL_TRACK.masterAsset.mimeType,
            original_file_name: CANONICAL_TRACK.masterAsset.originalFileName,
            size_bytes: CANONICAL_TRACK.masterAsset.sizeBytes,
            storage_path: CANONICAL_TRACK.masterAsset.storagePath,
        });
    });

    it('offers a measured generated cover with its recorded provider and model evidence', async () => {
        mockGeneratedHistory.push({
            id: 'generated-cover-1',
            type: 'image',
            origin: 'generated',
            url: 'https://cdn.example.com/generated-cover.png',
            generationProvenance: { provider: 'google', model: 'gemini-image-3' },
            distributorCompliance: { valid: true },
        });
        render(<SubmitReleaseModal open onClose={vi.fn()} />);

        expect(await screen.findByRole('option', { name: 'Generated cover — gemini-image-3' })).toHaveValue('https://cdn.example.com/generated-cover.png');
    });

    it('keeps the draft and offers a replacement action when server cover conformance fails', async () => {
        mockAuditArtwork.mockResolvedValueOnce({ data: { status: 'non_compliant' } });
        render(<SubmitReleaseModal open onClose={vi.fn()} />);
        await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());

        fillBasicMetadata();
        fireEvent.change(screen.getByTestId('release-track-select'), { target: { value: 'SONIC-master-1' } });
        fireEvent.change(screen.getByTestId('release-artwork-select'), { target: { value: 'https://cdn.example.com/cover.png' } });
        fireEvent.click(screen.getByTestId('release-submit-button'));

        await waitFor(() => expect(screen.getByTestId('cover-art-repair')).toBeInTheDocument());
        expect(screen.getByTestId('release-title-input')).toHaveValue('Album');
        expect(screen.getByTestId('release-artwork-select')).toHaveValue('https://cdn.example.com/cover.png');
        expect(mockSubmitRelease).not.toHaveBeenCalled();

        fireEvent.click(screen.getByTestId('choose-replacement-cover'));
        expect(screen.getByTestId('release-artwork-select')).toHaveValue('');
    });

    it('shows the commercial authority notice when organization ISRC prefix is not verified', async () => {
        await act(async () => {
            render(<SubmitReleaseModal open onClose={vi.fn()} />);
        });
        expect(screen.getByTestId('isrc-prerequisite-notice')).toBeInTheDocument();
        expect(screen.getByText(/Commercial Authority Notice/i)).toBeInTheDocument();
    });

    describe('milestone celebration', () => {
        const submitValidRelease = async () => {
            render(<SubmitReleaseModal open onClose={vi.fn()} />);
            await waitFor(() => expect(mockListCanonicalTracks).toHaveBeenCalled());
            fillBasicMetadata();
            fireEvent.change(screen.getByTestId('release-track-select'), { target: { value: 'SONIC-master-1' } });
            fireEvent.change(screen.getByTestId('release-artwork-select'), { target: { value: 'https://cdn.example.com/cover.png' } });
            fireEvent.click(screen.getByTestId('release-submit-button'));
            await waitFor(() => expect(screen.getByTestId('release-done-button')).toBeInTheDocument());
        };

        beforeEach(() => {
            window.localStorage.clear();
        });

        it('celebrates the first fully delivered release once, then offers a share card on later deliveries', async () => {
            await submitValidRelease();
            expect(mockCelebrate).toHaveBeenCalledTimes(1);
            expect(mockCelebrate.mock.calls[0][0]).toMatchObject({
                headline: 'First release delivered',
                template: { kind: 'release', trackTitle: 'Album', artistName: 'Artist' },
            });

            fireEvent.click(screen.getByTestId('release-share-card-button'));
            expect(mockShareSheet).toHaveBeenCalledWith(expect.objectContaining({ template: expect.objectContaining({ kind: 'release', trackTitle: 'Album' }) }));
        });

        it('does not celebrate a second delivery for the same user', async () => {
            window.localStorage.setItem('indii:milestone:first-release-delivered:user-1', '2026-01-01');
            await submitValidRelease();
            expect(mockCelebrate).not.toHaveBeenCalled();
            expect(screen.getByTestId('release-share-card-button')).toBeInTheDocument();
        });

        it('does not celebrate or offer a card when delivery is manual-only', async () => {
            mockSubmitRelease.mockResolvedValueOnce({ status: 'success', sftp_skipped: true });
            await submitValidRelease();
            expect(mockCelebrate).not.toHaveBeenCalled();
            expect(screen.queryByTestId('release-share-card-button')).toBeNull();
        });
    });
});
