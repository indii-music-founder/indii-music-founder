import { logger } from '@/utils/logger';
import { db } from '@/services/firebase';
import {
    collection,
    getDoc,
    getDocs,
    getDocsFromServer,
    query,
    where,
    orderBy,
    limit,
    deleteDoc,
    updateDoc,
    writeBatch,
    doc as firestoreDoc,
    getCountFromServer,
    Timestamp,
} from 'firebase/firestore';
import { FirebaseIntelligenceService as AIService } from '@/services/intelligence/FirebaseIntelligenceService';
import { cleanPrompt } from '@/utils/prompt';
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import type { GenerationConfig } from '@/shared/types/ai.dto';
import { MemoryConsolidator } from '@/services/agent/memory/MemoryConsolidator';
import { MemoryIngestionPipeline, memoryIngestionPipeline } from '@/services/agent/memory/MemoryIngestionPipeline';
import { memoryBankService } from '@/services/agent/memory/MemoryBankService';
import { coreVaultService, type VaultCategory } from '@/services/agent/memory/CoreVaultService';
import { AgentEventBus } from '@/services/agent/governance/AgentEventBus';
import type {
    AlwaysOnMemory,
    AlwaysOnMemoryConfig,
    AlwaysOnEngineStatus,
    ConsolidationInsight,
    MemoryTier,
    AlwaysOnMemoryCategory,
    AlwaysOnMemoryScope,
} from '@/types/AlwaysOnMemory';
import {
    ALWAYS_ON_MEMORY_CATEGORIES,
    DEFAULT_ENGINE_CONFIG,
    DEFAULT_CONSOLIDATION_CONFIG,
} from '@/types/AlwaysOnMemory';
import { isFirebaseE2EMockEnabled } from '@/utils/e2eMode';

/** Tiers counted by query. 'working' is the remainder: a memory saved without a tier is a working memory. */
const STORED_MEMORY_TIERS = ['shortTerm', 'longTerm', 'archived'] as const satisfies readonly MemoryTier[];

// ============================================================================
// ENGINE
// ============================================================================

/**
 * AlwaysOnMemoryEngine — The central orchestrator for the Always-On Memory Agent.
 *
 * Mirrors Google's hub-and-spoke ADK pattern in TypeScript:
 * - IngestAgent → MemoryIngestionPipeline (text, files, sessions)
 * - ConsolidateAgent → MemoryConsolidator (timer-based background consolidation)
 * - QueryAgent → Built-in query synthesis with citation references
 *
 * Key improvements over Google's reference:
 * 1. Tiered memory (working → shortTerm → longTerm → archived)
 * 2. Importance decay and reinforcement
 * 3. Entity graph for cross-memory connections
 * 4. Domain-aware categories for creative workflows
 * 5. Firestore persistence with cloud sync
 * 6. Integrated with indii agent architecture
 *
 * @example
 * ```typescript
 * const engine = AlwaysOnMemoryEngine.getInstance();
 * await engine.start('user-123');
 *
 * // Ingest text
 * await engine.ingest('User prefers dark blue album art with minimal typography');
 *
 * // Query
 * const answer = await engine.query('What are the visual preferences?');
 *
 * // Manual consolidation
 * await engine.consolidateNow();
 *
 * // Stop
 * engine.stop();
 * ```
 */
export type MemoryIngestReceipt =
    | { status: 'stored'; memoryId: string; summary?: string }
    | { status: 'skipped'; reason: string }
    | { status: 'unconfirmed'; reason: string };

export class AlwaysOnMemoryEngine {
    private static instance: AlwaysOnMemoryEngine | null = null;

    private userId: string = '';
    private config: AlwaysOnMemoryConfig | null = null;
    private consolidationTimer: ReturnType<typeof setInterval> | null = null;
    private isRunning = false;
    private ownerVersion = 0;
    private isConsolidating = false;
    private isIngesting = false;
    private activeIngestions = 0;
    private startedAt: Date | null = null;
    private lastConsolidatedAt: Date | null = null;
    private lastIngestedAt: Date | null = null;
    private pipeline: MemoryIngestionPipeline;

    private constructor() {
        this.pipeline = memoryIngestionPipeline;
    }

    /**
     * Get the singleton instance of the engine.
     */
    public static getInstance(): AlwaysOnMemoryEngine {
        if (!AlwaysOnMemoryEngine.instance) {
            AlwaysOnMemoryEngine.instance = new AlwaysOnMemoryEngine();
        }
        return AlwaysOnMemoryEngine.instance;
    }

