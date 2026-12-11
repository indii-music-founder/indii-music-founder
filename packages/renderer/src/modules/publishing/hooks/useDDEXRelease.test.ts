import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useDDEXRelease } from '@/modules/publishing/hooks/useDDEXRelease';

const { mockAddDoc, mockUpdateDoc, mockRunAgent, mockUploadFile, mockPersistMaster, mockPersistCover, mockPersistFromUrl, mockAuditArtwork, mockSend, docIds, mockStoreState } = vi.hoisted(() => ({
    mockAddDoc: vi.fn(),
    mockUpdateDoc: vi.fn(),
    mockRunAgent: vi.fn(),
    mockUploadFile: vi.fn(),
    mockPersistMaster: vi.fn(),
    mockPersistCover: vi.fn(),
    mockPersistFromUrl: vi.fn(),
    mockAuditArtwork: vi.fn(),
    mockSend: vi.fn(),
    docIds: { counter: 0 },
    mockStoreState: {
        currentOrganizationId: 'org-1',
        organizations: [{ id: 'org-1', name: 'Test Org' }] as Array<{ id: string; name: string }>,
        userProfile: { id: 'user-1', brandKit: { socials: {} } },
    },
}));

vi.mock('firebase/firestore', () => ({
    collection: vi.fn((_db, name) => ({ path: name })),
    addDoc: mockAddDoc,
    updateDoc: mockUpdateDoc,
    doc: vi.fn((_db, _collection, id) => ({ id })),
    serverTimestamp: vi.fn(() => 'server-timestamp'),
}));

vi.mock('@/services/firebase', () => ({
    db: {},
    storage: {},
    functions: {},
}));

vi.mock('firebase/functions', () => ({
    httpsCallable: vi.fn((_functions, name) => {
        if (name !== 'auditReleaseArtworkForDelivery') throw new Error(`Unexpected callable ${name}`);
        return mockAuditArtwork;
    }),
}));

vi.mock('@/services/StorageService', () => ({
    StorageService: { uploadFileWithProgress: mockUploadFile },
}));

vi.mock('@/services/audio/MasterAudioService', () => ({
    masterAudioService: { persist: mockPersistMaster },
}));

vi.mock('@/services/distribution/CanonicalCoverArtService', () => ({
    canonicalCoverArtService: { persistFile: mockPersistCover, persistFromUrl: mockPersistFromUrl },
}));

vi.mock('@/services/agent/AgentService', () => ({
    agentService: { runAgent: mockRunAgent },
}));

vi.mock('@/modules/publishing/services/sendReleaseToDistributors', () => ({
    sendReleaseToDistributors: mockSend,
}));

vi.mock('@/core/store', () => ({
    useStore: (selector: any) => selector(mockStoreState),
}));

function useOrganizationWorkspace() {
    mockStoreState.currentOrganizationId = 'org-1';
    mockStoreState.organizations = [{ id: 'org-1', name: 'Test Org' }];
}

/** A solo artist: no organization documents, the store keeps its placeholder id. */
function usePersonalWorkspace() {
    mockStoreState.currentOrganizationId = 'org-default';
    mockStoreState.organizations = [];
}

// ISSUE-963: submitRelease() now requires a real WAV/FLAC master to be
// staged before it will proceed — seed one so these ISSUE-964 packaging
// tests can focus on the packaging-status behavior they're testing.
const VALID_AUDIO_FILE = {
    url: 'https://example.com/master.wav',
    mimeType: 'audio/wav',
    sizeBytes: 1_000_000,
    format: 'wav' as const,
    sampleRate: 44100,
    bitDepth: 24,
};

const VALID_COVER_ART = {
    url: 'https://example.com/cover.png',
    mimeType: 'image/png',
    sizeBytes: 2_000_000,
    width: 3000,
    height: 3000,
};

/**
 * ISSUE-964: submission previously marked the release metadata_complete
 * BEFORE packaging ran, then swallowed any packaging error entirely — a
 * release with no real package still ended up looking submitted/complete.
 */
