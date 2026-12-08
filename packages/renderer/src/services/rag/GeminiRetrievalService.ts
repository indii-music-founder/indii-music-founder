import { env } from '@/config/env.ts';
import { MembershipService } from '@/services/MembershipService';
import { QuotaExceededError } from '@/shared/types/errors';



// Switch to File API resource types
import { INTELLIGENCE_MODELS } from '@/core/config/intelligence-models.ts';
import { delay, fetchWithRetry } from '@/utils/async';
import { logger } from '@/utils/logger';

/** Code ragProxy sends while it is switched off for the Vertex RAG migration. */
export const RAG_PROXY_DISABLED_CODE = 'VERTEX_RAG_MIGRATION_REQUIRED';

/** A non-2xx answer from ragProxy. */
export class RagHttpError extends Error {
    constructor(endpoint: string, readonly status: number, detail: string) {
        super(`Gemini API Error (${endpoint}): ${status} ${detail}`);
        this.name = 'RagHttpError';
    }
}

/** ragProxy is switched off; the call cannot succeed until the migration ships. */
export class RagProxyDisabledError extends RagHttpError {
    constructor(endpoint: string) {
        super(endpoint, 503, RAG_PROXY_DISABLED_CODE);
        this.name = 'RagProxyDisabledError';
    }
}

export interface GeminiFile {
    name: string; // "files/..."
    displayName: string;
    mimeType: string;
    sizeBytes: string;
    createTime: string;
    updateTime: string;
    expirationTime: string;
    sha256Hash: string;
    uri: string;
    state: "STATE_UNSPECIFIED" | "PROCESSING" | "ACTIVE" | "FAILED";
}

/**
 * @deprecated Use KnowledgeRetrievalService instead. The Gemini Files API proxy is deprecated
 * in favor of the new Firestore Vector Search backend.
 */
export class GeminiRetrievalService {
    private apiKey: string;
    private baseUrl: string;

    constructor(apiKey?: string) {
        this.apiKey = apiKey || '';
        // Default to production if not set, or update local default to correct project
        // Note: For "The Gauntlet" E2E tests which run against local frontend but expect live backend
        const projectId = env.firebaseProjectId || env.projectId || '';
        const functionsRegion = env.functionsRegion || 'us-central1';
        const functionsUrl = env.VITE_FUNCTIONS_URL || `https://${functionsRegion}-${projectId}.cloudfunctions.net`;

        // ISSUE-039 Fix: Detect stale localhost URL and fallback to Cloud Functions
        let configuredUrl = env.VITE_RAG_PROXY_URL;
        if (configuredUrl && configuredUrl.includes('localhost')) {
            logger.warn('[GeminiRetrieval] Detected stale localhost URL, falling back to Cloud Functions. ' +
                'Remove or empty VITE_RAG_PROXY_URL in .env for production use.');
            configuredUrl = undefined;
        }

        this.baseUrl = configuredUrl || `${functionsUrl}/ragProxy/v1beta`;
        const parsedBaseUrl = new URL(this.baseUrl);
        if (parsedBaseUrl.hostname.endsWith('googleapis.com')) {
            throw new Error('Direct Google API RAG endpoints are disabled in the browser. Configure the secured ragProxy backend.');
        }
    }

