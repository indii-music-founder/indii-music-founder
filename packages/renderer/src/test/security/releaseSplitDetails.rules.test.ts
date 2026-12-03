import { readFileSync } from 'node:fs';
import { initializeTestEnvironment, type RulesTestContext, type RulesTestEnvironment } from '@firebase/rules-unit-testing';
import { doc, getDoc, setDoc } from 'firebase/firestore';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { saveMissingReleaseSplits } from '@/services/legal/ReleaseSplitDetailsService';

const client = vi.hoisted(() => ({
    db: undefined as ReturnType<RulesTestContext['firestore']> | undefined,
    auth: { currentUser: { uid: 'release-owner' } },
}));

vi.mock('@/services/firebase', () => ({
    get db() { return client.db; },
    auth: client.auth,
}));

const releaseId = 'split-details-release';
const path = `proprietaryIngestionReleases/${releaseId}`;
const original = {
    userId: 'release-owner',
    orgId: 'personal',
    status: 'metadata_complete',
    metadata: {
        trackTitle: 'Studio recording',
        labelName: 'Artist label',
        splits: [{ legalName: 'Recording holder', role: 'performer', percentage: 100 }],
    },
    assets: { audioUrl: 'existing-audio' },
};
const additions = {
    compositionSplits: [{ legalName: 'Composition holder', role: 'songwriter' as const, percentage: 100 }],
};
let env: RulesTestEnvironment;

beforeAll(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-x',
        firestore: { rules: readFileSync(new URL('../../../../firebase/firestore.rules', import.meta.url), 'utf8') },
    });
});
afterEach(async () => { await env?.clearFirestore(); });
afterAll(async () => { await env?.cleanup(); });

async function seed(release = original) {
    await env.withSecurityRulesDisabled(async context => {
        await setDoc(doc(context.firestore(), path), release);
    });
    client.db = env.authenticatedContext(original.userId).firestore();
}

describe('release split completion with Firestore rules', () => {
    it('persists the missing section on the existing release and refuses a second save', async () => {
        await seed();
        await saveMissingReleaseSplits(releaseId, additions);
        const snapshot = await getDoc(doc(client.db!, path));
        expect(snapshot.data()).toMatchObject({
            ...original,
            metadata: { ...original.metadata, ...additions },
            updatedAt: expect.anything(),
        });
        await expect(saveMissingReleaseSplits(releaseId, additions)).rejects.toThrow('These splits were added elsewhere');
    });

    it('refuses a release that changed lifecycle before the save', async () => {
        await seed({ ...original, status: 'delivering' });
        await expect(saveMissingReleaseSplits(releaseId, additions)).rejects.toThrow('Splits can only be added before delivery');
        expect((await getDoc(doc(client.db!, path))).data()?.metadata).toEqual(original.metadata);
    });

    it('keeps a release owned by someone else out of reach', async () => {
        await seed({ ...original, userId: 'another-owner' });
        await expect(saveMissingReleaseSplits(releaseId, additions)).rejects.toMatchObject({ code: 'permission-denied' });
    });
});