describe('useDDEXRelease.submitRelease (ISSUE-964)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useOrganizationWorkspace();
        docIds.counter = 0;
        mockAddDoc.mockImplementation(async () => ({ id: `release-${++docIds.counter}` }));
        mockUpdateDoc.mockResolvedValue(undefined);
        mockAuditArtwork.mockResolvedValue({ data: { status: 'compliant' } });
        mockSend.mockResolvedValue([]);
    });

    it('sends the packaged release to each chosen distributor and saves what happened (ISSUE-1772)', async () => {
        mockRunAgent.mockResolvedValue({ text: 'Packaged successfully' });
        const outcomes = [{ distributorId: 'distrokid', name: 'DistroKid', status: 'manual', message: 'Nothing was sent to DistroKid. Upload it in your DistroKid account.' }];
        mockSend.mockResolvedValue(outcomes);
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        await act(async () => { await result.current.submitRelease(); });

        expect(mockSend).toHaveBeenCalledWith('release-1', ['distrokid'], expect.anything(), expect.objectContaining({ audioFile: VALID_AUDIO_FILE }), expect.any(Function));
        // Sending happens only after packaging is confirmed.
        expect(mockRunAgent.mock.invocationCallOrder[0]).toBeLessThan(mockSend.mock.invocationCallOrder[0]!);
        expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            distributors: [{ distributorId: 'distrokid', status: 'manual', message: outcomes[0]!.message }],
        }));
        expect(result.current.sendOutcomes).toEqual(outcomes);
        expect(result.current.currentStep).toBe('complete');
    });

    it('still shows the outcomes when saving them on the release fails', async () => {
        mockRunAgent.mockResolvedValue({ text: 'Packaged successfully' });
        const outcomes = [{ distributorId: 'distrokid', name: 'DistroKid', status: 'sent', message: 'Uploaded.' }];
        mockSend.mockResolvedValue(outcomes);
        mockUpdateDoc.mockImplementation(async (_ref: unknown, data: Record<string, unknown>) => {
            if ('distributors' in data) throw new Error('offline');
        });
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        await act(async () => { await result.current.submitRelease(); });

        expect(result.current.sendOutcomes).toEqual(outcomes);
        expect(result.current.currentStep).toBe('complete');
    });

    it('only marks metadata_complete after packaging actually succeeds', async () => {
        mockRunAgent.mockResolvedValue({ text: 'Packaged successfully' });
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        let returnedId = '';
        await act(async () => {
            returnedId = await result.current.submitRelease();
        });

        expect(returnedId).toBe('release-1');
        expect(mockRunAgent).toHaveBeenCalled();
        expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'metadata_complete' }));
        expect(result.current.currentStep).toBe('complete');
        expect(result.current.submitError).toBeNull();
    });

    it('carries canonical master identity and ISRC into the durable DDEX packaging record', async () => {
        mockRunAgent.mockResolvedValue({ text: 'Packaged successfully' });
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => {
            result.current.updateMetadata({ isrc: 'USABC2600001' });
            result.current.updateAssets({
                audioFile: {
                    ...VALID_AUDIO_FILE,
                    storagePath: 'masters/user-1/content-hash/original.wav',
                    contentHash: 'content-hash',
                    masterFingerprint: 'SONIC-master',
                },
                coverArt: {
                    ...VALID_COVER_ART,
                    storagePath: 'covers/user-1/cover-hash/original.png',
                    contentHash: 'cover-hash',
                    generationProvenance: { source: 'uploaded' },
                },
            });
        });

        await act(async () => {
            await result.current.submitRelease();
        });

        expect(mockAddDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            assets: expect.objectContaining({
                audioStoragePath: 'masters/user-1/content-hash/original.wav',
                audioContentHash: 'content-hash',
                masterFingerprint: 'SONIC-master',
                isrc: 'USABC2600001',
                coverArtStoragePath: 'covers/user-1/cover-hash/original.png',
                coverArtContentHash: 'cover-hash',
                coverArtGenerationProvenance: { source: 'uploaded' },
            }),
        }));
        expect(mockRunAgent).toHaveBeenCalledWith(
            'publishing',
            expect.stringContaining('Canonical audio storage path: masters/user-1/content-hash/original.wav')
        );
    });


    it('stores a hyphenated ISRC in compact form in the DDEX packaging record (ISSUE-1815)', async () => {
        mockRunAgent.mockResolvedValue({ text: 'Packaged successfully' });
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => {
            result.current.updateMetadata({ isrc: 'US-ABC-26-00001' });
            result.current.updateAssets({
                audioFile: {
                    ...VALID_AUDIO_FILE,
                    storagePath: 'masters/user-1/content-hash/original.wav',
                    contentHash: 'content-hash',
                    masterFingerprint: 'SONIC-master',
                },
                coverArt: {
                    ...VALID_COVER_ART,
                    storagePath: 'covers/user-1/cover-hash/original.png',
                    contentHash: 'cover-hash',
                    generationProvenance: { source: 'uploaded' },
                },
            });
        });

        await act(async () => {
            await result.current.submitRelease();
        });

        expect(mockAddDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            assets: expect.objectContaining({
                audioStoragePath: 'masters/user-1/content-hash/original.wav',
                audioContentHash: 'content-hash',
                masterFingerprint: 'SONIC-master',
                isrc: 'USABC2600001',
                coverArtStoragePath: 'covers/user-1/cover-hash/original.png',
                coverArtContentHash: 'cover-hash',
                coverArtGenerationProvenance: { source: 'uploaded' },
            }),
        }));
        expect(mockRunAgent).toHaveBeenCalledWith(
            'publishing',
            expect.stringContaining('Canonical audio storage path: masters/user-1/content-hash/original.wav')
        );
    });
    it('marks packaging_failed with the real error instead of silently advancing to complete', async () => {
        mockRunAgent.mockRejectedValue(new Error('Publishing agent unavailable'));
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        await act(async () => {
            await expect(result.current.submitRelease()).rejects.toThrow(/Packaging failed/);
        });

        expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            status: 'packaging_failed',
            packagingError: 'Publishing agent unavailable',
        }));
        expect(mockSend).not.toHaveBeenCalled();
        // Never reaches the metadata_complete write.
        expect(mockUpdateDoc).not.toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ status: 'metadata_complete' }));
        expect(result.current.currentStep).toBe('review');
        expect(result.current.submitError).toContain('Packaging failed');
        expect(result.current.releaseId).toBe('release-1');
    });

    it('refuses packaging and records repair state when the backend artwork audit is not compliant', async () => {
        mockAuditArtwork.mockResolvedValue({ data: { status: 'non_compliant' } });
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        await act(async () => {
            await expect(result.current.submitRelease()).rejects.toThrow(/cover art was not verified/i);
        });

        expect(mockRunAgent).not.toHaveBeenCalled();
        expect(mockUpdateDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            status: 'cover_art_audit_failed',
        }));
    });

    it('retries against the same draft instead of creating a duplicate release', async () => {
        mockRunAgent
            .mockRejectedValueOnce(new Error('Transient failure'))
            .mockResolvedValueOnce({ text: 'Packaged successfully' });

        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        await act(async () => {
            await expect(result.current.submitRelease()).rejects.toThrow();
        });
        expect(mockAddDoc).toHaveBeenCalledTimes(1);
        expect(result.current.releaseId).toBe('release-1');

        let retryId = '';
        await act(async () => {
            retryId = await result.current.submitRelease();
        });

        // Still only one addDoc call across both attempts — no duplicate draft.
        expect(mockAddDoc).toHaveBeenCalledTimes(1);
        expect(retryId).toBe('release-1');
        expect(result.current.currentStep).toBe('complete');
    });

    it('rejects an undersized cover before creating a packaging draft', async () => {
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => {
            result.current.updateAssets({
                audioFile: VALID_AUDIO_FILE,
                coverArt: { ...VALID_COVER_ART, width: 512, height: 512 },
            });
        });

        await act(async () => {
            await expect(result.current.submitRelease()).rejects.toThrow(/Cover art: Image too small/);
        });
        expect(mockAddDoc).not.toHaveBeenCalled();
        expect(mockRunAgent).not.toHaveBeenCalled();
    });

    it('runs the release pre-flight and refuses a malformed ISRC before creating a draft (ISSUE-1815)', async () => {
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({
            aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false },
            isrc: 'US-123',
        }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        expect(result.current.preflight.errors.map(item => item.id)).toContain('track-0-isrc-invalid');
        act(() => result.current.setCurrentStep('review'));
        expect(result.current.validationErrors.some(error => error.startsWith('Pre-flight: Invalid ISRC "US123"'))).toBe(true);

        await act(async () => {
            await expect(result.current.submitRelease()).rejects.toThrow(/Release pre-flight failed: Invalid ISRC "US123"/);
        });
        expect(mockAddDoc).not.toHaveBeenCalled();
        expect(mockRunAgent).not.toHaveBeenCalled();
    });
});