    private async fetch(endpoint: string, options: RequestInit = {}) {
        const url = `${this.baseUrl}/${endpoint}`;
        
        const maxRetries = 3;
        let attempt = 0;

        // Custom handling for raw bodies (no JSON header if body is string/buffer and not forced json)
        // Actually, let's keep it simple. If options.body is string and content-type is manually set, respect it.
        const headers: Record<string, string> = {
            ...options.headers as Record<string, string>
        };

        if (!headers['Content-Type'] && !(options.body instanceof FormData)) {
            headers['Content-Type'] = 'application/json';
        }

        try {
            const firebase = await import('@/services/firebase');
            const auth = firebase.auth;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const appCheck: any = firebase.appCheck;
            const currentUser = auth.currentUser;
            if (currentUser) {
                const idToken = await currentUser.getIdToken();
                headers['Authorization'] = `Bearer ${idToken}`;
            }
            if (appCheck) {
                const { getToken } = await import('firebase/app-check');
                const appCheckToken = await getToken(appCheck, false);
                if (appCheckToken.token) {
                    headers['X-Firebase-AppCheck'] = appCheckToken.token;
                }
            }
        } catch (e: unknown) {
            logger.warn('[GeminiRetrieval] Could not get auth or appcheck token:', e);
        }

        while (attempt < maxRetries) {
            try {
                logger.debug('--- RAG FETCH ---', url, headers);
                const response = await fetch(url, {
                    ...options,
                    headers
                });

                if (!response.ok) {
                    const errorText = await response.text();
                    // ragProxy is switched off until the Vertex RAG migration ships and answers
                    // every call with this code; retrying only delays the caller (ISSUE-1800).
                    if (response.status === 503 && errorText.includes(RAG_PROXY_DISABLED_CODE)) {
                        throw new RagProxyDisabledError(endpoint);
                    }
                    const httpError = new RagHttpError(endpoint, response.status, `${response.statusText} - ${errorText}`);
                    if (response.status === 429 || response.status >= 500) {
                        attempt++;
                        if (attempt >= maxRetries) throw httpError;
                        const waitTime = Math.min(1000 * Math.pow(2, attempt), 5000);
                        logger.warn(`Gemini API 429/5xx (${endpoint}). Retrying in ${waitTime}ms...`);
                        await delay(waitTime);
                        continue;
                    }
                    throw httpError;
                }

                if (response.status === 204) return {}; // No content
                return response.json();
            } catch (error: unknown) {
                // HTTP errors were already retried above; only network failures retry here.
                if (error instanceof RagHttpError) throw error;
                const errorMessage = error instanceof Error ? error.message : String(error);
                attempt++;
                if (attempt >= maxRetries) throw error;
                const waitTime = Math.min(1000 * Math.pow(2, attempt), 5000);
                logger.warn(`Gemini Network Error (${endpoint}). Retrying in ${waitTime}ms...`, errorMessage);
                await delay(waitTime);
            }
        }
        throw new Error("Gemini API request failed after retries");
    }

    /**
     * Calculate content size in MB for quota checking
     */
    private getContentSizeMB(content: string | Blob | Uint8Array): number {
        let bytes: number;
        if (typeof content === 'string') {
            bytes = new TextEncoder().encode(content).length;
        } else if (content instanceof Blob) {
            bytes = content.size;
        } else if (content instanceof Uint8Array) {
            bytes = content.length;
        } else {
            bytes = 0;
        }
        return bytes / (1024 * 1024); // Convert to MB
    }

    // --- Files API Implementation (Replaces Corpus/Document) ---

    /**
     * Uploads a file to Gemini Files API.
     * Supports text, PDF, and other compatible formats.
     */
    async uploadFile(displayName: string, content: string | Blob | Uint8Array, mimeType?: string): Promise<GeminiFile> {
        // Pre-flight storage quota check (Section 8 compliance)
        const fileSizeMB = this.getContentSizeMB(content);
        const quotaCheck = await MembershipService.checkQuota('storage', fileSizeMB);
        if (!quotaCheck.allowed) {
            const tier = await MembershipService.getCurrentTier();
            throw new QuotaExceededError(
                'storage',
                tier,
                MembershipService.getUpgradeMessage(tier, 'storage'),
                quotaCheck.currentUsage,
                quotaCheck.maxAllowed
            );
        }

        // Determine MIME type
        let targetMime = mimeType;
        if (!targetMime) {
            if (typeof content === 'string') {
                targetMime = 'text/plain';
            } else if (displayName.toLowerCase().endsWith('.pdf')) {
                targetMime = 'application/pdf';
            } else if (displayName.toLowerCase().endsWith('.md')) {
                targetMime = 'text/markdown';
            } else {
                targetMime = 'application/octet-stream';
            }
        }

        const response = await this.fetch('../upload/v1beta/files?uploadType=media', {
            method: 'POST',
            headers: {
                'X-Goog-Upload-Protocol': 'raw',
                'Content-Type': targetMime,
                'X-Goog-Upload-Header-Content-Meta-Session-Data': JSON.stringify({ displayName })
            },
            body: content as BodyInit
        });

        const file = response.file as GeminiFile;
        await this.waitForActive(file.name);
        return file;
    }

