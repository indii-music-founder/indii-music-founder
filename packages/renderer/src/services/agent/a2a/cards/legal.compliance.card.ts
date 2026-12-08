import { AgentCard } from '@/services/agent/a2a/AgentCard.schema';

export const LegalComplianceCard: AgentCard = {
    schemaVersion: '1.0.0',
    agentId: 'legal.compliance',
    displayName: 'Compliance Worker',
    description: 'Compliance sub-specialist under the Legal department. Answers in conversation and reports to the Legal head; it has no tools of its own.',
    capabilities: [],
    inputSchemas: {},
    outputSchemas: {},
    costModel: {
        perTokenInUsd: 0,
        perTokenOutUsd: 0,
    },
    riskTier: 'write', // CodeRabbit (PR #1703): register_copyright is a write-capable action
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