/**
 * ISSUE-963: decode/dimension-extraction failures previously fell back to
 * fabricated defaults (44.1kHz/24-bit audio, 3000x3000 cover) and lossy
 * MP3/AAC uploads were silently accepted (even relabeled as 'wav' at
 * submission). These prove failures now block the upload with a real
 * error instead of substituting fake measured values.
 */
describe('useDDEXRelease.uploadAsset (ISSUE-963)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useOrganizationWorkspace();
        mockUploadFile.mockResolvedValue('https://storage.example.com/uploaded-file');
        mockPersistMaster.mockResolvedValue({
            contentHash: 'content-hash',
            downloadUrl: 'https://storage.example.com/canonical-master.wav',
            masterFingerprint: 'SHA256-measured-hash',
            mimeType: 'audio/wav',
            originalFileName: 'master.wav',
            sizeBytes: 44,
            storagePath: 'masters/user-1/content-hash/original.wav',
            uploadedAt: '2026-07-17T00:00:00.000Z',
        });
        mockPersistCover.mockResolvedValue({
            content_hash: 'cover-hash',
            download_url: 'https://storage.example.com/canonical-cover.png',
            mime_type: 'image/png',
            original_file_name: 'cover.png',
            size_bytes: 44,
            storage_path: 'covers/user-1/cover-hash/original.png',
        });
    });

    it('persists a valid release master once at its canonical content-addressed path', async () => {
        const bytes = new Uint8Array(44);
        const view = new DataView(bytes.buffer);
        bytes.set(new TextEncoder().encode('RIFF'), 0);
        view.setUint32(4, 36, true);
        bytes.set(new TextEncoder().encode('WAVEfmt '), 8);
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 2, true);
        view.setUint32(24, 48_000, true);
        view.setUint32(28, 288_000, true);
        view.setUint16(32, 6, true);
        view.setUint16(34, 24, true);
        bytes.set(new TextEncoder().encode('data'), 36);
        const master = new File([bytes], 'master.wav', { type: 'audio/wav' });
        Object.defineProperty(master, 'arrayBuffer', {
            value: async () => bytes.buffer,
        });
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));

        let returnedUrl = '';
        await act(async () => {
            returnedUrl = await result.current.uploadAsset('audio', master);
        });

        expect(mockPersistMaster).toHaveBeenCalledWith(master, {
            userId: 'user-1',
            masterFingerprint: expect.stringMatching(/^SHA256-[a-f0-9]{64}$/),
        });
        expect(mockUploadFile).not.toHaveBeenCalled();
        expect(returnedUrl).toBe('https://storage.example.com/canonical-master.wav');
        expect(result.current.assets.audioFile).toEqual(expect.objectContaining({
            storagePath: 'masters/user-1/content-hash/original.wav',
            contentHash: 'content-hash',
            masterFingerprint: 'SHA256-measured-hash',
        }));
    });

    it('rejects a lossy audio file before uploading any bytes', async () => {
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        const mp3File = new File(['fake-mp3-bytes'], 'master.mp3', { type: 'audio/mpeg' });

        await act(async () => {
            await expect(result.current.uploadAsset('audio', mp3File)).rejects.toThrow(/Only WAV or FLAC/);
        });

        expect(mockUploadFile).not.toHaveBeenCalled();
        expect(result.current.submitError).toMatch(/Only WAV or FLAC/);
    });

    it('rejects an audio file that fails to decode instead of fabricating sample rate/bit depth', async () => {
        class FailingAudioContext {
            decodeAudioData() {
                return Promise.reject(new Error('Unsupported audio format'));
            }
            close() {
                return Promise.resolve();
            }
        }
        vi.stubGlobal('AudioContext', FailingAudioContext);

        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        const corruptWav = new File(['not-really-audio'], 'corrupt.wav', { type: 'audio/wav' });

        await act(async () => {
            await expect(result.current.uploadAsset('audio', corruptWav)).rejects.toThrow(/Could not decode/);
        });

        expect(result.current.assets.audioFile).toBeUndefined();
        vi.unstubAllGlobals();
    });

    it('rejects a cover image that fails to decode instead of fabricating 3000x3000', async () => {
        class FailingImage {
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            set src(_value: string) {
                queueMicrotask(() => this.onerror?.());
            }
        }
        vi.stubGlobal('Image', FailingImage);

        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        const corruptImage = new File(['not-really-an-image'], 'cover.png', { type: 'image/png' });

        await act(async () => {
            await expect(result.current.uploadAsset('cover', corruptImage)).rejects.toThrow(/Could not read image dimensions/);
        });

        expect(result.current.assets.coverArt).toBeUndefined();
        vi.unstubAllGlobals();
    });

    it('persists release cover art once at a canonical path instead of timestamped packaging storage', async () => {
        class ValidImage {
            naturalWidth = 3000;
            naturalHeight = 3000;
            onload: (() => void) | null = null;
            set src(_value: string) { queueMicrotask(() => this.onload?.()); }
        }
        vi.stubGlobal('Image', ValidImage);
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        const cover = new File(['png'], 'cover.png', { type: 'image/png' });

        await act(async () => { await result.current.uploadAsset('cover', cover); });

        expect(mockPersistCover).toHaveBeenCalledWith(cover, { userId: 'user-1', originalFileName: 'cover.png' });
        expect(mockUploadFile).not.toHaveBeenCalled();
        expect(result.current.assets.coverArt).toEqual(expect.objectContaining({
            storagePath: 'covers/user-1/cover-hash/original.png',
            contentHash: 'cover-hash',
            generationProvenance: { source: 'uploaded' },
        }));
        vi.unstubAllGlobals();
    });
});


