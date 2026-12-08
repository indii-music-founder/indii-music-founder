import { AgentCard } from '@/services/agent/a2a/AgentCard.schema';

export const LegalContractsCard: AgentCard = {
    schemaVersion: '1.0.0',
    agentId: 'legal.contracts',
    displayName: 'Contracts Worker',
    description: 'Contracts sub-specialist under the Legal department. Answers in conversation and reports to the Legal head; it has no tools of its own.',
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
        departmentId: 'legal',
    },
};