    // ========================================================================
    // LIFECYCLE
    // ========================================================================

    private get isE2EMode(): boolean {
        return isFirebaseE2EMockEnabled();
    }

    /**
     * Start the Always-On Memory Engine for a specific user.
     * Begins the background consolidation timer.
     *
     * @param userId - The user to operate for
     * @param config - Optional configuration overrides
     */
    public async start(
        userId: string,
        config?: Partial<Omit<AlwaysOnMemoryConfig, 'userId'>>
    ): Promise<void> {
        if (this.isRunning && this.userId === userId) {
            logger.info('[AlwaysOnMemoryEngine] Already running for this user');
            return;
        }

        // Stop any existing engine
        if (this.isRunning) {
            this.stop();
        }

        this.userId = userId;
        this.ownerVersion++;
        this.activeIngestions = 0;
        this.isIngesting = false;
        this.config = {
            userId,
            ...DEFAULT_ENGINE_CONFIG,
            ...config,
        };
        this.isRunning = true;
        this.startedAt = new Date();

        // Start the consolidation timer
        const intervalMs = this.config.consolidation.intervalMs;
        this.consolidationTimer = setInterval(async () => {
            try {
                await this.consolidateNow();
            } catch (error) {
                logger.error('[AlwaysOnMemoryEngine] Scheduled consolidation failed:', error);
            }
        }, intervalMs);

        logger.info(
            `[AlwaysOnMemoryEngine] 🧠 Started for user ${userId}\n` +
            `   Consolidation: every ${intervalMs / 60000}m\n` +
            `   Inbox watcher: ${this.config.inboxWatcherEnabled ? 'enabled' : 'disabled'}`
        );
    }

    /**
     * Stop the engine, release its owner, and clear all timers.
     */
    public stop(): void {
        if (this.consolidationTimer) {
            clearInterval(this.consolidationTimer);
            this.consolidationTimer = null;
        }
        this.isRunning = false;
        this.isConsolidating = false;
        this.ownerVersion++;
        this.activeIngestions = 0;
        this.isIngesting = false;
        this.userId = '';
        this.config = null;
        this.startedAt = null;
        this.lastConsolidatedAt = null;
        this.lastIngestedAt = null;
        logger.info('[AlwaysOnMemoryEngine] 🧠 Engine stopped');
    }

    private isCurrentOwner(userId: string, version: number): boolean {
        return this.isRunning && this.userId === userId && this.ownerVersion === version;
    }

    private requireCurrentOwner(userId: string, version: number): void {
        if (!this.isCurrentOwner(userId, version)) {
            throw new Error('Memory engine account changed during operation');
        }
    }

    /**
     * Check if the engine is currently running.
     */
    public get running(): boolean {
        return this.isRunning;
    }

    // ========================================================================
    // INGEST (IngestAgent equivalent)
    // ========================================================================

    /**
     * Ingest text into the memory system.
     *
     * @param text - The text to remember
     * @param source - Where this came from (default: 'user_input')
     * @param category - Optional category override
     * @returns Summary of what was stored
     */
    public async ingest(
        text: string,
        source: string = 'user_input',
        category?: AlwaysOnMemoryCategory,
        options?: { sessionId?: string; projectId?: string; memoryScope?: AlwaysOnMemoryScope }
    ): Promise<string> {
        if (this.isE2EMode) return 'Mock Success';
        const receipt = await this.ingestWithReceipt(text, source, category, options);
        if (receipt.status === 'stored') return `📥 Stored: ${receipt.summary ?? ''}`;
        if (receipt.status === 'skipped') return `Skipped: ${receipt.reason}`;
        return `❌ Failed: ${receipt.reason}`;
    }