describe('useDDEXRelease.uploadCoverByUrl (created-asset cover art, no file round-trip)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        useOrganizationWorkspace();
        docIds.counter = 0;
        mockPersistFromUrl.mockImplementation(async () => ({
            content_hash: 'a'.repeat(64),
            download_url: 'https://example.com/cover-created.png',
            mime_type: 'image/png',
            original_file_name: 'cover.png',
            size_bytes: 2_000_000,
            storage_path: 'covers/user-1/hash/original.png',
            generation_provenance: { source: 'not_recorded' },
        }));
        // Stub Image dimension extraction (jsdom has no real image decoder).
        globalThis.Image = class {
            naturalWidth = 3000;
            naturalHeight = 3000;
            crossOrigin = '';
            onload: (() => void) | null = null;
            onerror: (() => void) | null = null;
            set src(_v: string) { queueMicrotask(() => this.onload?.()); }
            get src() { return ''; }
        } as unknown as typeof Image;
    });

    it('content-addresses a dropped image URL as cover art and sets width/height', async () => {
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        let url: string | undefined;
        await act(async () => {
            url = await result.current.uploadCoverByUrl('https://example.com/created-cover.png');
        });

        expect(url).toBe('https://example.com/cover-created.png');
        expect(mockPersistFromUrl).toHaveBeenCalledWith('https://example.com/created-cover.png', expect.objectContaining({ userId: 'user-1' }));
        expect(result.current.assets.coverArt).toMatchObject({
            url: 'https://example.com/cover-created.png',
            width: 3000,
            height: 3000,
            sizeBytes: 2_000_000,
            contentHash: 'a'.repeat(64),
        });
    });
});

