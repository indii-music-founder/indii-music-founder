import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * ISSUE-1777: queries that filter on one field and sort or range on another
 * are refused by Firestore ("The query requires an index") unless a composite
 * index is declared. Mocked suites cannot see that, so each such query found by
 * the 2026-12-03 audit is pinned to its index here. The source location is the
 * query the index serves.
 */

interface IndexField {
    fieldPath: string;
    order?: 'ASCENDING' | 'DESCENDING';
}

interface IndexDefinition {
    collectionGroup: string;
    queryScope: string;
    fields: IndexField[];
}

const { indexes } = JSON.parse(
    readFileSync(resolve(__dirname, '../../firestore.indexes.json'), 'utf8'),
) as { indexes: IndexDefinition[] };

const ASC = 'ASCENDING' as const;
const DESC = 'DESCENDING' as const;

const REQUIRED: Array<{ source: string; collectionGroup: string; fields: IndexField[] }> = [
    {
        source: 'renderer/src/services/marketing/MarketingService.ts (campaign list)',
        collectionGroup: 'campaigns',
        fields: [{ fieldPath: 'userId', order: ASC }, { fieldPath: 'startDate', order: DESC }],
    },
    {
        source: 'renderer/src/services/creative/CreativeSessionService.ts (session list)',
        collectionGroup: 'creative_sessions',
        fields: [{ fieldPath: 'userId', order: ASC }, { fieldPath: 'updatedAt', order: DESC }],
    },
    {
        source: 'renderer/src/modules/social/hooks/useSocial.ts (pending scheduled posts)',
        collectionGroup: 'scheduledPosts',
        fields: [
            { fieldPath: 'userId', order: ASC },
            { fieldPath: 'status', order: ASC },
            { fieldPath: 'scheduledAt', order: ASC },
        ],
    },
    {
        source: 'renderer/src/services/finance/FinanceFirestoreService.ts (label deals)',
        collectionGroup: 'label_deals',
        fields: [{ fieldPath: 'userId', order: ASC }, { fieldPath: 'createdAt', order: DESC }],
    },
    {
        source: 'renderer/src/services/agent/tools/SecurityTools.ts (own audit log)',
        collectionGroup: 'audit_logs',
        fields: [{ fieldPath: 'userId', order: ASC }, { fieldPath: 'timestamp', order: DESC }],
    },
    {
        source: 'renderer/src/services/release-harness/ReleaseHarnessAdapters.ts (career memory)',
        collectionGroup: 'career_memory_archive',
        fields: [{ fieldPath: 'userId', order: ASC }, { fieldPath: 'eventDate', order: DESC }],
    },
    {
        source: 'firebase/src/devops/databaseMaintenance.ts (outbox purge)',
        collectionGroup: 'conversionEventOutbox',
        fields: [{ fieldPath: 'status', order: ASC }, { fieldPath: 'updatedAt', order: ASC }],
    },
];

function serves(index: IndexDefinition, required: (typeof REQUIRED)[number]): boolean {
    return index.collectionGroup === required.collectionGroup
        && index.queryScope === 'COLLECTION'
        && index.fields.length === required.fields.length
        && index.fields.every((field, position) =>
            field.fieldPath === required.fields[position]?.fieldPath
            && field.order === required.fields[position]?.order);
}

describe('Firestore composite index coverage (ISSUE-1777)', () => {
    it.each(REQUIRED)('declares the index for $collectionGroup — $source', (required) => {
        expect(indexes.filter(index => serves(index, required))).toHaveLength(1);
    });

    it('declares no index twice', () => {
        const identities = indexes.map(index =>
            `${index.collectionGroup}|${index.queryScope}|${JSON.stringify(index.fields)}`);
        expect(new Set(identities).size).toBe(identities.length);
    });
});