    /** A save claim requires a primary storage acknowledgement with a document ID. */
    public async ingestWithReceipt(
        text: string,
        source: string = 'user_input',
        category?: AlwaysOnMemoryCategory,
        options?: { sessionId?: string; projectId?: string; memoryScope?: AlwaysOnMemoryScope }
    ): Promise<MemoryIngestReceipt> {
        if (this.isE2EMode) return { status: 'unconfirmed', reason: 'Simulated ingestion is not a durable memory receipt.' };
        if (!this.userId) throw new Error('Engine not started. Call start() first.');
        const userId = this.userId;
        const version = this.ownerVersion;
        this.activeIngestions++;
        this.isIngesting = true;
        try {
            const result = await this.pipeline.ingestText(userId, {
                text,
                source,
                category,
                sourceSessionId: options?.sessionId,
                sourceProjectId: options?.projectId,
                memoryScope: options?.memoryScope,
            });
            if (!this.isCurrentOwner(userId, version)) return { status: 'unconfirmed', reason: 'Memory owner changed during ingestion. Check memory before retrying.' };
            if (result.skipped) return { status: 'skipped', reason: result.skipReason || 'No new memory was written.' };
            if (result.success && typeof result.memoryId === 'string' && result.memoryId.trim()) {
                this.lastIngestedAt = new Date();
                return { status: 'stored', memoryId: result.memoryId, ...(result.summary ? { summary: result.summary } : {}) };
            }
            return { status: 'unconfirmed', reason: 'Memory storage did not return a durable receipt. Check memory before retrying.' };
        } finally {
            if (this.ownerVersion === version) {
                this.activeIngestions--;
                this.isIngesting = this.activeIngestions > 0;
            }
        }
    }

    /**
     * Specifically persist user feedback as a high-priority 'feedback' memory.
     *
     * @param text - The feedback comment or descriptive action
     * @param rating - User rating (positive/negative)
     * @returns Success message
     */
    public async saveFeedback(userId: string, text: string, rating: 'positive' | 'negative' | 'neutral'): Promise<string> {
        if (!userId || this.userId !== userId || !this.isRunning) {
            throw new Error('Feedback memory engine is not active for the signed-in artist.');
        }
        const outcome = await this.ingest(
            text,
            `user_feedback_${rating}`,
            'feedback'
        );
        if (!outcome.startsWith('📥 Stored:')) {
            throw new Error('Feedback memory was not stored.');
        }
        return outcome;
    }

    /**
     * Ingest a file into the memory system.
     *
     * @param fileBytes - Raw file content
     * @param fileName - Original filename
     * @param mimeType - MIME type of the file
     * @returns Summary of what was stored
     */
    public async ingestFile(
        fileBytes: Uint8Array,
        fileName: string,
        mimeType: string
    ): Promise<string> {
        if (this.isE2EMode) return 'Mock Success';
        if (!this.userId) throw new Error('Engine not started. Call start() first.');

        const userId = this.userId;
        const version = this.ownerVersion;
        this.activeIngestions++;
        this.isIngesting = true;
        try {
            const result = await this.pipeline.ingestFile(userId, {
                fileBytes,
                fileName,
                mimeType,
                sizeBytes: fileBytes.length,
            });
            if (!this.isCurrentOwner(userId, version)) throw new Error('Memory owner changed during ingestion.');
            if (result.skipped) return `Skipped: ${result.skipReason}`;
            if (result.success && typeof result.memoryId === 'string' && result.memoryId.trim()) {
                this.lastIngestedAt = new Date();
                return `🔮 Ingested ${fileName}: ${result.summary}. Reference: ${result.memoryId}`;
            }
            return '❌ Failed: Memory save could not be confirmed.';
        } finally {
            if (this.ownerVersion === version) {
                this.activeIngestions--;
                this.isIngesting = this.activeIngestions > 0;
            }
        }
    }

    /**
     * Ingest key memories from an agent conversation session.
     *
     * @param messages - Conversation messages
     * @param sessionId - Session ID for tracking
     * @returns Number of memories extracted
     */
    public async ingestFromSession(
        messages: Array<{ role: string; text: string }>,
        sessionId: string,
        options?: { projectId?: string; memoryScope?: AlwaysOnMemoryScope }
    ): Promise<number> {
        if (this.isE2EMode) return 1;
        if (!this.userId) throw new Error('Engine not started. Call start() first.');

        const userId = this.userId;
        const version = this.ownerVersion;
        this.activeIngestions++;
        this.isIngesting = true;
        try {
            const results = await this.pipeline.ingestFromSession(userId, messages, sessionId, options);
            if (!this.isCurrentOwner(userId, version)) throw new Error('Memory owner changed during ingestion.');
            const stored = results.filter(r => r.success && !r.skipped && typeof r.memoryId === 'string' && r.memoryId.trim()).length;
            if (stored > 0) this.lastIngestedAt = new Date();
            return stored;
        } finally {
            if (this.ownerVersion === version) {
                this.activeIngestions--;
                this.isIngesting = this.activeIngestions > 0;
            }
        }
    }

