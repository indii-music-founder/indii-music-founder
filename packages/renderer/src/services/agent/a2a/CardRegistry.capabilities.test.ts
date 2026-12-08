import { describe, it, expect, vi } from 'vitest';

// The global test setup replaces the registry module; this test needs the real
// agents so it can compare each card with what its agent can actually call.
vi.unmock('@/services/agent/registry');

import { CARD_REGISTRY } from '@/services/agent/a2a/CardRegistry';
import { agentRegistry } from '@/services/agent/registry';

interface LoadedAgent {
    tools?: Array<{ functionDeclarations?: Array<{ name: string }> }>;
    functions?: Record<string, unknown>;
}

/**
 * ISSUE-1773: cards are published in the A2A discovery document, so a card may
 * only advertise work its agent can actually do. "Can do" means the running
 * agent declares the tool to the model or holds a function for it.
 */
async function toolsAgentCanCall(agentId: string): Promise<Set<string>> {
    const agent = (await agentRegistry.getAsync(agentId)) as unknown as LoadedAgent | undefined;
    const names = new Set<string>();
    if (!agent) return names;
    for (const tool of agent.tools ?? []) {
        for (const declaration of tool.functionDeclarations ?? []) names.add(declaration.name);
    }
    for (const name of Object.keys(agent.functions ?? {})) names.add(name);
    return names;
}

describe('agent card capabilities (ISSUE-1773)', () => {
    const cards = Object.entries(CARD_REGISTRY);

    it('has cards to check', () => {
        expect(cards.length).toBeGreaterThan(20);
    });

    it.each(cards)('%s advertises only tools its agent can call', async (_agentId, card) => {
        const callable = await toolsAgentCanCall(card.agentId);
        const unbacked = card.capabilities
            .map(capability => capability.name)
            .filter(name => !callable.has(name));
        expect(unbacked).toEqual([]);
    });
});
