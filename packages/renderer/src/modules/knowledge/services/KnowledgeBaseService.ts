import { GeminiRetrieval, GeminiFile } from '@/services/rag/GeminiRetrievalService';
import { processForKnowledgeBase } from '@/services/rag/ragService';
import { knowledgeRetrievalService, FrontendKnowledgeDoc } from '@/modules/knowledge/services/KnowledgeRetrievalService';
import { logger } from '@/utils/logger';
import { WikiStorageAdapter } from '@/services/agent/memory/WikiStorageAdapter';
import { auth } from '@/services/firebase';

export interface KnowledgeDoc {
    id: string; // The file URI or embedding ID
    title: string;
    type: string;
    size: string;
    date: string;
    status: 'indexed' | 'processing' | 'error' | 'needs_reupload';
    rawName: string; // The full files/URI
    mimeType: string;
    content?: string; // Optional: raw content if it's a Wiki
}

export type KnowledgeDocSource = 'documents' | 'legacy' | 'wiki';

export interface KnowledgeDocsResult {
    documents: KnowledgeDoc[];
    /** Sources whose list could not be read; their documents are missing from `documents`. */
    failedSources: KnowledgeDocSource[];
}

export interface ChatMessage {
    id: string;
    role: 'user' | 'model';
    content: string;
    timestamp: number;
    isError?: boolean;
}

class KnowledgeBaseService {
    private wikiStorage = new WikiStorageAdapter();

    async getDocuments(projectId?: string): Promise<KnowledgeDoc[]> {
        return (await this.loadDocuments(projectId)).documents;
    }

    /**
     * Loads the three document sources at once (they were awaited one after another, and the
     * legacy file list retries a 503 with backoff) and says which ones failed, so the page can
     * tell a failed load from an empty one (ISSUE-1800).
     */
    async loadDocuments(projectId?: string): Promise<KnowledgeDocsResult> {
        const uid = auth.currentUser?.uid;
        const [ragResult, legacyResult, wikiResult] = await Promise.allSettled([
            knowledgeRetrievalService.getDocuments(projectId),
            GeminiRetrieval.listFiles(),
            uid ? this.wikiStorage.listWikiDocs(uid) : Promise.resolve([]),
        ]);

        const documents: KnowledgeDoc[] = [];
        const failedSources: KnowledgeDocSource[] = [];

        if (ragResult.status === 'fulfilled') {
            documents.push(...ragResult.value);
        } else {
            logger.error("KnowledgeBaseService: Failed to load new RAG documents", ragResult.reason);
            failedSources.push('documents');
        }

        // Legacy RAG files are listed so they can be re-uploaded.
        if (legacyResult.status === 'fulfilled') {
            documents.push(...(legacyResult.value.files || []).map(f => ({ ...this.mapGeminiFileToDoc(f), status: 'needs_reupload' as const })));
        } else {
            logger.warn("KnowledgeBaseService: Failed to load legacy RAG files from proxy", legacyResult.reason);
            failedSources.push('legacy');
        }

        if (wikiResult.status === 'fulfilled') {
            documents.push(...wikiResult.value.map(w => ({
                id: w.id,
                title: w.title,
                type: 'WIKI',
                size: `${(w.content.length / 1024).toFixed(1)} KB`,
                date: w.updatedAt.toDate().toLocaleDateString('en-US'),
                status: 'indexed' as const,
                rawName: w.id,
                mimeType: 'text/markdown',
                content: w.content,
            })));
        } else {
            logger.error("KnowledgeBaseService: Failed to load wiki documents", wikiResult.reason);
            failedSources.push('wiki');
        }

        return { documents, failedSources };
    }

    async uploadFiles(files: FileList, projectId?: string, onProgress?: (fileName: string) => void): Promise<number> {
        return knowledgeRetrievalService.uploadFiles(files, projectId, onProgress);
    }

    async deleteDocument(rawName: string): Promise<void> {
        if (rawName.startsWith('files/')) {
            await GeminiRetrieval.deleteFile(rawName);
        } else {
            await knowledgeRetrievalService.deleteDocument(rawName);
        }
    }

    async chat(query: string, fileUri: string | null = null, projectId?: string): Promise<string> {
        return knowledgeRetrievalService.chat(query, fileUri, projectId);
    }

    async *chatStream(query: string, fileUri: string | null = null, projectId?: string): AsyncGenerator<string> {
        for await (const chunk of knowledgeRetrievalService.chatStream(query, fileUri, projectId)) {
            yield chunk;
        }
    }

    private mapGeminiFileToDoc(f: GeminiFile): KnowledgeDoc {
        return {
            id: f.name,
            title: f.displayName || f.name.split('/').pop() || 'Untitled',
            type: f.mimeType.includes('pdf') ? 'PDF' :
                f.mimeType.includes('markdown') ? 'MD' :
                    f.mimeType.includes('text') ? 'TXT' : 'FILE',
            size: f.sizeBytes ? `${(parseInt(f.sizeBytes) / 1024).toFixed(1)} KB` : 'Unknown',
            date: new Date(f.createTime).toLocaleDateString('en-US'),
            status: f.state === 'ACTIVE' ? 'indexed' : f.state === 'PROCESSING' ? 'processing' : 'error',
            rawName: f.name,
            mimeType: f.mimeType
        };
    }
}

export const knowledgeBaseService = new KnowledgeBaseService();