    // ========================================================================
    // CONSOLIDATE (ConsolidateAgent equivalent)
    // ========================================================================

    /**
     * Trigger an immediate consolidation cycle.
     * Normally runs on a timer, but can be called manually.
     */
    public async consolidateNow(): Promise<string> {
        if (!this.userId) throw new Error('Engine not started');
        if (this.isConsolidating) throw new Error('Consolidation already in progress');
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;
        this.isConsolidating = true;
        try {
            const config = this.config?.consolidation || DEFAULT_CONSOLIDATION_CONFIG;
            const result = await MemoryConsolidator.runConsolidationCycle(userId, config);
            this.requireCurrentOwner(userId, ownerVersion);
            this.lastConsolidatedAt = new Date();
            return `Consolidation complete. ${result.memoriesProcessed} memories processed, ${result.insightsGenerated} insights saved.`;
        } finally {
            if (this.ownerVersion === ownerVersion) {
                this.isConsolidating = false;
            }
        }
    }

    // ========================================================================
    // QUERY (QueryAgent equivalent)
    // ========================================================================

    /**
     * Query the memory system with a natural language question.
     * Reads recent active memories and consolidation insights, then synthesizes an answer
     * with source citations.
     *
     * @param question - The question to answer
     * @returns Synthesized answer with [Memory X] citations
     */
    public async query(question: string): Promise<string> {
        if (this.isE2EMode) return 'Mock Success';
        if (!this.userId) throw new Error('Engine not started. Call start() first.');
        try {
            return await this.queryFromServer(question);
        } catch (error) {
            logger.error('[AlwaysOnMemoryEngine] Query failed:', error);
            return '❌ Query failed: Memory recall was unavailable or the account changed.';
        }
    }

    public async listRecentFromServer(pageSize: number, requestedCategories: AlwaysOnMemoryCategory[] = []): Promise<AlwaysOnMemory[]> {
        if (!Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 500) throw new RangeError('Invalid memory page size.');
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;
        const categories = [...new Set(requestedCategories)];
        const pages = await Promise.all((categories.length ? categories : [undefined]).map(category =>
            this.getAllMemories(pageSize, { category }, true)
        ));
        this.requireCurrentOwner(userId, ownerVersion);
        return pages.flat().sort((a, b) => b.createdAt.toMillis() - a.createdAt.toMillis()).slice(0, pageSize);
    }

    public async queryFromServer(question: string, pageSize = 500, categories: AlwaysOnMemoryCategory[] = []): Promise<string> {
        if (this.isE2EMode) throw new Error('Server memory recall is unavailable in simulated mode.');
        if (!this.userId) throw new Error('Engine not started. Call start() first.');
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;

        // Fetch recent active memories from the server.
        const memories = await this.listRecentFromServer(pageSize, categories);
        this.requireCurrentOwner(userId, ownerVersion);

        // Step 2: Fetch consolidation insights
        const insights = categories.length ? [] : await this.getInsights(10, true);
        this.requireCurrentOwner(userId, ownerVersion);

        // Step 4: Build a context block for the LLM (even if memories are empty)
        const memoryBlock = memories.length > 0
            // eslint-disable-next-line @typescript-eslint/no-unused-vars
            ? memories.map((m, i) =>
                `[Memory ${m.id}] (${m.category}, importance: ${m.importance.toFixed(2)}, ` +
                `tier: ${m.tier}):\n  ${m.summary || m.content}`
            ).join('\n\n')
            : '(No stored memories yet)';

        const insightBlock = insights.length > 0
            ? '\n\nCONSOLIDATION INSIGHTS:\n' + insights.map((ins, i) =>
                `[Insight ${i + 1}]: ${ins.insight} (from memories: ${ins.sourceMemoryIds.join(', ')})`
            ).join('\n')
            : '';

        // Step 5: Synthesize answer using Gemini Pro for deep reasoning
        // ISSUE-042 Fix: Always generate an answer, even with no memories.
        // If no stored memories exist, the LLM falls back to general knowledge.
        const memoryContext = memories.length > 0 || insights.length > 0
            ? `Answer based ONLY on the stored memories and insights below.
Reference memory IDs in your answer like [Memory abc123].
Always cite your sources.`
            : `The server returned no active memories or insights in the queried scope.
You MUST explicitly state to the user that you searched their memory engine but found nothing relevant. Then, answer the question based on your general knowledge.
If appropriate, suggest that the user can ingest relevant information to build a memory base.`;

        const prompt = cleanPrompt(`
            You are a Memory Query Agent for a creative music/visual production platform called indii.
            ${memoryContext}
            Search scope: up to ${pageSize} recent active memories${categories.length ? ' in the requested categories' : ' and 10 recent insights'}. Avoid claiming exhaustive recall.
            Be thorough but concise.

            MEMORIES:
            ${memoryBlock}
            ${insightBlock}

            QUESTION: ${question}

            ANSWER:
        `);

        const answer = await AIService.getInstance().generateText(
            prompt,
            0,
            { temperature: 1.0 } as Record<string, unknown>
        );
        this.requireCurrentOwner(userId, ownerVersion);

        // Step 6: Reinforce accessed memories (boost importance of relevant ones)
        this.reinforceAccessedMemories(userId, ownerVersion, memories, answer).catch(err => {
            logger.error('[AlwaysOnMemoryEngine] Reinforcement failed:', err);
        });

        return answer;

    }