    async waitForActive(fileName: string): Promise<void> {
        let state = "PROCESSING";
        while (state === "PROCESSING") {
            const file = await this.getFile(fileName);
            state = file.state;
            if (state === "FAILED") throw new Error("File processing failed");
            if (state === "ACTIVE") return;
            await delay(2000);
        }
    }

    async getFile(name: string): Promise<GeminiFile> {
        return this.fetch(name); // name is like "files/123"
    }

    async deleteFile(name: string): Promise<void> {
        return this.fetch(name, { method: 'DELETE' });
    }

    /**
     * File Search API Helpers
     */

    // Cache stores by projectId (or default)
    private storeCache: Map<string, string> = new Map();

    /**
     * Finds or creates a FileSearchStore for a specific project.
     * @param projectId Optional Project ID for isolation. Defaults to global default.
     */
    async ensureFileSearchStore(projectId?: string, embeddingModel?: string): Promise<string> {
        const cacheKey = projectId || 'default';
        if (this.storeCache.has(cacheKey)) return this.storeCache.get(cacheKey)!;

        const displayName = projectId ? `indii Store - ${projectId}` : "indii Default Store";

        // 1. List existing stores to find a match
        try {
            const listRes = await this.fetch('fileSearchStores');
            if (listRes.fileSearchStores && listRes.fileSearchStores.length > 0) {
                const match = listRes.fileSearchStores.find((s: Record<string, unknown>) => s.displayName === displayName);
                if (match) {
                    this.storeCache.set(cacheKey, match.name);
                    logger.info(`[RAG] Found existing store for ${cacheKey}:`, match.name);
                    return match.name;
                }
            }
        } catch (e: unknown) {
            logger.warn("Failed to list FileSearchStores, trying create...", e);
        }

        // 2. Create a new store if none found
        try {
            const createRes = await this.fetch('fileSearchStores', {
                method: 'POST',
                body: JSON.stringify({ displayName, ...(embeddingModel ? { embeddingModel } : {}) })
            });
            const newStoreName = createRes.name;
            this.storeCache.set(cacheKey, newStoreName);
            logger.info(`[RAG] Created new FileSearchStore for ${cacheKey}:`, newStoreName);
            return newStoreName;
        } catch (e: unknown) {
            const err = e as Error;
            logger.error("Failed to create FileSearchStore:", err);
            throw new Error(`FileSearchStore Linkage Failed: ${err.message}`);
        }
    }

    /**
     * Imports an existing file (uploaded via files API) into the File Search Store.
     * @param fileUri The resource name of the file (e.g. "files/123...")
     */
    async importFileToStore(fileUri: string, storeName: string, customMetadata?: Array<{key: string, stringValue?: string, numericValue?: number}>): Promise<void> {
        // Ensure format is just "files/ID" for import
        let resourceName = fileUri;
        if (resourceName.startsWith('https://')) {
            resourceName = resourceName.split('/v1beta/').pop() || resourceName;
            resourceName = resourceName.split('/files/').pop() ? `files/${resourceName.split('/files/').pop()}` : resourceName;
        }

        // Ensure pure resource name
        if (!resourceName.startsWith('files/')) {
            // If it's just an ID
            resourceName = `files/${resourceName}`;
        }

        logger.info(`Importing ${resourceName} into ${storeName}...`);

        try {
            const url = `${storeName}:importFile`; // e.g. fileSearchStores/123:importFile
            const res = await this.fetch(url, {
                method: 'POST',
                body: JSON.stringify({
                    fileName: resourceName,
                    ...(customMetadata ? { customMetadata } : {})
                })
            });
            logger.info("Import Operation started:", res.name);

            // Wait for operation to complete (simple poll)
            let op = res;
            let attempts = 0;
            while (!op.done && attempts < 10) {
                await delay(1000);
                // Operation name is like "operations/..."
                op = await this.fetch(op.name);
                attempts++;
            }

            if (op.error) {
                // If error says "already exists", we can ignore. 
                // But usually it just works or fails.
                logger.warn(`Import finished with potential error (or valid state): ${JSON.stringify(op.error)}`);
            } else {
                logger.info("File imported successfully.");
            }

        } catch (e: unknown) {
            logger.error("Import to store failed:", e);
            throw e as Error;
        }
    }

