import { AgentCard } from '@/services/agent/a2a/AgentCard.schema';

export const FinanceAccountingCard: AgentCard = {
    schemaVersion: '1.0.0',
    agentId: 'finance.accounting',
    displayName: 'Accounting Worker',
    description: 'Accounting sub-specialist under the Finance department. Answers in conversation and reports to the Finance head; it has no tools of its own.',
    capabilities: [],
    inputSchemas: {},
    outputSchemas: {},
    costModel: {
        perTokenInUsd: 0,
        perTokenOutUsd: 0,
    },
    riskTier: 'write',
    sla: {
        modeSync: {
            p50Ms: 2000,
            p99Ms: 5000,
        },
        modeStream: {
            firstByteMs: 500,
        },
    },
    roster: {
        category: 'specialist',
        departmentId: 'finance',
    },
};