    // ========================================================================
    // STATUS & MANAGEMENT
    // ========================================================================

    /**
     * INDII GROWTH PROTOCOL
     * Monitor Meta Pixel event history. Once 2,000+ conversion events are logged,
     * instruct the Marketing Agent to transition to Saver Lookalike Audiences.
     */
    public async evaluateMarketingLookalikeThreshold(totalPixelEvents: number): Promise<void> {
        if (!this.userId || this.isE2EMode) return;

        if (totalPixelEvents >= 2000) {
            logger.info(`[AlwaysOnMemoryEngine] 2,000+ conversion events detected (${totalPixelEvents}). Triggering Saver Lookalike transition.`);

            // Inject a high-priority system memory insight
            await this.ingest(
                '2,000+ conversion events logged. Shift all target audiences from interest-based targeting to Saver Lookalike Audiences.',
                'system_trigger',
                'marketing' as AlwaysOnMemoryCategory
            );
            
            // Trigger the Marketing Agent via Event Bus
            AgentEventBus.emitSystemEvent('MARKETING_AUTOMATION_TRIGGERED', 'Lookalike Audiences threshold reached. Shifting from interest-based to Saver Lookalike Audiences.');
        }
    }

    /**
     * Get the current status of the engine.
     */
    public async getStatus(): Promise<AlwaysOnEngineStatus> {
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;
        const status: AlwaysOnEngineStatus = {
            isRunning: this.isRunning,
            isConsolidating: this.isConsolidating,
            isIngesting: this.isIngesting,
            totalMemories: 0,
            unconsolidatedCount: 0,
            totalInsights: 0,
            memoriesByTier: { working: 0, shortTerm: 0, longTerm: 0, archived: 0 },
            memoriesByCategory: {},
            startedAt: this.startedAt || undefined,
            lastConsolidatedAt: this.lastConsolidatedAt || undefined,
            lastIngestedAt: this.lastIngestedAt || undefined,
        };

        if (!userId || this.isE2EMode) return status;
        const staleStatus: AlwaysOnEngineStatus = {
            ...status,
            isRunning: false,
            isConsolidating: false,
            isIngesting: false,
            startedAt: undefined,
            lastConsolidatedAt: undefined,
            lastIngestedAt: undefined,
        };

        try {
            // Get total count
            const memoryRef = collection(db, 'users', userId, 'alwaysOnMemories');
            const totalSnap = await getCountFromServer(query(memoryRef, where('isActive', '==', true)));
            if (!this.isCurrentOwner(userId, ownerVersion)) return staleStatus;
            status.totalMemories = totalSnap.data().count;

            // Get unconsolidated count
            const unconsolidatedSnap = await getCountFromServer(
                query(memoryRef, where('consolidated', '==', false), where('isActive', '==', true))
            );
            if (!this.isCurrentOwner(userId, ownerVersion)) return staleStatus;
            status.unconsolidatedCount = unconsolidatedSnap.data().count;

            // Get insights count
            const insightRef = collection(db, 'users', userId, 'consolidationInsights');
            const insightSnap = await getCountFromServer(query(insightRef));
            if (!this.isCurrentOwner(userId, ownerVersion)) return staleStatus;
            status.totalInsights = insightSnap.data().count;

            // Tier and category breakdowns are server-side counts. Reading the
            // documents themselves (up to 1,000, each with its embedding) just
            // to tally two fields downloaded megabytes on every app start.
            const activeCount = (field: 'tier' | 'category', value: string) =>
                getCountFromServer(query(memoryRef, where('isActive', '==', true), where(field, '==', value)))
                    .then(snapshot => snapshot.data().count);
            const [tierCounts, categoryCounts] = await Promise.all([
                Promise.all(STORED_MEMORY_TIERS.map(tier => activeCount('tier', tier))),
                Promise.all(ALWAYS_ON_MEMORY_CATEGORIES.map(category => activeCount('category', category))),
            ]);
            if (!this.isCurrentOwner(userId, ownerVersion)) return staleStatus;
            STORED_MEMORY_TIERS.forEach((tier, index) => { status.memoriesByTier[tier] = tierCounts[index] ?? 0; });
            // A memory saved without a tier is a working memory.
            const tiered = tierCounts.reduce((sum, count) => sum + count, 0);
            status.memoriesByTier.working = Math.max(0, status.totalMemories - tiered);
            ALWAYS_ON_MEMORY_CATEGORIES.forEach((category, index) => {
                const count = categoryCounts[index] ?? 0;
                if (count > 0) status.memoriesByCategory[category] = count;
            });
        } catch (error: unknown) {
            logger.error('[AlwaysOnMemoryEngine] Status fetch failed:', error);
        }

        if (!this.isCurrentOwner(userId, ownerVersion)) return staleStatus;
        return status;
    }