    /**
     * Query using the file context (Long Context Window).
     * Replaces AQA model usage.
     */
    /**
     * Query using the managed File Search system.
     * If fileUri is provided, it ensures that file is present in the store.
     * If fileUri is null/empty, it searches the entire store.
     */
    async query(fileUri: string | null, userQuery: string, fileContent?: string, model?: string, projectId?: string, metadataFilter?: Record<string, unknown>) {
        let tools: Record<string, unknown>[] | undefined;
        const targetModel = model || INTELLIGENCE_MODELS.TEXT.AGENT;

        if (!fileContent) {
            try {
                // Task 59: RAG Cost Monitoring (pre-check budget)
                // Assuming an average RAG query costs ~$0.0005 (approx 10k tokens at $0.05/M)
                const { MembershipService } = await import('@/services/MembershipService');
                const budgetCheck = await MembershipService.checkBudget(0.0005);
                if (!budgetCheck.allowed) {
                    throw new Error(`RAG Cost Limit Exceeded. Remaining Budget: $${budgetCheck.remainingBudget}`);
                }

                // Use project-specific store if projectId is provided
                const storeName = await this.ensureFileSearchStore(projectId);

                if (fileUri) {
                    await this.importFileToStore(fileUri, storeName);
                }

                tools = [
                    {
                        fileSearch: {
                            fileSearchStoreNames: [storeName],
                            ...(metadataFilter ? { customMetadataFilters: metadataFilter } : {})
                        }
                    },
                    {
                        googleSearchRetrieval: {
                            dynamicRetrievalConfig: {
                                mode: 'MODE_DYNAMIC',
                                dynamicThreshold: 0.3
                            }
                        }
                    }
                ];
                logger.info(`[RAG] Querying Store: ${storeName} ${projectId ? `(Project: ${projectId})` : ''} ${fileUri ? `(Ensuring file: ${fileUri})` : '(Store-wide)'}`);
            } catch (e: unknown) {
                logger.error("[RAG] File Search Setup Failed:", e);
            }
        }

        const body = {
            systemInstruction: {
                role: 'system',
                parts: [{ text: "You must use the provided File Search tools to answer the query. You MUST include inline citations to the source documents used, formatting them as [Document Name]. Always base your answers strictly on the retrieved context." }]
            },
            contents: [{
                role: 'user',
                parts: [
                    ...(fileContent ? [{ text: `CONTEXT:\n${fileContent}\n\n` }] : []),
                    { text: userQuery }
                ]
            }],
            generationConfig: {
                temperature: 0.0
            },
            ...(tools ? { tools } : {})
        };

        return this.fetch(`models/${targetModel}:generateContent`, {
            method: 'POST',
            body: JSON.stringify(body)
        });
    }

