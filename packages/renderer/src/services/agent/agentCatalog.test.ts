import { describe, expect, it } from 'vitest';
import { AGENT_CATALOG } from '@/services/agent/agentCatalog';
import { AGENT_CONFIGS } from '@/services/agent/agentConfig';

describe('AGENT_CATALOG', () => {
    it('lists every configured agent with the same fields, in the same order', () => {
        const fromConfigs = AGENT_CONFIGS.map(({ id, name, description, color, category }) => ({ id, name, description, color, category }));

        expect(AGENT_CATALOG).toEqual(fromConfigs);
    });

    it('has no duplicate ids', () => {
        const ids = AGENT_CATALOG.map(entry => entry.id);

        expect(new Set(ids).size).toBe(ids.length);
    });
});
