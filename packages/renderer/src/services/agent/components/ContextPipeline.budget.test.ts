import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    searchSkill: vi.fn(),
}));

vi.mock('@/core/store', () => ({
    useStore: {
        getState: () => ({
            isKnowledgeBaseEnabled: false,
            userProfile: { uid: 'user-1' },
            agentHistory: [{ id: 'm1', role: 'user', text: 'Help me release my new single', timestamp: 1 }],
        }),
    },
}));
vi.mock('@/services/agent/components/ContextResolver', () => ({
    ContextResolver: class { resolveContext = vi.fn().mockResolvedValue({ activeModule: 'dashboard' }); },
}));
vi.mock('@/services/agent/components/HistoryManager', () => ({
    HistoryManager: class {
        getCompiledHistory = vi.fn().mockResolvedValue({ view: 'User: Help me release my new single', historicalSummary: '' });
    },
}));
vi.mock('@/services/agent/skills/ArtistDirectiveService', () => ({
    artistDirectiveService: { getDirective: vi.fn().mockResolvedValue(null), formatDirectiveForPrompt: vi.fn(() => '') },
}));
vi.mock('@/services/agent/skills/ProductSkillRegistry', () => ({
    ProductSkillRegistry: { searchProductSkillByIntentAsync: (...args: unknown[]) => mocks.searchSkill(...args), getSkillForModule: vi.fn(() => undefined) },
}));
vi.mock('@/services/agent/memory/BigBrainEngine', () => ({ bigBrainEngine: { assembleContext: vi.fn(), formatForPrompt: vi.fn(() => '') } }));
vi.mock('@/services/agent/memory/AlwaysOnMemoryEngine', () => ({ alwaysOnMemoryEngine: {} }));
vi.mock('@/services/agent/LivingPlanService', () => ({ livingPlanService: { getPlansForProject: vi.fn().mockResolvedValue([]) } }));
vi.mock('@/services/firebase', () => ({ auth: { currentUser: { uid: 'user-1' } } }));

import { ContextPipeline } from '@/services/agent/components/ContextPipeline';
import { ExecutionTokenBudget } from '@/services/agent/governance/ExecutionTokenBudget';

describe('ContextPipeline skill judgment budget (ISSUE-1830 L1)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mocks.searchSkill.mockResolvedValue(undefined);
    });

    it("charges the pre-turn skill judgment to the turn's admission", async () => {
        const admission = { budget: new ExecutionTokenBudget(1_500_000), checkpoint: async () => {} };
        await new ContextPipeline().buildContext(undefined, null, admission);
        expect(mocks.searchSkill).toHaveBeenCalledTimes(1);
        expect(mocks.searchSkill.mock.calls[0]?.[1]).toBe(admission);
    });

    it('still runs unbudgeted when no admission is supplied', async () => {
        await new ContextPipeline().buildContext();
        expect(mocks.searchSkill).toHaveBeenCalledTimes(1);
        expect(mocks.searchSkill.mock.calls[0]?.[1]).toBeUndefined();
    });
});