    /**
     * Streams query responses using the Gemini API.
     */
    async *streamQuery(fileUri: string | null, userQuery: string, fileContent?: string, model?: string, projectId?: string, metadataFilter?: Record<string, unknown>): AsyncGenerator<string> {
        let tools: Record<string, unknown>[] | undefined;
        const targetModel = model || INTELLIGENCE_MODELS.TEXT.AGENT;

        if (!fileContent) {
            try {
                const storeName = await this.ensureFileSearchStore(projectId);
                if (fileUri) await this.importFileToStore(fileUri, storeName);
                tools = [
                    { fileSearch: { fileSearchStoreNames: [storeName], ...(metadataFilter ? { customMetadataFilters: metadataFilter } : {}) } },
                    { googleSearchRetrieval: { dynamicRetrievalConfig: { mode: 'MODE_DYNAMIC', dynamicThreshold: 0.3 } } }
                ];
            } catch (e: unknown) {
                logger.error("[RAG] Stream Query Setup Failed:", e);
            }
        }

        const body = {
            systemInstruction: {
                role: 'system',
                parts: [{ text: "You must use the provided File Search tools to answer the query. You MUST include inline citations to the source documents used, formatting them as [Document Name]. Always base your answers strictly on the retrieved context." }]
            },
            contents: [{
                role: 'user',
                parts: [
                    ...(fileContent ? [{ text: `CONTEXT:\n${fileContent}\n\n` }] : []),
                    { text: userQuery }
                ]
            }],
            generationConfig: { temperature: 0.0 },
            ...(tools ? { tools } : {})
        };

        // Build auth headers matching the main fetch() method to avoid 403 on ragProxy
        const streamHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
        try {
            const firebase = await import('@/services/firebase');
            const auth = firebase.auth;
            // eslint-disable-next-line @typescript-eslint/no-explicit-any
            const appCheck: any = firebase.appCheck;
            const currentUser = auth.currentUser;
            if (currentUser) {
                const idToken = await currentUser.getIdToken();
                streamHeaders['Authorization'] = `Bearer ${idToken}`;
            }
            if (appCheck) {
                const { getToken } = await import('firebase/app-check');
                const appCheckToken = await getToken(appCheck, false);
                if (appCheckToken.token) {
                    streamHeaders['X-Firebase-AppCheck'] = appCheckToken.token;
                }
            }
        } catch (e: unknown) {
            logger.warn('[GeminiRetrieval] streamQuery: Could not get auth or appcheck token:', e);
        }

        const url = `${this.baseUrl}/models/${targetModel}:streamGenerateContent`;

        logger.debug('--- RAG FETCH ---', url, streamHeaders);
                const response = await fetchWithRetry(url, {
            method: 'POST',
            headers: streamHeaders,
            body: JSON.stringify(body)
        });

        if (!response.ok) {
            const error = await response.text();
            throw new Error(`Stream Error: ${response.status} - ${error}`);
        }

        const reader = response.body?.getReader();
        if (!reader) throw new Error("Could not get stream reader");

        const decoder = new TextDecoder();
        let buffer = '';

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            buffer += decoder.decode(value, { stream: true });

            // The Gemini stream returns a JSON array of objects [...]
            // We need to parse each item in the array.
            // For simplicity, we search for JSON objects within the stream.
            let firstBracket = buffer.indexOf('{');
            while (firstBracket !== -1) {
                let depth = 0;
                let lastBracket = -1;
                for (let i = firstBracket; i < buffer.length; i++) {
                    if (buffer[i] === '{') depth++;
                    else if (buffer[i] === '}') {
                        depth--;
                        if (depth === 0) {
                            lastBracket = i;
                            break;
                        }
                    }
                }

                if (lastBracket !== -1) {
                    const potentialJson = buffer.substring(firstBracket, lastBracket + 1);
                    try {
                        const chunk = JSON.parse(potentialJson);
                        const text = chunk.candidates?.[0]?.content?.parts?.[0]?.text;
                        if (text) yield text;
                        buffer = buffer.substring(lastBracket + 1);
                        firstBracket = buffer.indexOf('{');
                    // eslint-disable-next-line @typescript-eslint/no-unused-vars
                    } catch (e: unknown) {
                        // Incomplete JSON or parse error, break and wait for more data
                        break;
                    }
                } else {
                    // No matching closing bracket yet
                    break;
                }
            }
        }
    }

    /**
     * Lists files uploaded to the Gemini Files API.
     */
    async listFiles(): Promise<{ files: GeminiFile[] }> {
        try {
            return await this.fetch('files');
        } catch (error: unknown) {
            // With the proxy switched off there are no legacy files to list.
            if (error instanceof RagProxyDisabledError) return { files: [] };
            throw error;
        }
    }

    // --- Legacy Corpus Compatibility Methods Removed ---
}

export const GeminiRetrieval = new GeminiRetrievalService();