describe('useDDEXRelease in the personal workspace (ISSUE-1696)', () => {
    const validWav = () => {
        const bytes = new Uint8Array(44);
        const view = new DataView(bytes.buffer);
        bytes.set(new TextEncoder().encode('RIFF'), 0);
        view.setUint32(4, 36, true);
        bytes.set(new TextEncoder().encode('WAVEfmt '), 8);
        view.setUint32(16, 16, true);
        view.setUint16(20, 1, true);
        view.setUint16(22, 2, true);
        view.setUint32(24, 48_000, true);
        view.setUint32(28, 288_000, true);
        view.setUint16(32, 6, true);
        view.setUint16(34, 24, true);
        bytes.set(new TextEncoder().encode('data'), 36);
        const master = new File([bytes], 'master.wav', { type: 'audio/wav' });
        Object.defineProperty(master, 'arrayBuffer', { value: async () => bytes.buffer });
        return master;
    };

    beforeEach(() => {
        vi.clearAllMocks();
        usePersonalWorkspace();
        docIds.counter = 0;
        mockAddDoc.mockImplementation(async () => ({ id: `release-${++docIds.counter}` }));
        mockUpdateDoc.mockResolvedValue(undefined);
        mockAuditArtwork.mockResolvedValue({ data: { status: 'compliant' } });
        mockRunAgent.mockResolvedValue({ text: 'Packaged successfully' });
        mockPersistMaster.mockResolvedValue({
            contentHash: 'content-hash',
            downloadUrl: 'https://storage.example.com/canonical-master.wav',
            masterFingerprint: 'SHA256-measured-hash',
            mimeType: 'audio/wav',
            originalFileName: 'master.wav',
            sizeBytes: 44,
            storagePath: 'masters/user-1/content-hash/original.wav',
            uploadedAt: '2026-11-22T00:00:00.000Z',
        });
    });

    it('uploads the master for a solo artist with no organization', async () => {
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));

        await act(async () => { await result.current.uploadAsset('audio', validWav()); });

        expect(mockPersistMaster).toHaveBeenCalledWith(expect.any(File), expect.objectContaining({ userId: 'user-1' }));
        expect(result.current.assets.audioFile).toEqual(expect.objectContaining({ storagePath: 'masters/user-1/content-hash/original.wav' }));
        expect(result.current.submitError).toBeNull();
    });

    it('saves a personal release with orgId "personal", which the rules accept and Distribution lists by owner', async () => {
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        await act(async () => { await result.current.submitRelease(); });

        expect(mockAddDoc).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ orgId: 'personal', userId: 'user-1' }));
        expect(mockAddDoc.mock.calls[0]![1]).not.toMatchObject({ orgId: 'org-default' });
    });

    it('refuses to submit into an organization that is not loaded, and says so', async () => {
        mockStoreState.currentOrganizationId = 'org-not-loaded';
        mockStoreState.organizations = [{ id: 'org-1', name: 'Test Org' }];
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));
        act(() => { result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }); });

        await act(async () => {
            await expect(result.current.submitRelease()).rejects.toThrow(/organization is not loaded/);
        });

        expect(mockAddDoc).not.toHaveBeenCalled();
        expect(result.current.submitError).toMatch(/organization is not loaded/);
    });

    it('shows a storage failure in the wizard instead of only logging it', async () => {
        mockPersistMaster.mockRejectedValueOnce(new Error('storage/unauthorized'));
        const { result } = renderHook(() => useDDEXRelease());
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: false, isPartiallyAIGenerated: false } }));

        await act(async () => {
            await expect(result.current.uploadAsset('audio', validWav())).rejects.toThrow('storage/unauthorized');
        });

        expect(result.current.submitError).toBe('Audio upload failed: storage/unauthorized');
    });
});


describe('release declaration gate', () => {
    it('keeps an unanswered disclosure invalid and refuses direct submission before any write', async () => {
        vi.clearAllMocks(); useOrganizationWorkspace();
        const { result } = renderHook(() => useDDEXRelease());
        expect(result.current.metadata.aiGeneratedContent).toBeUndefined();
        expect(result.current.isStepValid('ai_disclosure')).toBe(false);
        act(() => result.current.updateAssets({ audioFile: VALID_AUDIO_FILE, coverArt: VALID_COVER_ART }));
        await expect(result.current.submitRelease()).rejects.toThrow('Choose how this recording was made');
        expect(mockAddDoc).not.toHaveBeenCalled(); expect(mockRunAgent).not.toHaveBeenCalled();
        act(() => result.current.updateMetadata({ aiGeneratedContent: { isFullyAIGenerated: true, isPartiallyAIGenerated: false } }));
        expect(result.current.isStepValid('ai_disclosure')).toBe(false);
        await expect(result.current.submitRelease()).rejects.toThrow('does not distribute');
    });
});
