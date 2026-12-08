import { beforeEach, describe, expect, it, vi } from 'vitest';

const ragDocs = vi.fn();
const listFiles = vi.fn();
const listWikiDocs = vi.fn();

vi.mock('@/modules/knowledge/services/KnowledgeRetrievalService', () => ({ knowledgeRetrievalService: { getDocuments: (...a: unknown[]) => ragDocs(...a) } }));
vi.mock('@/services/rag/GeminiRetrievalService', () => ({ GeminiRetrieval: { listFiles: () => listFiles() } }));
vi.mock('@/services/rag/ragService', () => ({ processForKnowledgeBase: vi.fn() }));
vi.mock('@/services/agent/memory/WikiStorageAdapter', () => ({ WikiStorageAdapter: class { listWikiDocs = (uid: string) => listWikiDocs(uid); } }));
vi.mock('@/services/firebase', () => ({ auth: { currentUser: { uid: 'u1' } } }));
vi.mock('@/utils/logger', () => ({ logger: { error: vi.fn(), warn: vi.fn(), info: vi.fn(), debug: vi.fn() } }));

const { knowledgeBaseService } = await import('./KnowledgeBaseService');

const ragDoc = { id: 'r1', title: 'Rider', type: 'PDF', size: '1 KB', date: '', status: 'indexed', rawName: 'r1', mimeType: 'application/pdf' };
const legacyFile = { name: 'files/abc', displayName: 'Old', mimeType: 'application/pdf', sizeBytes: '10', createTime: '2026-01-01T00:00:00Z', state: 'ACTIVE' };
const wiki = { id: 'w1', title: 'Bio', content: 'hello', updatedAt: { toDate: () => new Date('2026-01-01') } };

describe('KnowledgeBaseService.loadDocuments (ISSUE-1800)', () => {
    beforeEach(() => vi.clearAllMocks());

    it('starts all three sources before any finishes', async () => {
        let release!: () => void;
        ragDocs.mockReturnValue(new Promise(r => { release = () => r([ragDoc]); }));
        listFiles.mockResolvedValue({ files: [] });
        listWikiDocs.mockResolvedValue([]);

        const pending = knowledgeBaseService.loadDocuments();
        await Promise.resolve();
        expect(listFiles).toHaveBeenCalled();
        expect(listWikiDocs).toHaveBeenCalledWith('u1');
        release();
        expect((await pending).documents).toHaveLength(1);
    });

    it('keeps what loaded and names the source that failed', async () => {
        ragDocs.mockResolvedValue([ragDoc]);
        listFiles.mockRejectedValue(new Error('503'));
        listWikiDocs.mockResolvedValue([wiki]);

        const result = await knowledgeBaseService.loadDocuments();

        expect(result.failedSources).toEqual(['legacy']);
        expect(result.documents.map(d => d.id)).toEqual(['r1', 'w1']);
    });

    it('marks legacy files for re-upload', async () => {
        ragDocs.mockResolvedValue([]);
        listFiles.mockResolvedValue({ files: [legacyFile] });
        listWikiDocs.mockResolvedValue([]);

        const { documents, failedSources } = await knowledgeBaseService.loadDocuments();

        expect(failedSources).toEqual([]);
        expect(documents[0]).toMatchObject({ id: 'files/abc', status: 'needs_reupload' });
    });
});