    /**
     * Get all memories for the current user, optionally filtered by project or session.
     */
    public async getAllMemories(
        maxCount: number = 10000,
        filters?: { projectId?: string; sessionId?: string; category?: AlwaysOnMemoryCategory; excludeRoomScoped?: boolean },
        requireServer = false
    ): Promise<AlwaysOnMemory[]> {
        if (!this.userId || this.isE2EMode) {
            if (requireServer) throw new Error('Server memory is unavailable.');
            return [];
        }
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;

        try {
            const memoryRef = collection(db, 'users', userId, 'alwaysOnMemories');
            let q = query(
                memoryRef,
                where('isActive', '==', true),
                orderBy('createdAt', 'desc')
            );

            if (filters?.projectId) {
                q = query(q, where('sourceProjectId', '==', filters.projectId));
            }
            if (filters?.sessionId) {
                q = query(q, where('sourceSessionId', '==', filters.sessionId));
            }
            if (filters?.category) {
                q = query(q, where('category', '==', filters.category));
            }

            // Query cap raised to 10,000 to support full-archive recall (ISSUE-757)
            // Queries hitting this cap will log a warning. Future: implement cursor pagination for unbounded search.
            const fetchLimit = filters?.excludeRoomScoped ? Math.min(10000, maxCount * 4) : maxCount;
            const snapshot = await (requireServer ? getDocsFromServer : getDocs)(query(q, limit(fetchLimit)));
            if (requireServer) this.requireCurrentOwner(userId, ownerVersion);
            else if (!this.isCurrentOwner(userId, ownerVersion)) return [];
            if (snapshot.docs.length === fetchLimit) {
                logger.warn(`[AlwaysOnMemoryEngine] getAllMemories hit the ${fetchLimit} doc limit — archive search incomplete. Implement pagination for full-archive recall.`);
            }
            const items = snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
            })) as AlwaysOnMemory[];
            if (filters?.excludeRoomScoped) {
                return items
                    .filter(mem => mem.memoryScope !== 'room' || mem.promotedToGlobal === true)
                    .slice(0, maxCount);
            }
            return items;
        } catch (error) {
            if (requireServer) throw error;
            logger.warn('[AlwaysOnMemoryEngine] getAllMemories failed:', error);
            return [];
        }
    }

    /**
     * Fetch memories scoped to a specific Meeting Room session.
     * Uses the existing (sourceSessionId, isActive, createdAt) composite index.
     */
    public async getRoomMemories(sessionId: string, maxCount: number = 50): Promise<AlwaysOnMemory[]> {
        if (!sessionId?.trim()) return [];
        return this.getAllMemories(maxCount, { sessionId });
    }

    /**
     * Store a room-scoped memory pinned to a Meeting Room without syncing to global Mem0.
     */
    public async addRoomMemory(
        sessionId: string,
        projectId: string | undefined,
        content: string,
        category: AlwaysOnMemoryCategory = 'creative'
    ): Promise<MemoryIngestReceipt> {
        if (!sessionId?.trim()) throw new Error('Meeting Room session ID is required.');
        return this.ingestWithReceipt(content, 'user_input', category, {
            sessionId,
            projectId,
            memoryScope: 'room',
        });
    }

    /**
     * Promote a room-scoped memory to global long-term memory (and optionally CORE Vault).
     */
    public async promoteRoomMemoryToGlobal(
        memoryId: string,
        options?: { writeToVaultCategory?: VaultCategory }
    ): Promise<{ promoted: boolean; memoryId: string; reason?: string }> {
        if (!this.userId) throw new Error('Engine not started');
        if (!memoryId?.trim()) throw new Error('Memory id is required');
        if (this.isE2EMode) return { promoted: true, memoryId };

        const userId = this.userId;
        const ownerVersion = this.ownerVersion;
        const ref = firestoreDoc(db, 'users', userId, 'alwaysOnMemories', memoryId);
        const snap = await getDoc(ref);
        this.requireCurrentOwner(userId, ownerVersion);

        if (!snap.exists()) {
            return { promoted: false, memoryId, reason: 'Memory not found.' };
        }

        const data = snap.data() as Partial<AlwaysOnMemory>;
        if (data.promotedToGlobal === true && data.memoryScope === 'global') {
            return { promoted: true, memoryId };
        }
        const summaryText = (data.summary || data.content || '').trim();
        const now = Timestamp.now();

        await updateDoc(ref, {
            memoryScope: 'global',
            promotedToGlobal: true,
            promotedAt: now,
            updatedAt: now,
        });
        this.requireCurrentOwner(userId, ownerVersion);

        if (summaryText) {
            try {
                await memoryBankService.addMemory(userId, summaryText);
            } catch (error) {
                logger.warn('[AlwaysOnMemoryEngine] Promoted memory Mem0 sync warning:', error);
            }

            if (options?.writeToVaultCategory) {
                try {
                    await coreVaultService.addFact(
                        userId,
                        options.writeToVaultCategory,
                        summaryText,
                        'agent',
                        { tags: ['meeting_room_promotion'] }
                    );
                } catch (error) {
                    logger.warn('[AlwaysOnMemoryEngine] Promoted memory CORE Vault write warning:', error);
                }
            }
        }

        logger.info(`[AlwaysOnMemoryEngine] ⬆️ Promoted room memory ${memoryId} to global memory`);
        return { promoted: true, memoryId };
    }

    /**
     * Retrieve relevant memories based on semantic similarity or filters.
     * Useful for agents that need raw memory fragments rather than a synthesized answer.
     */
    public async retrieve(
        options: {
            query?: string;
            projectId?: string;
            sessionId?: string;
            categories?: AlwaysOnMemoryCategory[];
            limit?: number;
        }
    ): Promise<AlwaysOnMemory[]> {
        if (!this.userId || this.isE2EMode) return [];

        // For now, we fetch the most recent ones filtered by project/session
        // and let the agent filter them further if needed.
        // True vector search happens in the query() method, but for raw retrieval,
        // we provide this interface for compatibility with legacy systems.
        try {
            return await this.getAllMemories(options.limit || 10, {
                projectId: options.projectId,
                sessionId: options.sessionId,
                excludeRoomScoped: !options.sessionId,
                category: options.categories?.[0] // Simplified for now
            });
        } catch (error) {
            logger.warn('[AlwaysOnMemoryEngine] retrieve failed:', error);
            return [];
        }
    }

    /**
     * Get consolidation insights for the current user.
     */
    public async getInsights(maxCount: number = 10, requireServer = false): Promise<ConsolidationInsight[]> {
        if (!this.userId || this.isE2EMode) {
            if (requireServer) throw new Error('Server memory is unavailable.');
            return [];
        }
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;

        try {
            const insightRef = collection(db, 'users', userId, 'consolidationInsights');
            const q = query(
                insightRef,
                orderBy('createdAt', 'desc'),
                limit(maxCount)
            );

            const snapshot = await (requireServer ? getDocsFromServer : getDocs)(q);
            if (requireServer) this.requireCurrentOwner(userId, ownerVersion);
            else if (!this.isCurrentOwner(userId, ownerVersion)) return [];
            return snapshot.docs.map(doc => ({
                id: doc.id,
                ...doc.data(),
            })) as ConsolidationInsight[];
        } catch (error) {
            if (requireServer) throw error;
            logger.warn('[AlwaysOnMemoryEngine] getInsights failed:', error);
            return [];
        }
    }

    /**
     * Delete a specific memory.
     */
    public async deleteMemory(memoryId: string): Promise<void> {
        if (!this.userId) throw new Error('Engine not started');
        if (!memoryId?.trim()) throw new Error('Memory id is required');
        if (this.isE2EMode) return;
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;

        const ref = firestoreDoc(db, 'users', userId, 'alwaysOnMemories', memoryId);
        await deleteDoc(ref);
        this.requireCurrentOwner(userId, ownerVersion);
        logger.info(`[AlwaysOnMemoryEngine] 🗑️ Deleted memory ${memoryId}`);
    }

    /**
     * Clear all memories and insights for the current user. Full reset.
     */
    public async clearAll(): Promise<{ memoriesDeleted: number; insightsDeleted: number }> {
        if (!this.userId) throw new Error('Engine not started');
        if (this.isE2EMode) return { memoriesDeleted: 0, insightsDeleted: 0 };
        const userId = this.userId;
        const ownerVersion = this.ownerVersion;

        let memoriesDeleted = 0;
        let insightsDeleted = 0;

        // Delete all memories (batch by 500 to respect Firestore write limits)
        const memoryRef = collection(db, 'users', userId, 'alwaysOnMemories');
        let memoryBatch = await getDocs(query(memoryRef, limit(500)));
        this.requireCurrentOwner(userId, ownerVersion);
        while (!memoryBatch.empty) {
            const memBatch = writeBatch(db);
            for (const doc of memoryBatch.docs) {
                memBatch.delete(doc.ref);
                memoriesDeleted++;
            }
            if (memoriesDeleted > 0) await memBatch.commit();
            this.requireCurrentOwner(userId, ownerVersion);
            memoryBatch = await getDocs(query(memoryRef, limit(500)));
            this.requireCurrentOwner(userId, ownerVersion);
        }

        // Delete all insights (batch by 500 to respect Firestore write limits)
        const insightRef = collection(db, 'users', userId, 'consolidationInsights');
        let insightBatch = await getDocs(query(insightRef, limit(500)));
        this.requireCurrentOwner(userId, ownerVersion);
        while (!insightBatch.empty) {
            const insBatch = writeBatch(db);
            for (const doc of insightBatch.docs) {
                insBatch.delete(doc.ref);
                insightsDeleted++;
            }
            if (insightsDeleted > 0) await insBatch.commit();
            this.requireCurrentOwner(userId, ownerVersion);
            insightBatch = await getDocs(query(insightRef, limit(500)));
            this.requireCurrentOwner(userId, ownerVersion);
        }

        // Delete all ingestion events (batch by 500 to respect Firestore write limits)
        const eventRef = collection(db, 'users', userId, 'ingestionEvents');
        let eventBatch = await getDocs(query(eventRef, limit(500)));
        this.requireCurrentOwner(userId, ownerVersion);
        while (!eventBatch.empty) {
            const evtBatch = writeBatch(db);
            for (const doc of eventBatch.docs) {
                evtBatch.delete(doc.ref);
            }
            if (!eventBatch.empty) await evtBatch.commit();
            this.requireCurrentOwner(userId, ownerVersion);
            eventBatch = await getDocs(query(eventRef, limit(500)));
            this.requireCurrentOwner(userId, ownerVersion);
        }

        logger.info(
            `[AlwaysOnMemoryEngine] 🗑️ Full reset: ${memoriesDeleted} memories, ${insightsDeleted} insights deleted`
        );

        return { memoriesDeleted, insightsDeleted };
    }

    // ========================================================================
    // PRIVATE - UTILITY
    // ========================================================================

    /**
     * Reinforce memories that were referenced in a query answer.
     * Memories that prove useful get an importance boost.
     */
    private async reinforceAccessedMemories(
        userId: string,
        ownerVersion: number,
        memories: AlwaysOnMemory[],
        answer: string
    ): Promise<void> {
        // Find memory IDs referenced in the answer
        for (const memory of memories) {
            if (!this.isCurrentOwner(userId, ownerVersion)) return;
            if (answer.includes(memory.id) || answer.includes(`Memory ${memory.id}`)) {
                await MemoryConsolidator.reinforceMemory(userId, memory.id, 0.03);
            }
        }
    }
}

// Export singleton accessor
export const alwaysOnMemoryEngine = AlwaysOnMemoryEngine.getInstance();
